import { progressText } from '@/src/core/translation-status';
import { TIMINGS } from '@/src/shared/constants';
import { sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { applyTranslation, collectPageText, restoreTranslation, type CollectOptions, type PageText } from './collector';

type PageState = {
  text: PageText;
  state: 'running' | 'translated' | 'partial' | 'original';
  incomplete: boolean;
  taskId: string;
  url: string;
};
let state: PageState | undefined;
let starting = false;
let activeTransientHost: HTMLElement | undefined;
let activeTransientTimer: ReturnType<typeof setTimeout> | undefined;

const STATUS_STYLE =
  ':host{all:initial}.status{position:fixed;bottom:16px;right:16px;z-index:2147483647;padding:10px 14px;border-radius:12px;background:#fff;color:#18181b;border:1px solid #e4e4e7;font:13px system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;gap:7px;min-width:190px;box-shadow:0 8px 24px rgba(0,0,0,.1)}.status-row{display:flex;gap:10px;align-items:center;justify-content:space-between}.label{font-variant-numeric:tabular-nums}.actions{display:flex;gap:6px;align-items:center}.progress-track{width:100%;height:3px;border-radius:999px;background:#e4e4e7;overflow:hidden}.progress-fill{height:100%;width:0;border-radius:999px;background:#18181b;transition:width .25s ease}.progress-fill.indeterminate{width:35%!important;animation:spark-indeterminate 1.2s ease-in-out infinite}@keyframes spark-indeterminate{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}button{cursor:pointer;font:inherit;border-radius:6px;border:1px solid #e4e4e7;background:#f4f4f5;color:inherit;padding:4px 10px}button:hover{background:#e4e4e7}@media(prefers-color-scheme:dark){.status{background:#18181b;color:#f4f4f5;border-color:#27272a}.progress-track{background:#27272a}.progress-fill{background:#f4f4f5}button{border-color:#3f3f46;background:#27272a}button:hover{background:#3f3f46}}';

function dismissTransientStatus() {
  if (activeTransientTimer) {
    clearTimeout(activeTransientTimer);
    activeTransientTimer = undefined;
  }
  activeTransientHost?.remove();
  activeTransientHost = undefined;
}

function showTransientStatus(document: Document, text: string) {
  dismissTransientStatus();
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STATUS_STYLE;
  const bar = document.createElement('div');
  bar.className = 'status';
  bar.textContent = text;
  shadow.append(style, bar);
  document.documentElement.append(host);
  activeTransientHost = host;
  activeTransientTimer = setTimeout(dismissTransientStatus, TIMINGS.toastDurationMs);
}

export function pageStatus(document: Document): 'original' | 'running' | 'translated' | 'partial' | 'restored' {
  if (starting) return 'running';
  if (!state || state.url !== document.location.href) return 'original';
  return state.state === 'original' ? 'restored' : state.state;
}

export async function translatePage(document: Document, force = false, options: CollectOptions = {}): Promise<void> {
  const url = document.location.href;
  if (state && state.url !== url) state = undefined;
  if (force && (state?.state === 'translated' || state?.state === 'partial')) {
    for (const snapshot of state.text.nodes.values()) restoreTranslation(snapshot);
    state = undefined;
  } else if (force && state?.state === 'original') state = undefined;

  if (state?.state === 'translated' || state?.state === 'partial') {
    for (const snapshot of state.text.nodes.values()) restoreTranslation(snapshot);
    state.state = 'original';
    showTransientStatus(document, '已还原原文');
    return;
  }
  if (state?.state === 'original') {
    let skipped = false;
    for (const snapshot of state.text.nodes.values()) {
      if (snapshot.translated !== undefined && !applyTranslation(snapshot, snapshot.translated)) skipped = true;
    }
    state.incomplete ||= skipped;
    state.state = state.incomplete ? 'partial' : 'translated';
    if (skipped) throw new Error('部分内容无法安全回填，已保留原文');
    showTransientStatus(document, '已切换为译文');
    return;
  }
  if (state?.state === 'running' || starting) return;

  starting = true;
  let prepared: { text: PageText; id: string };
  try {
    const text = collectPageText(document, options);
    if (!text.units.length) throw new Error('页面没有可翻译的文本。');
    const meta = {
      domain: document.location?.hostname || undefined,
      url: document.location?.href || undefined,
      title: document.title || undefined,
    };
    const response = await browser.runtime.sendMessage({
      type: 'start-task',
      mode: 'one_click',
      units: text.units,
      force,
      meta,
    });
    if (!response?.ok || !response.id) throw new Error(response?.error ?? '无法启动翻译。');
    prepared = { text, id: response.id as string };
  } finally {
    starting = false;
  }

  if (document.location.href !== url) return;
  const { text, id } = prepared;
  const current: PageState = { text, state: 'running', incomplete: true, taskId: id, url };
  state = current;

  dismissTransientStatus();
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STATUS_STYLE;

  const bar = document.createElement('div');
  bar.className = 'status';
  const row = document.createElement('div');
  row.className = 'status-row';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = `翻译中… 0/${text.units.length}`;
  const actions = document.createElement('div');
  actions.className = 'actions';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  const retry = document.createElement('button');
  retry.textContent = '重试失败内容';
  retry.hidden = true;
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.hidden = true;
  actions.append(cancel, retry, close);
  row.append(label, actions);

  const progressTrack = document.createElement('div');
  progressTrack.className = 'progress-track';
  const progressFill = document.createElement('div');
  progressFill.className = 'progress-fill indeterminate';
  progressTrack.append(progressFill);

  bar.append(row, progressTrack);
  shadow.append(style, bar);
  document.documentElement.append(host);

  cancel.addEventListener('click', () => {
    cancel.disabled = true;
    label.textContent = '正在取消…';
    void sendTaskControl('cancel-task', current.taskId).catch(() => {
      label.textContent = '取消请求发送失败';
      cancel.disabled = false;
    });
  });
  const finalized = new Set<string>();
  const skipped = new Set<string>();
  let unsubscribeTask: (() => void) | undefined;
  let autoDismissTimer: ReturnType<typeof setTimeout> | undefined;
  let maxPercent = 0;
  let currentProgress: TranslationProgress = {
    status: 'pending',
    total: 0,
    completed: 0,
    results: {},
    streaming: {},
    failed: [],
  };

  const dismiss = () => {
    unsubscribeTask?.();
    unsubscribeTask = undefined;
    if (autoDismissTimer !== undefined) {
      clearTimeout(autoDismissTimer);
      autoDismissTimer = undefined;
    }
    host.remove();
  };
  close.addEventListener('click', dismiss);

  const applyEntries = (entries: Record<string, string>, final: boolean) => {
    for (const [id, value] of Object.entries(entries)) {
      const snapshot = text.nodes.get(id);
      if (!snapshot || finalized.has(id) || skipped.has(id)) continue;
      const displayed = snapshot.translated ?? snapshot.original;
      if (value !== displayed && !applyTranslation(snapshot, value, snapshot.translated !== undefined)) {
        skipped.add(id);
        continue;
      }
      if (final) finalized.add(id);
    }
  };

  const isCurrentPage = () => {
    if (state === current && document.location.href === current.url) return true;
    if (state === current) state = undefined;
    dismiss();
    return false;
  };

  const applyProgress = (progress: TranslationProgress) => {
    if (progress.status === 'running' || progress.status === 'pending') {
      const rawPercent =
        progress.percent ?? (progress.total ? Math.round((progress.completed / progress.total) * 100) : 0);
      maxPercent = Math.max(maxPercent, rawPercent);
      progressTrack.hidden = false;
      progressFill.classList.toggle('indeterminate', maxPercent === 0);
      progressFill.style.width = `${maxPercent}%`;
      label.textContent = progressText({ ...progress, percent: maxPercent });
    } else {
      unsubscribeTask?.();
      unsubscribeTask = undefined;
      current.incomplete = progress.status !== 'completed' || Boolean(text.unsupportedCodeBlocks || skipped.size);
      current.state = current.incomplete ? 'partial' : 'translated';
      if (progress.status === 'cancelled' && ![...text.nodes.values()].some((node) => node.translated !== undefined))
        state = undefined;
      label.textContent = progressText(progress, Boolean(text.unsupportedCodeBlocks || skipped.size));
      cancel.hidden = true;
      progressTrack.hidden = true;
      if (progress.status === 'partial_failed' || progress.status === 'failed') {
        retry.hidden = false;
        close.hidden = false;
      } else {
        autoDismissTimer = setTimeout(dismiss, TIMINGS.statusDismissMs);
      }
    }
  };

  const connectStream = () => {
    if (autoDismissTimer !== undefined) {
      clearTimeout(autoDismissTimer);
      autoDismissTimer = undefined;
    }
    unsubscribeTask?.();
    unsubscribeTask = subscribeTask(current.taskId, {
      onSnapshot(snapshot) {
        if (!isCurrentPage()) return;
        currentProgress = {
          ...snapshot,
          results: { ...currentProgress.results, ...snapshot.results },
          streaming: { ...currentProgress.streaming, ...snapshot.streaming },
        };
        if (snapshot.streaming) applyEntries(snapshot.streaming, false);
        if (snapshot.results) applyEntries(snapshot.results, true);
        applyProgress(currentProgress);
      },
      onDelta(delta: TaskDeltaEvent) {
        if (!isCurrentPage()) return;
        currentProgress = {
          ...currentProgress,
          status: delta.status,
          total: delta.total,
          completed: delta.completed,
          unitTotal: delta.unitTotal ?? currentProgress.unitTotal,
          unitCompleted: delta.unitCompleted ?? currentProgress.unitCompleted,
          percent: delta.percent ?? currentProgress.percent,
          ...(delta.error !== undefined ? { error: delta.error } : {}),
          ...(delta.failed ? { failed: [...new Set([...currentProgress.failed, ...delta.failed])] } : {}),
        };
        if (delta.streaming) applyEntries(delta.streaming, false);
        if (delta.results) applyEntries(delta.results, true);
        applyProgress(currentProgress);
      },
      onMissing() {
        if (!isCurrentPage()) return;
        unsubscribeTask?.();
        unsubscribeTask = undefined;
        label.textContent = '任务已中断，请重新翻译';
        state = undefined;
        cancel.hidden = true;
        progressTrack.hidden = true;
        close.hidden = false;
      },
      onReconnecting() {
        if (!isCurrentPage()) return;
        label.textContent = '连接中断，正在重试…';
      },
      onError() {
        if (!isCurrentPage()) return;
        unsubscribeTask?.();
        unsubscribeTask = undefined;
        label.textContent = '无法获取翻译状态';
        state = undefined;
        cancel.hidden = true;
        progressTrack.hidden = true;
        close.hidden = false;
      },
    });
  };

  retry.addEventListener(
    'click',
    () =>
      void (async () => {
        retry.disabled = true;
        label.textContent = '正在重试失败内容…';
        try {
          const response = await browser.runtime.sendMessage({ type: 'retry-task', id: current.taskId });
          if (!response?.ok) throw new Error(response?.error ?? '无法重试。');
          if (current.state === 'original') {
            for (const snapshot of text.nodes.values())
              if (snapshot.translated !== undefined) applyTranslation(snapshot, snapshot.translated);
          }
          current.state = 'running';
          maxPercent = 0;
          currentProgress = {
            ...currentProgress,
            status: 'running',
            failed: [],
            error: undefined,
          };
          retry.hidden = true;
          close.hidden = true;
          cancel.hidden = false;
          progressTrack.hidden = false;
          connectStream();
        } catch (error) {
          label.textContent = error instanceof Error ? error.message : '无法重试。';
        } finally {
          retry.disabled = false;
        }
      })(),
  );

  connectStream();
}
