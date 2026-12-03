import { progressText } from '@/src/core/translation-status';
import { TIMINGS } from '@/src/shared/constants';
import type { StateSnapshotEvent, TranslationProgress } from '@/src/shared/types';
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
  ':host{all:initial}.status{position:fixed;bottom:16px;right:16px;z-index:2147483647;padding:10px 14px;border-radius:10px;background:#fff;color:#18181b;border:1px solid #e4e4e7;font:13px system-ui,-apple-system,sans-serif;display:flex;gap:10px;align-items:center;box-shadow:0 8px 24px rgba(0,0,0,.1)}button{cursor:pointer;font:inherit;border-radius:6px;border:1px solid #e4e4e7;background:#f4f4f5;color:inherit;padding:4px 10px}button:hover{background:#e4e4e7}@media(prefers-color-scheme:dark){.status{background:#18181b;color:#f4f4f5;border-color:#27272a}button{border-color:#3f3f46;background:#27272a}button:hover{background:#3f3f46}}';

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
  const label = document.createElement('span');
  label.textContent = '翻译中…';
  const cancel = document.createElement('button');
  cancel.textContent = '取消';
  const retry = document.createElement('button');
  retry.textContent = '重试失败内容';
  retry.hidden = true;
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.hidden = true;
  bar.append(label, cancel, retry, close);
  shadow.append(style, bar);
  document.documentElement.append(host);

  cancel.addEventListener('click', () => {
    cancel.disabled = true;
    label.textContent = '正在取消…';
    void browser.runtime.sendMessage({ type: 'cancel-task', id: current.taskId }).catch(() => {
      label.textContent = '取消请求发送失败';
      cancel.disabled = false;
    });
  });
  const applied = new Set<string>();
  const skipped = new Set<string>();
  let statusErrors = 0;
  const dismiss = () => host.remove();
  close.addEventListener('click', dismiss);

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
          retry.hidden = true;
          close.hidden = true;
          cancel.hidden = false;
          void poll();
        } catch (error) {
          label.textContent = error instanceof Error ? error.message : '无法重试。';
        } finally {
          retry.disabled = false;
        }
      })(),
  );

  const poll = async () => {
    try {
      const event = (await browser.runtime.sendMessage({
        type: 'task-status',
        id: current.taskId,
      })) as StateSnapshotEvent | null;
      if (document.location.href !== current.url) {
        if (state === current) state = undefined;
        dismiss();
        return;
      }
      const progress = event?.type === 'STATE_SNAPSHOT' ? (event.snapshot as TranslationProgress) : null;
      if (!progress) {
        label.textContent = '任务已中断，请重新翻译';
        state = undefined;
        cancel.hidden = true;
        close.hidden = false;
        return;
      }
      statusErrors = 0;
      for (const [id, value] of Object.entries(progress.results)) {
        const snapshot = text.nodes.get(id);
        if (snapshot && !applied.has(id) && !skipped.has(id)) {
          if (applyTranslation(snapshot, value)) applied.add(id);
          else skipped.add(id);
        }
      }
      if (progress.status === 'running' || progress.status === 'pending') {
        label.textContent = progressText(progress);
        setTimeout(() => void poll(), TIMINGS.pollIntervalMs);
      } else {
        current.incomplete = progress.status !== 'completed' || Boolean(text.unsupportedCodeBlocks || skipped.size);
        current.state = current.incomplete ? 'partial' : 'translated';
        if (progress.status === 'cancelled' && applied.size === 0) state = undefined;
        label.textContent = progressText(progress, Boolean(text.unsupportedCodeBlocks || skipped.size));
        cancel.hidden = true;
        if (progress.status === 'partial_failed' || progress.status === 'failed') {
          retry.hidden = false;
          close.hidden = false;
        } else setTimeout(dismiss, TIMINGS.statusDismissMs);
      }
    } catch {
      if (document.location.href !== current.url) {
        if (state === current) state = undefined;
        dismiss();
        return;
      }
      if (++statusErrors <= TIMINGS.maxPollErrors) {
        label.textContent = '连接中断，正在重试…';
        setTimeout(() => void poll(), TIMINGS.pollErrorRetryIntervalMs);
      } else {
        label.textContent = '无法获取翻译状态';
        state = undefined;
        cancel.hidden = true;
        close.hidden = false;
      }
    }
  };
  void poll();
}
