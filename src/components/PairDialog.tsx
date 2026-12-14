import { useEffect, useRef, useState, type FormEvent } from "react";
import { FolderOpen } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";
import { Button } from "./ui/button";
import { Segmented } from "./ui/segmented";
import { pickDirectory } from "../lib/api";
import type { SyncPair } from "../lib/types";

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initial?: SyncPair | null;
  onSubmit: (data: { name: string; source: string; target: string; recursive: boolean }) => void;
}

const fieldLabel = "mb-1.5 block text-xs text-ink-2";
const inputClass =
  "h-10 w-full rounded-control bg-muted px-3 text-sm text-ink outline-none transition-shadow placeholder:text-ink-3 focus:shadow-[0_0_0_2px_var(--focus-ring)]";

// 去掉首尾空白与成对引号（Windows 资源管理器「复制文件地址」会带双引号）
const cleanPath = (value: string) => {
  let v = value.trim();
  while (
    v.length >= 2 &&
    ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))
  ) {
    v = v.slice(1, -1).trim();
  }
  return v;
};

// 仅用于前端提示的简单规范化，最终校验以后端规范化路径为准
const normalizeForCompare = (path: string) =>
  path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

export function PairDialog({ open, onOpenChange, initial, onSubmit }: Props) {
  const [name, setName] = useState("");
  const [source, setSource] = useState("");
  const [target, setTarget] = useState("");
  const [recursive, setRecursive] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setName(initial?.name ?? "");
      setSource(initial?.source ?? "");
      setTarget(initial?.target ?? "");
      setRecursive(initial?.recursive ?? false);
    }
  }, [open, initial]);

  const chooseSource = async () => {
    const dir = await pickDirectory();
    if (dir) setSource(dir);
  };
  const chooseTarget = async () => {
    const dir = await pickDirectory();
    if (dir) setTarget(dir);
  };

  const cleanedSource = cleanPath(source);
  const cleanedTarget = cleanPath(target);

  const validationError = (() => {
    if (!cleanedSource || !cleanedTarget) return null;
    const a = normalizeForCompare(cleanedSource);
    const b = normalizeForCompare(cleanedTarget);
    if (a === b) return "输入目录和输出目录不能相同";
    if (a.startsWith(`${b}\\`) || b.startsWith(`${a}\\`)) {
      return "输入目录与输出目录不能存在包含关系，否则会导致递归复制";
    }
    return null;
  })();

  const canSubmit = cleanedSource !== "" && cleanedTarget !== "" && !validationError;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    onSubmit({
      name: name.trim(),
      source: cleanedSource,
      target: cleanedTarget,
      recursive,
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(e) => {
          e.preventDefault();
          nameRef.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{initial ? "编辑目录对" : "添加目录对"}</DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit}>
          <div className="space-y-4">
            <div>
              <label htmlFor="pair-name" className={fieldLabel}>
                备注名（可选）
              </label>
              <input
                id="pair-name"
                ref={nameRef}
                className={inputClass}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="例如：项目 A"
              />
            </div>

            <div>
              <label htmlFor="pair-source" className={fieldLabel}>
                输入目录
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="pair-source"
                  className={`${inputClass} text-[13px]`}
                  value={source}
                  onChange={(e) => setSource(e.target.value)}
                  placeholder="选择或粘贴输入目录"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-10 shrink-0"
                  onClick={chooseSource}
                  aria-label="选择输入目录"
                  title="选择输入目录"
                >
                  <FolderOpen className="size-4" />
                </Button>
              </div>
            </div>

            <div>
              <label htmlFor="pair-target" className={fieldLabel}>
                输出目录
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="pair-target"
                  className={`${inputClass} text-[13px]`}
                  value={target}
                  onChange={(e) => setTarget(e.target.value)}
                  placeholder="选择或粘贴输出目录"
                />
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="size-10 shrink-0"
                  onClick={chooseTarget}
                  aria-label="选择输出目录"
                  title="选择输出目录"
                >
                  <FolderOpen className="size-4" />
                </Button>
              </div>
            </div>

            <div>
              <span className={`${fieldLabel} mb-1.5`}>同步范围</span>
              <Segmented
                ariaLabel="同步范围"
                value={recursive ? "recursive" : "top"}
                onChange={(v) => setRecursive(v === "recursive")}
                options={[
                  { value: "top", label: "仅当前层" },
                  { value: "recursive", label: "含所有子目录" },
                ]}
              />
              <p className="mt-2 text-xs text-ink-3">
                {recursive ? "同步该目录及其所有层级子目录中的文件" : "仅同步该目录下第一层的文件"}
              </p>
            </div>

            {validationError && <p className="text-xs text-danger-ink">{validationError}</p>}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              取消
            </Button>
            <Button type="submit" disabled={!canSubmit}>
              保存
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
