import { useState } from "react";
import type { Update } from "@tauri-apps/plugin-updater";
import { toast } from "sonner";
import { Button } from "./ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog";

interface Props {
  update: Update | null;
  syncing: boolean;
  onClose: () => void;
}

// 下载进度：total 为 0 表示服务端未返回长度，此时只显示已下载字节
type Progress = { downloaded: number; total: number };

const formatMB = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// 更新说明由 scripts/updater-manifest.mjs 生成：「• 」开头为条目，其余非空行为分组标题
type Section = { title: string; items: string[] };
const parseNotes = (notes: string): Section[] =>
  notes
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .reduce<Section[]>((sections, line) => {
      if (!line.startsWith("• ")) return [...sections, { title: line, items: [] }];
      const last = sections[sections.length - 1] ?? { title: "", items: [] };
      return [...sections.slice(0, -1), { ...last, items: [...last.items, line.slice(2)] }];
    }, []);

export function UpdateDialog({ update, syncing, onClose }: Props) {
  const [progress, setProgress] = useState<Progress | null>(null);
  const downloading = progress !== null;

  const install = async () => {
    if (!update) return;
    setProgress({ downloaded: 0, total: 0 });
    try {
      // Windows 上安装步骤会强制退出应用，安装程序装完后自动重新打开，这里不会正常返回
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          setProgress({ downloaded: 0, total: event.data.contentLength ?? 0 });
        } else if (event.event === "Progress") {
          setProgress((p) => p && { ...p, downloaded: p.downloaded + event.data.chunkLength });
        }
      });
    } catch (e) {
      toast.error(`更新失败: ${e}`);
      setProgress(null);
    }
  };

  const percent =
    progress && progress.total > 0 ? Math.min(100, (progress.downloaded / progress.total) * 100) : 0;

  return (
    // 下载中不允许关闭，避免用户误以为已取消
    <Dialog open={update !== null} onOpenChange={(open) => !open && !downloading && onClose()}>
      <DialogContent
        onOpenAutoFocus={(e) => {
          // 焦点落在对话框本身，避免一打开就在「稍后」上显示焦点环
          e.preventDefault();
          (e.currentTarget as HTMLElement).focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            发现新版本 <span className="num">v{update?.version}</span>
          </DialogTitle>
          <p className="mt-1 text-xs text-ink-3">
            当前版本 <span className="num">v{update?.currentVersion}</span>
          </p>
        </DialogHeader>

        {update?.body && (
          <div className="max-h-64 space-y-4 overflow-y-auto break-words pr-1">
            {parseNotes(update.body).map((section, i) => (
              <div key={i}>
                {section.title && (
                  <h4 className="mb-1.5 text-xs font-medium text-ink-3">{section.title}</h4>
                )}
                <ul className="list-disc space-y-1 pl-5 text-sm text-ink-2 marker:text-ink-3">
                  {section.items.map((item, j) => (
                    <li key={j}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}

        {progress && (
          <div className="mt-4 space-y-1.5">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-accent transition-[width] duration-200"
                style={{ width: `${percent}%` }}
              />
            </div>
            <p className="num text-xs text-ink-3">
              {formatMB(progress.downloaded)}
              {progress.total > 0 && ` / ${formatMB(progress.total)}`}
            </p>
          </div>
        )}

        <DialogFooter>
          {syncing && !downloading && (
            <span className="mr-auto text-xs text-ink-3">同步完成后再更新</span>
          )}
          <Button variant="ghost" onClick={onClose} disabled={downloading}>
            稍后
          </Button>
          <Button onClick={install} disabled={syncing || downloading}>
            {downloading ? "正在下载…" : "立即更新"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
