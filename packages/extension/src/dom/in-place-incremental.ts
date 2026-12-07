import { progressText } from '@/src/core/translation-status';
import { EXPIRED_TASK_RESPONSE, sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { collectPageText } from './collector';
import {
  addInFlight,
  applyBatchEntries,
  emptyProgress,
  makeStatusBar,
  mergeProgressDelta,
  mergeProgressSnapshot,
  removeInFlight,
  showPendingRetry,
  snapshotTextNodes,
  stopSessionWatching,
  type ActiveIncrementalTask,
  type PageState,
} from './in-place-session';
import type { StatusBarHandle } from './status-bar';

interface BatchCallbacks {
  isCurrent: (s: PageState) => boolean;
  onStopFollowUp: (doc: Document) => void;
}

export function rescanUnfinished(session: PageState, callbacks: BatchCallbacks) {
  session.rescanAfterFailure = false;
  session.incomplete = false;
  session.watching = true;
  session.watcher.start();
  session.state = 'partial';
  // Leave other queued failures for their own retry with their existing snapshots.
  const reserved = new WeakSet<Text>();
  for (const failure of session.failures.values()) addInFlight(reserved, failure.nodes);
  runIncrementalBatch(session, [session.document.body], callbacks, reserved);
  updatePageStatus(session);
}

export function settlePage(session: PageState, callbacks: BatchCallbacks) {
  if (session.rescanAfterFailure && session.watching) {
    rescanUnfinished(session, callbacks);
  } else updatePageStatus(session);
}

function updatePageStatus(session: PageState) {
  session.state =
    session.incomplete || session.failures.size || session.incrementalTasks.size ? 'partial' : 'translated';
}

export function recoverExpiredTask(session: PageState, id: string, bar: StatusBarHandle, callbacks: BatchCallbacks) {
  session.failures.delete(id);
  rescanUnfinished(session, callbacks);
  if (session.incrementalTasks.size || showPendingRetry(session, bar)) return;
  bar.hidePrimaryAction();
  bar.hideRetry();
  bar.setProgress(null);
  bar.setLabel('任务已过期，当前页面没有待补翻内容');
  bar.scheduleDismiss();
}

export function runIncrementalBatch(
  session: PageState,
  roots: Element[],
  callbacks: BatchCallbacks,
  reserved?: WeakSet<Text>,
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
    skipNodes: { has: (node) => session.inFlightNodes.has(node) || Boolean(reserved?.has(node)) },
    beforeMutate: session.watcher.withSelfMutation,
  });
  if (!text.units.length) return;

  const batchNodes = snapshotTextNodes(text.nodes);
  const handle: ActiveIncrementalTask = {};
  session.incrementalTasks.add(handle);
  let inFlight = session.inFlightNodes;
  addInFlight(inFlight, batchNodes);

  const meta = {
    domain: session.document.location?.hostname || undefined,
    url: session.document.location?.href || undefined,
    title: session.document.title || undefined,
  };
  void (async () => {
    const generation = session.watchGeneration;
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
      session.incrementalTasks.delete(handle);
      removeInFlight(inFlight, batchNodes);
      if (!callbacks.isCurrent(session) || generation !== session.watchGeneration) return;
      if (session.state === 'waiting') stopSessionWatching(session);
      session.state = 'partial';
      session.incomplete = true;
      const bar = makeStatusBar(session, error instanceof Error ? error.message : '无法补翻新增内容。');
      bar.setProgress(null);
      bar.showClose();
      showPendingRetry(session, bar);
      return;
    }

    if (!callbacks.isCurrent(session)) {
      removeInFlight(inFlight, batchNodes);
      return;
    }
    if (!session.watching || generation !== session.watchGeneration) {
      removeInFlight(inFlight, batchNodes);
      void sendTaskControl('stop-task', taskId).catch(() => {});
      return;
    }

    let bar = session.statusBar ?? makeStatusBar(session, '正在补翻新增内容…');
    const showRunning = (label: string) => {
      bar.cancelDismiss();
      bar.hideRetry();
      bar.hideClose();
      bar.setLabel(label);
      bar.setProgress(0);
      bar.setPrimaryAction('停止补翻', () => callbacks.onStopFollowUp(session.document));
    };
    showRunning('正在补翻新增内容…');

    const finalized = new Set<string>();
    const skipped = new Set<string>();
    let maxPercent = 0;
    let currentProgress = emptyProgress();

    const finishIncremental = (progress: TranslationProgress) => {
      session.incrementalTasks.delete(handle);
      removeInFlight(inFlight, batchNodes);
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
      if (progress.status === 'partial_failed' || progress.status === 'failed') {
        session.failures.set(taskId, {
          nodes: batchNodes,
          label: progressText(progress, Boolean(skipped.size)),
          retry,
        });
        session.state = 'partial';
        if (progress.status === 'failed') {
          stopSessionWatching(session);
          session.rescanAfterFailure = true;
        }
      } else if (progress.status === 'completed') {
        session.failures.delete(taskId);
        session.incomplete ||= Boolean(skipped.size);
        settlePage(session, callbacks);
      }
      if (session.incrementalTasks.size || showPendingRetry(session, bar)) return;
      bar.hidePrimaryAction();
      bar.hideRetry();
      bar.setProgress(null);
      bar.setLabel(
        skipped.size
          ? '部分新增内容无法安全回填，已保留原文'
          : progress.fromCache
            ? '新增内容来自缓存'
            : '新增内容已翻译',
      );
      bar.scheduleDismiss();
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

    const disconnected = (label: string) => {
      session.incrementalTasks.delete(handle);
      removeInFlight(inFlight, batchNodes);
      if (!callbacks.isCurrent(session)) return;
      session.failures.delete(taskId);
      session.incomplete = true;
      session.state = 'partial';
      if (showPendingRetry(session, bar)) return;
      bar.hidePrimaryAction();
      bar.setProgress(null);
      bar.setLabel(label);
      bar.showClose();
    };

    const connect = () => {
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
        onMissing: () => disconnected('补翻任务已中断'),
        onError: () => disconnected('无法获取补翻状态'),
      });
    };

    async function retry(activeBar: StatusBarHandle) {
      bar = activeBar;
      showRunning('正在重试失败内容…');
      const generation = session.watchGeneration;
      session.incrementalTasks.add(handle);
      inFlight = session.inFlightNodes;
      addInFlight(inFlight, batchNodes);
      try {
        const response = await browser.runtime.sendMessage({ type: 'retry-task', id: taskId });
        if (!callbacks.isCurrent(session)) return;
        if (generation !== session.watchGeneration) {
          if (response?.ok) void sendTaskControl('stop-task', taskId).catch(() => {});
          return;
        }
        if (response?.code === EXPIRED_TASK_RESPONSE.code) {
          session.incrementalTasks.delete(handle);
          removeInFlight(inFlight, batchNodes);
          recoverExpiredTask(session, taskId, bar, callbacks);
          return;
        }
        if (!response?.ok) throw new Error(response?.error ?? '无法重试。');
        session.watching = true;
        session.watcher.start();
        currentProgress = emptyProgress();
        maxPercent = 0;
        connect();
      } catch (error) {
        session.incrementalTasks.delete(handle);
        removeInFlight(inFlight, batchNodes);
        if (!callbacks.isCurrent(session) || generation !== session.watchGeneration) return;
        session.failures.set(taskId, {
          nodes: batchNodes,
          label: error instanceof Error ? error.message : '无法重试。',
          retry,
        });
        showPendingRetry(session, bar);
      }
    }
    connect();
  })();
}
