import { translationPrompt } from '@/src/core/prompt';
import { progressText } from '@/src/core/translation-status';
import { DEFAULT_TRANSLATION_PROMPT } from '@/src/shared/constants';
import { EXPIRED_TASK_RESPONSE, sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { PageStatusCode, PageTranslationStatus, TranslationProgress } from '@/src/shared/types';
import { pageRouteKey } from '@/src/shared/urls';
import { applyTranslation, collectPageText, restoreTranslation, type CollectOptions } from './collector';
import {
  applyBatchEntries,
  emptyProgress,
  makeStatusBar,
  mergeProgressDelta,
  mergeProgressSnapshot,
  snapshotTextNodes,
  showPendingRetry,
  stopSessionWatching,
  teardownSessionCore,
  type PageState,
} from './in-place-session';
import { recoverExpiredTask, rescanUnfinished, runIncrementalBatch, settlePage } from './in-place-incremental';
import { hasEffectiveMarkedNodesIn, restoreAllMarkedNodesIn } from './node-markers';
import { createDomWatcher, createRouteGuard } from './observer';
import { showTransientStatus } from './status-bar';

export interface TranslatePageOptions extends CollectOptions {
  preference?: string;
  debounceMs?: number;
  maxWaitMs?: number;
}

let state: PageState | undefined;

function teardownSession(session: PageState, mode: 'route-change' | 'reset'): void {
  teardownSessionCore(session, mode);
  if (state === session) state = undefined;
}

function isCurrentSession(session: PageState): boolean {
  session.routeGuard.check();
  if (state === session && pageRouteKey(session.document.location.href) === session.url) return true;
  if (state === session) teardownSession(session, 'route-change');
  return false;
}

export function pageStatus(document: Document): PageStatusCode {
  state?.routeGuard.check();
  if (!state || state.url !== pageRouteKey(document.location.href)) return 'original';
  return state.state === 'original' ? 'restored' : state.state;
}

export function pageStateInfo(document: Document): PageTranslationStatus {
  const status = pageStatus(document);
  const active = Boolean(state && state.url === pageRouteKey(document.location.href));
  return {
    status,
    watching: Boolean(active && state!.watching),
    incrementalRunning: Boolean(active && state!.incrementalTasks.size > 0),
  };
}

export function notifyPageUrlChanged(nextUrl?: string): void {
  state?.routeGuard.notifyUrl(nextUrl);
}

export function stopFollowUp(document: Document): PageTranslationStatus {
  state?.routeGuard.check();
  if (!state || state.url !== pageRouteKey(document.location.href)) return pageStateInfo(document);
  const current = state;
  stopSessionWatching(current);
  current.statusBar?.dismiss();
  current.statusBar = undefined;
  if (current.state === 'waiting') {
    teardownSession(current, 'reset');
  }
  showTransientStatus(document, '已停止补翻');
  return pageStateInfo(document);
}

function toastWithSession(session: PageState, message: string): void {
  showTransientStatus(session.document, message, {
    ignoreHost: session.watcher.ignoreHost,
    unignoreHost: session.watcher.unignoreHost,
  });
}

function resumeAndRescan(session: PageState): void {
  // The fresh collection retries every unfinished visible node with current DOM snapshots.
  session.failures.clear();
  rescanUnfinished(session, { isCurrent: isCurrentSession, onStopFollowUp: stopFollowUp });
}

export async function resumeFollowUp(document: Document): Promise<PageTranslationStatus> {
  state?.routeGuard.check();
  if (!state || state.url !== pageRouteKey(document.location.href) || state.watching) return pageStateInfo(document);
  if (state.state !== 'translated' && state.state !== 'partial') return pageStateInfo(document);
  const current = state;
  resumeAndRescan(current);
  toastWithSession(current, '已继续补翻');
  return pageStateInfo(document);
}

export async function translatePage(
  document: Document,
  force = false,
  options: TranslatePageOptions = {},
): Promise<void> {
  const url = pageRouteKey(document.location.href);
  state?.routeGuard.check();
  if (state && state.url !== url) teardownSession(state, 'route-change');

  if (force && state) {
    const prev = state;
    if (prev.state === 'running' && prev.initialTaskId) {
      void sendTaskControl('cancel-task', prev.initialTaskId).catch(() => {});
    }
    teardownSession(prev, 'reset');
  }
  if (force) {
    restoreAllMarkedNodesIn(document, document.body);
  }

  if (!force && (state?.state === 'translated' || state?.state === 'partial')) {
    const current = state;
    stopSessionWatching(current);
    current.statusBar?.dismiss();
    current.statusBar = undefined;
    current.restoredNodes = restoreAllMarkedNodesIn(document, document.body, current.prompt);
    current.state = 'original';
    showTransientStatus(document, '已还原原文');
    return;
  }

  if (!force && state?.state === 'waiting') {
    stopFollowUp(document);
    return;
  }

  if (!force && state?.state === 'original') {
    const current = state;
    let skipped = false;
    const applyOptions = { prompt: current.prompt, beforeMutate: current.watcher.withSelfMutation };
    for (const snapshot of current.restoredNodes) {
      if (snapshot.translated !== undefined && !applyTranslation(snapshot, snapshot.translated, false, applyOptions)) {
        skipped = true;
      }
    }
    current.restoredNodes = [];
    resumeAndRescan(current);
    if (skipped) throw new Error('部分内容无法安全回填，已保留原文');
    toastWithSession(current, '已切换为译文');
    return;
  }

  if (state?.state === 'running') return;

  const preference = options.preference ?? DEFAULT_TRANSLATION_PROMPT;
  const prompt = translationPrompt('one_click', preference);
  const translateCodeBlocks = options.translateCodeBlocks ?? true;

  const callbacks = { isCurrent: isCurrentSession, onStopFollowUp: stopFollowUp };
  const watcher = createDomWatcher(document, (elements) => runIncrementalBatch(current, elements, callbacks), {
    debounceMs: options.debounceMs,
    maxWaitMs: options.maxWaitMs,
  });
  const text = collectPageText(document, { translateCodeBlocks, prompt, beforeMutate: watcher.withSelfMutation });
  const routeGuard = createRouteGuard(document, () => teardownSession(current, 'route-change'));
  const current: PageState = {
    document,
    url,
    preference,
    prompt,
    translateCodeBlocks,
    state: text.units.length ? 'running' : 'waiting',
    watching: true,
    incomplete: false,
    failures: new Map(),
    rescanAfterFailure: false,
    watchGeneration: 0,
    incrementalTasks: new Set(),
    incSeq: 0,
    restoredNodes: [],
    inFlightNodes: new WeakSet(),
    pendingDirty: new Set(),
    watcher,
    routeGuard,
  };
  state = current;
  watcher.start();

  if (!text.units.length) {
    if (hasEffectiveMarkedNodesIn(document, document.body, prompt)) {
      current.state = 'translated';
      current.incomplete = false;
      toastWithSession(current, '当前页面已是译文，持续监听新增内容');
      return;
    }
    const bar = makeStatusBar(current, '等待页面内容…');
    bar.setProgress(0);
    bar.setPrimaryAction('停止补翻', () => stopFollowUp(document));
    return;
  }

  let id: string;
  try {
    const response = await browser.runtime.sendMessage({
      type: 'start-task',
      mode: 'one_click',
      units: text.units,
      force,
      preference,
      incremental: false,
      meta: { domain: document.location.hostname || undefined, url, title: document.title || undefined },
    });
    if (!isCurrentSession(current)) return;
    if (!response?.ok || !response.id) throw new Error(response?.error ?? '无法启动翻译。');
    id = response.id;
    current.initialTaskId = id;
  } catch (error) {
    if (!isCurrentSession(current)) return;
    teardownSession(current, 'reset');
    throw error;
  }
  let bar = makeStatusBar(current, `翻译中… 0/${text.units.length}`);
  bar.setProgress(0);
  const handleCancelClick = () => {
    bar.setPrimaryAction('取消', () => {}, true);
    bar.setLabel('正在取消…');
    void sendTaskControl('cancel-task', id).catch(() => {
      bar.setLabel('取消请求发送失败');
      bar.setPrimaryAction('取消', handleCancelClick, false);
    });
  };
  bar.setPrimaryAction('取消', handleCancelClick);

  const finalized = new Set<string>();
  const skipped = new Set<string>();
  let maxPercent = 0;
  let currentProgress = emptyProgress();

  const drainPending = () => {
    if (!current.watching || !current.pendingDirty.size) return;
    const roots = Array.from(current.pendingDirty);
    current.pendingDirty.clear();
    runIncrementalBatch(current, roots, { isCurrent: isCurrentSession, onStopFollowUp: stopFollowUp });
  };

  const abortInitialUi = (label: string) => {
    current.initialSub?.();
    current.initialSub = undefined;
    stopSessionWatching(current);
    if (state === current) state = undefined;
    bar.hidePrimaryAction();
    bar.setProgress(null);
    bar.setLabel(label);
    bar.showClose();
  };

  const applyProgress = (progress: TranslationProgress) => {
    if (progress.status === 'running' || progress.status === 'pending') {
      const raw = progress.percent ?? (progress.total ? Math.round((progress.completed / progress.total) * 100) : 0);
      maxPercent = Math.max(maxPercent, raw);
      bar.setProgress(maxPercent);
      bar.setLabel(progressText({ ...progress, percent: maxPercent }));
      return;
    }
    current.initialSub?.();
    current.initialSub = undefined;
    if (progress.status === 'cancelled') {
      current.watcher.withSelfMutation(() => {
        for (const snapshot of text.nodes.values()) restoreTranslation(snapshot);
      });
      current.watching = false;
      current.watcher.stop();
      current.routeGuard.stop();
      current.pendingDirty.clear();
      if (state === current) state = undefined;
      bar.hidePrimaryAction();
      bar.setProgress(null);
      bar.setLabel(progressText(progress, Boolean(skipped.size)));
      bar.scheduleDismiss();
      return;
    }
    const label = progressText(progress, Boolean(skipped.size));
    if (progress.status === 'partial_failed' || progress.status === 'failed') {
      current.failures.set(id, { nodes: snapshotTextNodes(text.nodes), label, retry: retryInitial });
      if (progress.status === 'failed') {
        stopSessionWatching(current);
        current.rescanAfterFailure = true;
      }
    } else current.failures.delete(id);
    current.incomplete ||= Boolean(skipped.size);
    if (progress.status === 'completed') settlePage(current, callbacks);
    else current.state = 'partial';
    bar.hidePrimaryAction();
    bar.setProgress(null);
    if (!current.incrementalTasks.size && !showPendingRetry(current, bar)) {
      bar.setLabel(label);
      bar.scheduleDismiss();
    }
    drainPending();
  };

  const connectStream = () => {
    bar.cancelDismiss();
    current.initialSub?.();
    current.initialSub = subscribeTask(id, {
      onSnapshot(snapshot) {
        if (!isCurrentSession(current)) return;
        currentProgress = mergeProgressSnapshot(currentProgress, snapshot);
        if (snapshot.streaming) applyBatchEntries(current, text, snapshot.streaming, false, finalized, skipped);
        if (snapshot.results) applyBatchEntries(current, text, snapshot.results, true, finalized, skipped);
        applyProgress(currentProgress);
      },
      onDelta(delta) {
        if (!isCurrentSession(current)) return;
        currentProgress = mergeProgressDelta(currentProgress, delta);
        if (delta.streaming) applyBatchEntries(current, text, delta.streaming, false, finalized, skipped);
        if (delta.results) applyBatchEntries(current, text, delta.results, true, finalized, skipped);
        applyProgress(currentProgress);
      },
      onMissing: () => {
        if (isCurrentSession(current)) abortInitialUi('任务已中断，请重新翻译');
      },
      onReconnecting: () => {
        if (isCurrentSession(current)) bar.setLabel('连接中断，正在重试…');
      },
      onError: () => {
        if (isCurrentSession(current)) abortInitialUi('无法获取翻译状态');
      },
    });
  };

  const retryInitial = async (activeBar: typeof bar) => {
    bar = activeBar;
    const generation = current.watchGeneration;
    bar.hideRetry();
    bar.hideClose();
    bar.setLabel('正在重试失败内容…');
    try {
      const response = await browser.runtime.sendMessage({ type: 'retry-task', id });
      if (!isCurrentSession(current) || generation !== current.watchGeneration) return;
      if (response?.code === EXPIRED_TASK_RESPONSE.code) {
        recoverExpiredTask(current, id, bar, callbacks);
        return;
      }
      if (!response?.ok) throw new Error(response?.error ?? '无法重试。');
      if (current.state === 'original') {
        const applyOptions = { prompt: current.prompt, beforeMutate: current.watcher.withSelfMutation };
        for (const snapshot of text.nodes.values()) {
          if (snapshot.translated !== undefined) applyTranslation(snapshot, snapshot.translated, false, applyOptions);
        }
      }
      current.state = 'running';
      current.watching = true;
      current.watcher.start();
      maxPercent = 0;
      currentProgress = { ...currentProgress, status: 'running', failed: [], error: undefined };
      bar.setProgress(0);
      bar.setPrimaryAction('取消', () => void sendTaskControl('cancel-task', id).catch(() => {}));
      connectStream();
    } catch (error) {
      bar.setProgress(null);
      bar.setLabel(error instanceof Error ? error.message : '无法重试。');
      bar.showRetry(() => void retryInitial(bar));
      bar.showClose();
    }
  };

  connectStream();
}
