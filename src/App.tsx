import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Plus, RefreshCw, FolderSync, CircleArrowUp } from "lucide-react";
import { Toaster, toast } from "sonner";
import { getVersion } from "@tauri-apps/api/app";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { Button } from "./components/ui/button";
import { Checkbox } from "./components/ui/checkbox";
import { PairCard } from "./components/PairCard";
import { PairDialog } from "./components/PairDialog";
import { UpdateDialog } from "./components/UpdateDialog";
import { ThemeMenu } from "./components/ThemeMenu";
import {
  addPair,
  deletePair,
  listPairs,
  onSyncProgress,
  setSelected,
  syncPairs,
  updatePair,
} from "./lib/api";
import type { SyncPair, SyncProgress, SyncResult } from "./lib/types";

// 删除后给 5 秒撤销窗口，超时才真正写盘
const DELETE_UNDO_MS = 5000;

// sonner 配色映射到项目 token，深浅色自动跟随
const TOAST_VARS = {
  "--normal-bg": "var(--surface)",
  "--normal-text": "var(--ink)",
  "--normal-border": "var(--line)",
  "--success-bg": "var(--surface)",
  "--success-text": "var(--ink)",
  "--success-border": "var(--line)",
  "--warning-bg": "var(--surface)",
  "--warning-text": "var(--ink)",
  "--warning-border": "var(--line)",
  "--error-bg": "var(--surface)",
  "--error-text": "var(--ink)",
  "--error-border": "var(--line)",
  "--border-radius": "14px",
} as CSSProperties;

const TOAST_OPTIONS = {
  style: { boxShadow: "var(--elev-float)" },
  actionButtonStyle: {
    background: "var(--ink)",
    color: "var(--on-ink)",
    fontWeight: 600,
    borderRadius: "10px",
  },
};

interface PendingDelete {
  pair: SyncPair;
  index: number;
  timer: ReturnType<typeof setTimeout>;
}

function App() {
  const [pairs, setPairs] = useState<SyncPair[]>([]);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingPair, setEditingPair] = useState<SyncPair | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [progressByPair, setProgressByPair] = useState<Record<string, SyncProgress>>({});
  const [results, setResults] = useState<SyncResult[]>([]);
  const [version, setVersion] = useState("");
  const [update, setUpdate] = useState<Update | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const pendingDeletes = useRef<Map<string, PendingDelete>>(new Map());

  // 启动时检查一次更新；失败（如离线）静默，不打扰用户
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch(() => {});
    check()
      .then(setUpdate)
      .catch((e) => console.warn("检查更新失败", e));
  }, []);

  // 手动检查：无论结果如何都给出反馈
  const handleCheckUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const found = await check();
      if (found) setUpdate(found);
      else toast.success("已是最新版本");
    } catch (e) {
      toast.error(`检查更新失败: ${e}`);
    } finally {
      setCheckingUpdate(false);
    }
  };

  useEffect(() => {
    listPairs()
      .then(setPairs)
      .catch((e) => toast.error(`加载配置失败: ${e}`));
  }, []);

  useEffect(() => {
    const unlisten = onSyncProgress((progress) => {
      setProgressByPair((prev) => ({ ...prev, [progress.pair_id]: progress }));
    });
    return () => {
      unlisten.then((f) => f());
    };
  }, []);

  // 应用退出时清理未触发的撤销定时器（未提交的删除保留配置，偏安全）
  useEffect(() => {
    const pending = pendingDeletes.current;
    return () => {
      pending.forEach(({ timer }) => clearTimeout(timer));
      pending.clear();
    };
  }, []);

  const resultsByPair = useMemo(
    () => Object.fromEntries(results.map((r) => [r.pair_id, r])),
    [results],
  );
  const selectedCount = pairs.filter((p) => p.selected).length;
  const allSelected = pairs.length > 0 && selectedCount === pairs.length;
  const someSelected = selectedCount > 0 && !allSelected;

  const toggleAll = async (checked: boolean) => {
    // 只对实际发生变化的项提交，并记住原值以便失败回滚
    const affected = pairs.filter((p) => p.selected !== checked);
    if (affected.length === 0) return;
    setPairs((prev) => prev.map((p) => ({ ...p, selected: checked })));
    try {
      await setSelected(
        affected.map((p) => p.id),
        checked,
      );
    } catch (e) {
      const previous = new Map(affected.map((p) => [p.id, p.selected]));
      setPairs((prev) =>
        prev.map((p) => {
          const old = previous.get(p.id);
          return old === undefined ? p : { ...p, selected: old };
        }),
      );
      toast.error(`保存勾选状态失败: ${e}`);
    }
  };

  const togglePair = async (id: string, checked: boolean) => {
    const previous = pairs.find((p) => p.id === id)?.selected;
    setPairs((prev) => prev.map((p) => (p.id === id ? { ...p, selected: checked } : p)));
    try {
      await setSelected([id], checked);
    } catch (e) {
      setPairs((prev) =>
        prev.map((p) => (p.id === id && previous !== undefined ? { ...p, selected: previous } : p)),
      );
      toast.error(`保存勾选状态失败: ${e}`);
    }
  };

  const handleSubmit = async (data: {
    name: string;
    source: string;
    target: string;
    recursive: boolean;
  }) => {
    try {
      if (editingPair) {
        const updated = { ...editingPair, ...data };
        await updatePair(updated);
        setPairs((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
        toast.success("已保存修改");
      } else {
        const created = await addPair(data.name, data.source, data.target, data.recursive);
        setPairs((prev) => [...prev, created]);
        toast.success("已添加目录对");
      }
    } catch (e) {
      toast.error(`保存失败: ${e}`);
    } finally {
      setEditingPair(null);
    }
  };

  const undoDelete = (id: string) => {
    const pending = pendingDeletes.current.get(id);
    if (!pending) return;
    clearTimeout(pending.timer);
    pendingDeletes.current.delete(id);
    setPairs((prev) => {
      if (prev.some((p) => p.id === id)) return prev;
      const next = [...prev];
      next.splice(Math.min(pending.index, next.length), 0, pending.pair);
      return next;
    });
    toast.dismiss(`delete-${id}`);
  };

  const handleDelete = (pair: SyncPair) => {
    const index = pairs.findIndex((p) => p.id === pair.id);
    setPairs((prev) => prev.filter((p) => p.id !== pair.id));
    setResults((prev) => prev.filter((r) => r.pair_id !== pair.id));
    setProgressByPair((prev) => {
      const next = { ...prev };
      delete next[pair.id];
      return next;
    });

    const toastId = `delete-${pair.id}`;
    const timer = setTimeout(() => {
      pendingDeletes.current.delete(pair.id);
      deletePair(pair.id).catch((e) => {
        setPairs((prev) => {
          if (prev.some((p) => p.id === pair.id)) return prev;
          const next = [...prev];
          next.splice(Math.min(index, next.length), 0, pair);
          return next;
        });
        toast.error(`删除失败: ${e}`);
      });
    }, DELETE_UNDO_MS);
    pendingDeletes.current.set(pair.id, { pair, index, timer });

    toast(`已删除「${pair.name || "未命名目录对"}」`, {
      id: toastId,
      duration: DELETE_UNDO_MS,
      action: { label: "撤销", onClick: () => undoDelete(pair.id) },
    });
  };

  const handleSync = async () => {
    const ids = pairs.filter((p) => p.selected).map((p) => p.id);
    if (ids.length === 0) return;
    setSyncing(true);
    setProgressByPair({});
    setResults([]);
    try {
      const res = await syncPairs(ids);
      setResults(res);
      const hasError = res.some((r) => r.errors.length > 0);
      if (hasError) {
        toast.warning("同步完成，但部分目录对存在错误，请查看卡片");
      } else {
        toast.success("同步完成");
      }
    } catch (e) {
      toast.error(`同步失败: ${e}`);
    } finally {
      setSyncing(false);
    }
  };

  const openNewDialog = () => {
    setEditingPair(null);
    setDialogOpen(true);
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[784px] flex-col px-6 pb-10 pt-7 md:px-8">
      <Toaster
        position="bottom-right"
        style={TOAST_VARS}
        toastOptions={TOAST_OPTIONS}
        offset={24}
      />

      <header className="flex flex-wrap items-center justify-between gap-3 pb-6">
        <div className="flex items-center gap-2.5">
          <img src="/favicon.svg" alt="" className="size-7 rounded-lg" />
          <div>
            <h1 className="text-[17px] leading-tight font-bold tracking-tight text-ink">
              MirrorSync
            </h1>
            <p className="text-[11px] leading-tight text-ink-3">本地 · 单向镜像</p>
          </div>
        </div>
        <div className="flex items-center gap-1">
          <ThemeMenu />
          <Button
            variant="ghost"
            size="sm"
            className="num font-normal text-ink-3"
            onClick={handleCheckUpdate}
            disabled={checkingUpdate}
            title="检查更新"
          >
            <CircleArrowUp className={`size-3.5 ${checkingUpdate ? "animate-pulse" : ""}`} />
            {version && `v${version}`}
          </Button>
          <Button variant="outline" size="sm" className="ml-1" onClick={openNewDialog}>
            <Plus className="size-3.5" />
            新建目录对
          </Button>
        </div>
      </header>

      {pairs.length === 0 ? (
        <div className="flex flex-1 items-center justify-center py-16">
          <div className="w-full max-w-sm rounded-card bg-surface px-6 py-10 text-center shadow-card">
            <div className="mx-auto grid size-12 place-items-center rounded-[14px] bg-muted text-ink-3">
              <FolderSync className="size-5" />
            </div>
            <h2 className="mt-4 text-[15px] font-semibold text-ink">还没有目录对</h2>
            <p className="mt-1.5 text-[13px] leading-relaxed text-ink-3">
              添加一组输入 / 输出目录，开始单向镜像同步
            </p>
            <Button className="mt-5" onClick={openNewDialog}>
              <Plus className="size-4" />
              添加第一个目录对
            </Button>
          </div>
        </div>
      ) : (
        <>
          <section className="rounded-card bg-surface p-6 shadow-card">
            <div className="flex flex-wrap items-end justify-between gap-4">
              <div className="min-w-0">
                <p className="text-xs text-ink-3">已选目录对</p>
                <p className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="num text-[44px] leading-none font-bold tracking-tight text-ink">
                    {selectedCount}
                  </span>
                  <span className="num text-lg text-ink-3">/ {pairs.length}</span>
                </p>
                <p className="mt-3 text-xs text-ink-3">
                  仅复制新增和变化的文件，不删除输出目录原有文件
                </p>
              </div>
              <Button
                size="lg"
                onClick={handleSync}
                disabled={selectedCount === 0 || syncing}
                className="mb-0.5"
              >
                {syncing ? (
                  <RefreshCw className="size-4 animate-spin" />
                ) : (
                  <FolderSync className="size-4" />
                )}
                {syncing ? "同步中…" : "开始同步"}
              </Button>
            </div>
          </section>

          <section className="mt-6">
            <div className="mb-3 flex items-center justify-between px-1">
              <h2 className="text-xs font-medium text-ink-3">
                目录对 <span className="num font-normal">{pairs.length}</span>
              </h2>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-ink-2 select-none">
                <Checkbox
                  checked={allSelected ? true : someSelected ? "indeterminate" : false}
                  onCheckedChange={(v) => toggleAll(v === true)}
                />
                全选
              </label>
            </div>

            <div className="space-y-3">
              {pairs.map((pair) => (
                <PairCard
                  key={pair.id}
                  pair={pair}
                  progress={syncing ? progressByPair[pair.id] : undefined}
                  result={resultsByPair[pair.id]}
                  onToggle={(checked) => togglePair(pair.id, checked)}
                  onEdit={() => {
                    setEditingPair(pair);
                    setDialogOpen(true);
                  }}
                  onDelete={() => handleDelete(pair)}
                />
              ))}
            </div>
          </section>
        </>
      )}

      <PairDialog
        open={dialogOpen}
        onOpenChange={setDialogOpen}
        initial={editingPair}
        onSubmit={handleSubmit}
      />

      <UpdateDialog update={update} syncing={syncing} onClose={() => setUpdate(null)} />
    </main>
  );
}

export default App;
