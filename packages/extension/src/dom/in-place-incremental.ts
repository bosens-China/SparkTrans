import { progressText } from '@/src/core/translation-status';
import { sendTaskControl, subscribeTask, type TaskSubscription } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { applyTranslation, collectPageText, type PageText, type TextSnapshot } from './collector';
import type { DomWatcher, RouteGuard } from './observer';
import { createStatusBar, type StatusBarHandle } from './status-bar';

export interface ActiveIncrementalTask {
  taskId: string;
  nodes: Text[];
  unsubscribe: TaskSubscription;
}

export interface PageState {
  document: Document;
  url: string;
  preference: string;
  prompt: string;
  translateCodeBlocks: boolean;
  state: 'running' | 'waiting' | 'translated' | 'partial' | 'original';
  watching: boolean;
  incomplete: boolean;
  initialTaskId?: string;
  initialSub?: TaskSubscription;
  incrementalTasks: Set<ActiveIncrementalTask>;
  incSeq: number;
  restoredNodes: TextSnapshot[];
  inFlightNodes: WeakSet<Text>;
  pendingDirty: Set<Element>;
  watcher: DomWatcher;
  routeGuard: RouteGuard;
  statusBar?: StatusBarHandle;
}

export function snapshotTextNodes(nodes: Map<string, TextSnapshot>): Text[] {
  const list: Text[] = [];
  for (const snapshot of nodes.values()) {
    if (snapshot.parts) {
      for (const part of snapshot.parts) list.push(part.node);
    } else {
      list.push(snapshot.node);
    }
  }
  return list;
}

export function addInFlight(set: WeakSet<Text>, nodes: Text[]): void {
  for (const node of nodes) set.add(node);
}

export function removeInFlight(set: WeakSet<Text>, nodes: Text[]): void {
  for (const node of nodes) set.delete(node);
}

export function makeStatusBar(session: PageState, label: string): StatusBarHandle {
  session.statusBar?.dismiss();
  const bar = createStatusBar(session.document, label, {
    ignoreHost: session.watcher.ignoreHost,
    unignoreHost: session.watcher.unignoreHost,
    onDismiss: () => {
      if (session.statusBar === bar) session.statusBar = undefined;
    },
  });
  session.statusBar = bar;
  return bar;
}

export function applyBatchEntries(
  session: PageState,
  text: PageText,
  entries: Record<string, string>,
  final: boolean,
  finalized: Set<string>,
  skipped: Set<string>,
): void {
  const applyOptions = { prompt: session.prompt, beforeMutate: session.watcher.withSelfMutation };
  for (const [id, value] of Object.entries(entries)) {
    const snapshot = text.nodes.get(id);
    if (!snapshot || finalized.has(id) || skipped.has(id)) continue;
    const isPreviewUpdate = snapshot.translated !== undefined;
    if (!applyTranslation(snapshot, value, isPreviewUpdate, applyOptions)) {
      skipped.add(id);
      continue;
    }
    if (final) finalized.add(id);
  }
}

export function mergeProgressSnapshot(
  current: TranslationProgress,
  snapshot: TranslationProgress,
): TranslationProgress {
  return {
    ...snapshot,
    results: { ...current.results, ...snapshot.results },
    streaming: { ...current.streaming, ...snapshot.streaming },
  };
}

export function mergeProgressDelta(current: TranslationProgress, delta: TaskDeltaEvent): TranslationProgress {
  return {
    ...current,
    status: delta.status,
    total: delta.total,
    completed: delta.completed,
    unitTotal: delta.unitTotal ?? current.unitTotal,
    unitCompleted: delta.unitCompleted ?? current.unitCompleted,
    percent: delta.percent ?? current.percent,
    ...(delta.error !== undefined ? { error: delta.error } : {}),
    ...(delta.failed ? { failed: [...new Set([...current.failed, ...delta.failed])] } : {}),
  };
}

export function emptyProgress(): TranslationProgress {
  return { status: 'pending', total: 0, completed: 0, results: {}, streaming: {}, failed: [] };
}

export function teardownSessionCore(session: PageState, mode: 'route-change' | 'reset'): void {
  session.watching = false;
  session.watcher.stop();
  session.routeGuard.stop();
  session.pendingDirty.clear();
  session.initialSub?.();
  session.initialSub = undefined;
  for (const task of session.incrementalTasks) {
    if (mode === 'reset') task.unsubscribe.stop();
    else task.unsubscribe();
    removeInFlight(session.inFlightNodes, task.nodes);
  }
  session.incrementalTasks.clear();
  session.statusBar?.dismiss();
  session.statusBar = undefined;
}

export function stopSessionWatching(session: PageState): void {
  session.watching = false;
  session.watcher.stop();
  session.pendingDirty.clear();
  for (const task of session.incrementalTasks) {
    task.unsubscribe.stop();
    removeInFlight(session.inFlightNodes, task.nodes);
  }
  session.incrementalTasks.clear();
}

export function runIncrementalBatch(
  session: PageState,
  roots: Element[],
  callbacks: { isCurrent: (s: PageState) => boolean; onStopFollowUp: (doc: Document) => void },
): void {
  if (!callbacks.isCurrent(session) || !session.watching) return;
  if (session.state === 'running') {
    for (const root of roots) session.pendingDirty.add(root);
    return;
  }
  const text = collectPageText(session.document, {
    translateCodeBlocks: session.translateCodeBlocks,
    prompt: session.prompt,
    roots,
    idPrefix: `inc-${++session.incSeq}-`,
    skipNodes: session.inFlightNodes,
    beforeMutate: session.watcher.withSelfMutation,
  });
  if (!text.units.length) return;

  const batchNodes = snapshotTextNodes(text.nodes);
  addInFlight(session.inFlightNodes, batchNodes);

  const meta = {
    domain: session.document.location?.hostname || undefined,
    url: session.document.location?.href || undefined,
    title: session.document.title || undefined,
  };
  void (async () => {
    let taskId: string;
    try {
      const response = await browser.runtime.sendMessage({
        type: 'start-task',
        mode: 'one_click',
        units: text.units,
        force: false,
        preference: session.preference,
        incremental: true,
        meta,
      });
      if (!response?.ok || !response.id) throw new Error(response?.error ?? '无法补翻新增内容。');
      taskId = response.id as string;
    } catch (error) {
      removeInFlight(session.inFlightNodes, batchNodes);
      if (!callbacks.isCurrent(session) || !session.watching) return;
      if (session.state === 'waiting') {
        stopSessionWatching(session);
        session.state = 'partial';
        session.incomplete = true;
      }
      const bar = makeStatusBar(session, error instanceof Error ? error.message : '无法补翻新增内容。');
      bar.setProgress(null);
      bar.showClose();
      return;
    }

    if (!callbacks.isCurrent(session)) {
      removeInFlight(session.inFlightNodes, batchNodes);
      return;
    }
    if (!session.watching) {
      removeInFlight(session.inFlightNodes, batchNodes);
      void sendTaskControl('stop-task', taskId).catch(() => {});
      return;
    }

    const bar = session.statusBar ?? makeStatusBar(session, '正在补翻新增内容…');
    bar.cancelDismiss();
    bar.hideRetry();
    bar.hideClose();
    bar.setLabel('正在补翻新增内容…');
    bar.setProgress(0);
    bar.setPrimaryAction('停止补翻', () => {
      callbacks.onStopFollowUp(session.document);
    });

    const finalized = new Set<string>();
    const skipped = new Set<string>();
    let maxPercent = 0;
    let currentProgress = emptyProgress();
    const handle: ActiveIncrementalTask = {
      taskId,
      nodes: batchNodes,
      unsubscribe: Object.assign(() => {}, { stop: () => {} }),
    };

    const finishIncremental = (progress: TranslationProgress) => {
      session.incrementalTasks.delete(handle);
      removeInFlight(session.inFlightNodes, batchNodes);
      if (progress.status === 'failed') {
        session.state = 'partial';
        session.incomplete = true;
        stopSessionWatching(session);
        bar.hidePrimaryAction();
        bar.setProgress(null);
        bar.setLabel(progressText(progress, Boolean(skipped.size)));
        bar.showClose();
        return;
      }
      // A mutation can be observed while its previous text is still in flight.
      // A grouped unit is applied atomically, so revisit its siblings together.
      for (const [id, snapshot] of text.nodes) {
        const parts = snapshot.parts ?? [snapshot];
        if (!parts.some((part) => part.node.data !== (part.translated ?? part.original))) continue;
        skipped.delete(id);
        for (const { node } of parts) {
          if (node.parentElement) session.watcher.queue(node.parentElement);
        }
      }
      if (progress.status === 'partial_failed') {
        session.incomplete = true;
        session.state = 'partial';
        bar.hidePrimaryAction();
        bar.setProgress(null);
        bar.setLabel(progressText(progress, Boolean(skipped.size)));
        bar.showRetry(() => {
          void retryIncremental(session, taskId, text, finalized, skipped, bar, callbacks.isCurrent);
        });
        bar.showClose();
        return;
      }
      if (progress.status === 'completed') {
        if (skipped.size) session.incomplete = true;
        if (session.state === 'waiting') session.state = session.incomplete ? 'partial' : 'translated';
        if (session.incrementalTasks.size === 0) {
          bar.hidePrimaryAction();
          bar.setProgress(null);
          bar.setLabel(
            skipped.size
              ? '部分新增内容无法安全回填，已保留原文'
              : progress.fromCache
                ? '新增内容来自缓存'
                : '新增内容已翻译',
          );
          bar.scheduleDismiss();
        }
      }
    };

    const applyProgress = (progress: TranslationProgress) => {
      if (progress.status === 'running' || progress.status === 'pending') {
        const raw = progress.percent ?? (progress.total ? Math.round((progress.completed / progress.total) * 100) : 0);
        maxPercent = Math.max(maxPercent, raw);
        bar.setProgress(maxPercent);
        bar.setLabel(maxPercent > 0 ? `正在补翻新增内容… ${maxPercent}%` : '正在补翻新增内容…');
      } else {
        finishIncremental(progress);
      }
    };

    handle.unsubscribe = subscribeTask(taskId, {
      onSnapshot(snapshot) {
        if (!callbacks.isCurrent(session)) return;
        currentProgress = mergeProgressSnapshot(currentProgress, snapshot);
        if (snapshot.streaming) applyBatchEntries(session, text, snapshot.streaming, false, finalized, skipped);
        if (snapshot.results) applyBatchEntries(session, text, snapshot.results, true, finalized, skipped);
        applyProgress(currentProgress);
      },
      onDelta(delta: TaskDeltaEvent) {
        if (!callbacks.isCurrent(session)) return;
        currentProgress = mergeProgressDelta(currentProgress, delta);
        if (delta.streaming) applyBatchEntries(session, text, delta.streaming, false, finalized, skipped);
        if (delta.results) applyBatchEntries(session, text, delta.results, true, finalized, skipped);
        applyProgress(currentProgress);
      },
      onMissing() {
        session.incrementalTasks.delete(handle);
        removeInFlight(session.inFlightNodes, batchNodes);
        if (!callbacks.isCurrent(session)) return;
        bar.hidePrimaryAction();
        bar.setProgress(null);
        bar.setLabel('补翻任务已中断');
        bar.showClose();
      },
      onError() {
        session.incrementalTasks.delete(handle);
        removeInFlight(session.inFlightNodes, batchNodes);
        if (!callbacks.isCurrent(session)) return;
        bar.hidePrimaryAction();
        bar.setProgress(null);
        bar.setLabel('无法获取补翻状态');
        bar.showClose();
      },
    });
    session.incrementalTasks.add(handle);
  })();
}

async function retryIncremental(
  session: PageState,
  taskId: string,
  text: PageText,
  finalized: Set<string>,
  skipped: Set<string>,
  bar: StatusBarHandle,
  isCurrent: (s: PageState) => boolean,
): Promise<void> {
  bar.hideRetry();
  bar.hideClose();
  bar.setLabel('正在重试失败内容…');
  bar.setProgress(0);
  try {
    const response = await browser.runtime.sendMessage({ type: 'retry-task', id: taskId });
    if (!response?.ok) throw new Error(response?.error ?? '无法重试。');
    const batchNodes = snapshotTextNodes(text.nodes);
    const handle: ActiveIncrementalTask = {
      taskId,
      nodes: batchNodes,
      unsubscribe: Object.assign(() => {}, { stop: () => {} }),
    };
    handle.unsubscribe = subscribeTask(taskId, {
      onSnapshot(snapshot) {
        if (!isCurrent(session)) return;
        if (snapshot.streaming) applyBatchEntries(session, text, snapshot.streaming, false, finalized, skipped);
        if (snapshot.results) applyBatchEntries(session, text, snapshot.results, true, finalized, skipped);
        if (snapshot.status === 'completed') {
          session.incrementalTasks.delete(handle);
          session.incomplete = Boolean(skipped.size);
          session.state = session.incomplete ? 'partial' : 'translated';
          bar.setProgress(null);
          bar.setLabel('新增内容已翻译');
          bar.scheduleDismiss();
        } else if (snapshot.status === 'failed' || snapshot.status === 'partial_failed') {
          session.incrementalTasks.delete(handle);
          if (snapshot.status === 'failed') stopSessionWatching(session);
          bar.setProgress(null);
          bar.setLabel(progressText(snapshot, Boolean(skipped.size)));
          bar.showClose();
        }
      },
      onDelta(delta) {
        if (!isCurrent(session)) return;
        if (delta.streaming) applyBatchEntries(session, text, delta.streaming, false, finalized, skipped);
        if (delta.results) applyBatchEntries(session, text, delta.results, true, finalized, skipped);
      },
    });
    session.incrementalTasks.add(handle);
  } catch (error) {
    bar.setProgress(null);
    bar.setLabel(error instanceof Error ? error.message : '无法重试。');
    bar.showClose();
  }
}
