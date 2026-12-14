use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;
use walkdir::WalkDir;

use crate::config::SyncPair;

/// 进度推送最小间隔（约 20 次/秒），足够流畅且不会刷爆前端
const PROGRESS_INTERVAL: Duration = Duration::from_millis(50);

#[derive(Debug, Clone, Serialize)]
pub struct SyncProgress {
    pub pair_id: String,
    pub current_file: String,
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Default, Serialize)]
pub struct SyncResult {
    pub pair_id: String,
    pub copied: u32,
    pub skipped: u32,
    pub errors: Vec<String>,
    pub duration_ms: u64,
}

/// 对单个目录对执行同步：仅将输入目录中新增/更新的文件复制到输出目录，不删除输出目录中多出的文件。
pub fn sync_pair(app: &AppHandle, pair: &SyncPair) -> SyncResult {
    let start = std::time::Instant::now();
    let mut result = SyncResult {
        pair_id: pair.id.clone(),
        ..Default::default()
    };

    let source = Path::new(&pair.source);
    let target = Path::new(&pair.target);

    if !source.is_dir() {
        result.errors.push(format!("输入目录不存在: {}", pair.source));
        result.duration_ms = start.elapsed().as_millis() as u64;
        return result;
    }
    // 规范化为真实位置后再比较：处理大小写、`..`、相对路径以及 junction / 符号链接
    let resolved_source = match resolve_path(source) {
        Ok(p) => p,
        Err(e) => {
            result.errors.push(format!("解析输入目录路径失败: {e}"));
            result.duration_ms = start.elapsed().as_millis() as u64;
            return result;
        }
    };
    let resolved_target = match resolve_path(target) {
        Ok(p) => p,
        Err(e) => {
            result.errors.push(format!("解析输出目录路径失败: {e}"));
            result.duration_ms = start.elapsed().as_millis() as u64;
            return result;
        }
    };
    if paths_overlap(&resolved_source, &resolved_target) {
        result
            .errors
            .push("输入目录与输出目录存在包含关系，已跳过以防递归复制".to_string());
        result.duration_ms = start.elapsed().as_millis() as u64;
        return result;
    }
    if let Err(e) = fs::create_dir_all(target) {
        result.errors.push(format!("创建输出目录失败: {e}"));
        result.duration_ms = start.elapsed().as_millis() as u64;
        return result;
    }

    // 收集源文件的相对路径；未开启递归时仅同步该目录下第一层的文件。
    // 遍历出错（如子目录无读取权限）计入 errors，避免漏同步却显示成功
    let mut walker = WalkDir::new(source);
    if !pair.recursive {
        walker = walker.max_depth(1);
    }
    let source_entries: Vec<PathBuf> = walker
        .into_iter()
        .filter_map(|entry| match entry {
            Ok(e) => Some(e),
            Err(e) => {
                let path = e.path().map(|p| p.display().to_string()).unwrap_or_default();
                // walkdir 的 Display 会再带一遍路径，优先取底层 IO 错误（如「拒绝访问」）
                let reason = e.io_error().map_or_else(|| e.to_string(), |io| io.to_string());
                result.errors.push(format!("读取失败 {path}: {reason}"));
                None
            }
        })
        .filter(|e| e.file_type().is_file())
        .filter_map(|e| e.path().strip_prefix(source).ok().map(|p| p.to_path_buf()))
        .collect();

    let total = source_entries.len();
    // 进度事件节流：首个、最后一个、以及距上次超过间隔时才推送，事件量与文件数脱钩
    let mut last_emit: Option<Instant> = None;

    for (i, rel) in source_entries.iter().enumerate() {
        let src_file = source.join(rel);
        let dst_file = target.join(rel);

        if i + 1 == total || last_emit.map_or(true, |t| t.elapsed() >= PROGRESS_INTERVAL) {
            let _ = app.emit(
                "sync-progress",
                SyncProgress {
                    pair_id: pair.id.clone(),
                    current_file: rel.to_string_lossy().to_string(),
                    done: i + 1,
                    total,
                },
            );
            last_emit = Some(Instant::now());
        }

        if let Some(parent) = dst_file.parent() {
            if let Err(e) = fs::create_dir_all(parent) {
                result
                    .errors
                    .push(format!("创建目录失败 {}: {e}", parent.display()));
                continue;
            }
        }

        match needs_copy(&src_file, &dst_file) {
            Ok(true) => match copy_file_atomically(&src_file, &dst_file) {
                Ok(()) => result.copied += 1,
                Err(e) => result
                    .errors
                    .push(format!("复制失败 {}: {e}", rel.display())),
            },
            Ok(false) => result.skipped += 1,
            Err(e) => result
                .errors
                .push(format!("比较文件失败 {}: {e}", rel.display())),
        }
    }

    result.duration_ms = start.elapsed().as_millis() as u64;
    result
}

fn needs_copy(src: &Path, dst: &Path) -> std::io::Result<bool> {
    if !dst.exists() {
        return Ok(true);
    }
    let src_meta = fs::metadata(src)?;
    let dst_meta = fs::metadata(dst)?;
    if src_meta.len() != dst_meta.len() {
        return Ok(true);
    }
    let src_mtime = src_meta.modified()?;
    let dst_mtime = dst_meta.modified()?;
    Ok(src_mtime > dst_mtime)
}

/// 把路径归一到真实位置：存在时直接 canonicalize；不存在时规范化最近的已存在祖先，
/// 再把未创建的部分逐段拼回（顺带处理 `.` 和 `..`）
fn resolve_path(path: &Path) -> io::Result<PathBuf> {
    if path.exists() {
        return fs::canonicalize(path);
    }
    match path.components().next_back() {
        Some(Component::CurDir) => resolve_path(path.parent().unwrap_or(path)),
        Some(Component::ParentDir) => {
            let base = resolve_path(path.parent().ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "路径缺少父目录")
            })?)?;
            Ok(base.parent().map_or(base.clone(), Path::to_path_buf))
        }
        Some(Component::Normal(name)) => {
            let base = resolve_path(path.parent().ok_or_else(|| {
                io::Error::new(io::ErrorKind::InvalidInput, "路径缺少父目录")
            })?)?;
            Ok(base.join(name))
        }
        // Prefix / RootDir 或空路径：交给 canonicalize 给出标准错误
        _ => fs::canonicalize(path),
    }
}

/// 判断两个已规范化的路径是否相同或存在包含关系；Windows 上按不区分大小写比较
fn paths_overlap(a: &Path, b: &Path) -> bool {
    #[cfg(windows)]
    {
        let a = a.to_string_lossy().to_lowercase();
        let b = b.to_string_lossy().to_lowercase();
        let (a, b) = (Path::new(&a), Path::new(&b));
        a == b || a.starts_with(b) || b.starts_with(a)
    }
    #[cfg(not(windows))]
    {
        a == b || a.starts_with(b) || b.starts_with(a)
    }
}

/// 先复制到同目录临时文件，成功后再 rename 替换目标，避免失败时留下半截文件
fn copy_file_atomically(src: &Path, dst: &Path) -> io::Result<()> {
    let parent = dst.parent().ok_or_else(|| {
        io::Error::new(io::ErrorKind::InvalidInput, "目标路径缺少父目录")
    })?;
    let tmp_path = parent.join(format!(".mirrorsync-{}.tmp", Uuid::new_v4().simple()));
    match fs::copy(src, &tmp_path).and_then(|_| fs::rename(&tmp_path, dst)) {
        Ok(()) => Ok(()),
        Err(e) => {
            let _ = fs::remove_file(&tmp_path);
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mirrorsync-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn resolve_path_handles_dotdot_and_missing_child() {
        let root = temp_dir();
        let a = root.join("a");
        fs::create_dir_all(&a).unwrap();

        let expected = fs::canonicalize(&a).unwrap();
        assert_eq!(resolve_path(&root.join("a").join("..").join("a")).unwrap(), expected);

        let missing = resolve_path(&root.join("a").join("new").join("..").join("b")).unwrap();
        assert_eq!(missing, expected.join("b"));

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn paths_overlap_detects_containment_and_boundaries() {
        let root = temp_dir();
        let a = root.join("a");
        let b = root.join("a").join("b");
        let ab = root.join("ab");
        fs::create_dir_all(&b).unwrap();
        fs::create_dir_all(&ab).unwrap();

        let (ra, rb, rab) = (
            resolve_path(&a).unwrap(),
            resolve_path(&b).unwrap(),
            resolve_path(&ab).unwrap(),
        );
        assert!(paths_overlap(&ra, &ra));
        assert!(paths_overlap(&ra, &rb));
        assert!(paths_overlap(&rb, &ra));
        assert!(!paths_overlap(&ra, &rab));

        #[cfg(windows)]
        {
            let lower = root.join("a").join("B");
            let rlower = resolve_path(&lower).unwrap();
            assert!(paths_overlap(&rb, &rlower));
        }

        let _ = fs::remove_dir_all(&root);
    }

    #[test]
    fn copy_file_atomically_copies_overwrites_and_cleans_temp() {
        let root = temp_dir();
        let src = root.join("src.txt");
        let dst = root.join("dst.txt");
        fs::write(&src, b"hello").unwrap();

        copy_file_atomically(&src, &dst).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"hello");

        fs::write(&src, b"world!").unwrap();
        copy_file_atomically(&src, &dst).unwrap();
        assert_eq!(fs::read(&dst).unwrap(), b"world!");

        let leftovers: Vec<_> = fs::read_dir(&root)
            .unwrap()
            .filter_map(|e| e.ok())
            .map(|e| e.file_name().to_string_lossy().to_string())
            .filter(|name| name.ends_with(".tmp"))
            .collect();
        assert!(leftovers.is_empty(), "残留临时文件: {leftovers:?}");

        let _ = fs::remove_dir_all(&root);
    }
}
