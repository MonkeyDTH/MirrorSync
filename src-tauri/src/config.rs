use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncPair {
    pub id: String,
    pub name: String,
    pub source: String,
    pub target: String,
    pub selected: bool,
    #[serde(default)]
    pub recursive: bool,
}

#[derive(Debug, Default, Serialize, Deserialize)]
pub struct Config {
    #[serde(default)]
    pub pairs: Vec<SyncPair>,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("无法获取配置目录: {e}"))?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建配置目录失败: {e}"))?;
    Ok(dir.join("config.json"))
}

pub fn load_config(app: &AppHandle) -> Result<Config, String> {
    load_config_from(&config_path(app)?)
}

pub fn save_config(app: &AppHandle, config: &Config) -> Result<(), String> {
    save_config_to(&config_path(app)?, config)
}

fn load_config_from(path: &Path) -> Result<Config, String> {
    if !path.exists() {
        return Ok(Config::default());
    }
    let raw = fs::read_to_string(path).map_err(|e| format!("读取配置失败: {e}"))?;
    serde_json::from_str(&raw).map_err(|e| format!("解析配置失败: {e}"))
}

/// 写同目录临时文件并落盘后再 rename 覆盖，避免中途崩溃留下半截 JSON
fn save_config_to(path: &Path, config: &Config) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(config).map_err(|e| format!("序列化配置失败: {e}"))?;
    let tmp_path = path.with_file_name("config.json.tmp");
    let write_tmp = || -> std::io::Result<()> {
        let mut file = fs::File::create(&tmp_path)?;
        file.write_all(raw.as_bytes())?;
        file.sync_all()
    };
    if let Err(e) = write_tmp() {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("写入配置失败: {e}"));
    }
    if let Err(e) = fs::rename(&tmp_path, path) {
        let _ = fs::remove_file(&tmp_path);
        return Err(format!("写入配置失败: {e}"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use uuid::Uuid;

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mirrorsync-config-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn save_and_load_roundtrip_without_temp_leftover() {
        let dir = temp_dir();
        let path = dir.join("config.json");
        let config = Config {
            pairs: vec![SyncPair {
                id: "id-1".to_string(),
                name: "测试".to_string(),
                source: "D:\\src".to_string(),
                target: "E:\\dst".to_string(),
                selected: true,
                recursive: true,
            }],
        };

        save_config_to(&path, &config).unwrap();
        assert!(!dir.join("config.json.tmp").exists());
        let loaded = load_config_from(&path).unwrap();
        assert_eq!(loaded.pairs.len(), 1);
        assert_eq!(loaded.pairs[0].name, "测试");
        assert!(loaded.pairs[0].recursive);

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn save_failure_keeps_original_config() {
        let dir = temp_dir();
        let path = dir.join("config.json");
        let original = Config::default();
        save_config_to(&path, &original).unwrap();
        let before = fs::read_to_string(&path).unwrap();

        // 用同名目录占住临时文件路径，迫使写入失败
        fs::create_dir_all(dir.join("config.json.tmp")).unwrap();
        let config = Config {
            pairs: vec![SyncPair {
                id: "id-2".to_string(),
                name: "新".to_string(),
                source: "D:\\src".to_string(),
                target: "E:\\dst".to_string(),
                selected: false,
                recursive: false,
            }],
        };
        assert!(save_config_to(&path, &config).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), before);

        let _ = fs::remove_dir_all(&dir);
    }
}
