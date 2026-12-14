import { AlertTriangle, ArrowRight, Check, Pencil, Trash2 } from "lucide-react";
import { Checkbox } from "./ui/checkbox";
import { Button } from "./ui/button";
import type { SyncPair, SyncProgress, SyncResult } from "../lib/types";

interface Props {
  pair: SyncPair;
  progress?: SyncProgress;
  result?: SyncResult;
  onToggle: (checked: boolean) => void;
  onEdit: () => void;
  onDelete: () => void;
}

export function PairCard({ pair, progress, result, onToggle, onEdit, onDelete }: Props) {
  const name = pair.name || "未命名目录对";

  return (
    <article className="rounded-[16px] bg-surface px-4 py-3.5 shadow-card">
      <div className="flex items-start gap-3">
        <Checkbox
          checked={pair.selected}
          onCheckedChange={(v) => onToggle(v === true)}
          aria-label={`选择 ${name}`}
          className="mt-0.5"
        />

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span className="truncate text-[15px] font-semibold text-ink">{name}</span>
            <span className="shrink-0 rounded-lg bg-muted px-2 py-0.5 text-[11px] leading-none text-ink-3">
              {pair.recursive ? "含子目录" : "仅当前层"}
            </span>
          </div>
          <div className="mt-1.5 flex min-w-0 items-center gap-1.5 text-xs text-ink-3">
            <span className="truncate" title={pair.source}>
              {pair.source}
            </span>
            <ArrowRight className="size-3 shrink-0" />
            <span className="truncate" title={pair.target}>
              {pair.target}
            </span>
          </div>

          {progress && (
            <div className="mt-3">
              <div className="flex items-center gap-3">
                <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-200"
                    style={{ width: `${progress.total ? (progress.done / progress.total) * 100 : 0}%` }}
                  />
                </div>
                <span className="num shrink-0 text-xs text-ink-3">
                  {progress.done}/{progress.total}
                </span>
              </div>
              {progress.current_file && (
                <p className="mt-1.5 truncate text-xs text-ink-3">{progress.current_file}</p>
              )}
            </div>
          )}

          {result && !progress && (
            <div className="mt-3">
              <div className="flex items-center gap-1.5 text-xs text-ink-2">
                {result.errors.length === 0 ? (
                  <Check className="size-3.5 shrink-0 text-success" strokeWidth={2.5} />
                ) : (
                  <AlertTriangle className="size-3.5 shrink-0 text-danger" />
                )}
                <span>
                  复制 <span className="num">{result.copied}</span> · 跳过{" "}
                  <span className="num">{result.skipped}</span> ·{" "}
                  <span className="num">{result.duration_ms} ms</span>
                </span>
                {result.errors.length > 0 && (
                  <span className="ml-auto shrink-0 text-xs text-danger-ink">
                    <span className="num">{result.errors.length}</span> 个错误
                  </span>
                )}
              </div>
              {result.errors.length > 0 && (
                <ul className="mt-2 space-y-1 rounded-xl bg-danger-bg px-3 py-2 text-xs text-danger-ink">
                  {result.errors.map((err, i) => (
                    <li key={i} className="break-words">
                      {err}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>

        <div className="-mr-1 -mt-1 flex shrink-0 gap-0.5">
          <Button variant="ghost" size="icon" onClick={onEdit} aria-label="编辑" title="编辑">
            <Pencil className="size-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            onClick={onDelete}
            aria-label="删除"
            title="删除"
            className="hover:text-danger-ink"
          >
            <Trash2 className="size-3.5" />
          </Button>
        </div>
      </div>
    </article>
  );
}
