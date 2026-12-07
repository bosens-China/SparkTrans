import { TIMINGS } from '@/src/shared/constants';

export const STATUS_STYLE =
  ':host{all:initial}.status{position:fixed;bottom:16px;right:16px;z-index:2147483647;padding:10px 14px;border-radius:12px;background:#fff;color:#18181b;border:1px solid #e4e4e7;font:13px system-ui,-apple-system,sans-serif;display:flex;flex-direction:column;gap:7px;min-width:190px;box-shadow:0 8px 24px rgba(0,0,0,.1)}.status-row{display:flex;gap:10px;align-items:center;justify-content:space-between}.label{font-variant-numeric:tabular-nums}.actions{display:flex;gap:6px;align-items:center}.progress-track{width:100%;height:3px;border-radius:999px;background:#e4e4e7;overflow:hidden}.progress-fill{height:100%;width:0;border-radius:999px;background:#18181b;transition:width .25s ease}.progress-fill.indeterminate{width:35%!important;animation:spark-indeterminate 1.2s ease-in-out infinite}@keyframes spark-indeterminate{0%{transform:translateX(-100%)}100%{transform:translateX(300%)}}button{cursor:pointer;font:inherit;border-radius:6px;border:1px solid #e4e4e7;background:#f4f4f5;color:inherit;padding:4px 10px}button:hover{background:#e4e4e7}@media(prefers-color-scheme:dark){.status{background:#18181b;color:#f4f4f5;border-color:#27272a}.progress-track{background:#27272a}.progress-fill{background:#f4f4f5}button{border-color:#3f3f46;background:#27272a}button:hover{background:#3f3f46}}';

export interface StatusBarHandle {
  host: HTMLElement;
  setLabel: (text: string) => void;
  setProgress: (percent: number | null) => void;
  setPrimaryAction: (text: string, onClick: () => void, disabled?: boolean) => void;
  hidePrimaryAction: () => void;
  showRetry: (onClick: () => void) => void;
  hideRetry: () => void;
  showClose: () => void;
  hideClose: () => void;
  scheduleDismiss: (ms?: number) => void;
  cancelDismiss: () => void;
  dismiss: () => void;
}

let activeTransientHost: HTMLElement | undefined;
let activeTransientTimer: ReturnType<typeof setTimeout> | undefined;
let activeTransientUnregister: (() => void) | undefined;

export function dismissTransientStatus(): void {
  if (activeTransientTimer !== undefined) {
    clearTimeout(activeTransientTimer);
    activeTransientTimer = undefined;
  }
  activeTransientHost?.remove();
  activeTransientUnregister?.();
  activeTransientHost = undefined;
  activeTransientUnregister = undefined;
}

export function showTransientStatus(
  document: Document,
  text: string,
  hooks?: { ignoreHost?: (node: Node) => void; unignoreHost?: (node: Node) => void },
): void {
  dismissTransientStatus();
  const host = document.createElement('div');
  host.dataset.sparktransUi = 'status-bar';
  hooks?.ignoreHost?.(host);
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STATUS_STYLE;
  const bar = document.createElement('div');
  bar.className = 'status';
  bar.textContent = text;
  shadow.append(style, bar);
  document.documentElement.append(host);
  activeTransientHost = host;
  activeTransientUnregister = () => hooks?.unignoreHost?.(host);
  activeTransientTimer = setTimeout(dismissTransientStatus, TIMINGS.toastDurationMs);
}

export function createStatusBar(
  document: Document,
  initialLabel: string,
  hooks?: { ignoreHost?: (node: Node) => void; unignoreHost?: (node: Node) => void; onDismiss?: () => void },
): StatusBarHandle {
  dismissTransientStatus();
  const host = document.createElement('div');
  host.dataset.sparktransUi = 'status-bar';
  hooks?.ignoreHost?.(host);
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = STATUS_STYLE;

  const bar = document.createElement('div');
  bar.className = 'status';
  const row = document.createElement('div');
  row.className = 'status-row';
  const label = document.createElement('span');
  label.className = 'label';
  label.textContent = initialLabel;
  const actions = document.createElement('div');
  actions.className = 'actions';
  const primary = document.createElement('button');
  primary.hidden = true;
  const retry = document.createElement('button');
  retry.textContent = '重试失败内容';
  retry.hidden = true;
  const close = document.createElement('button');
  close.textContent = '关闭';
  close.hidden = true;
  actions.append(primary, retry, close);
  row.append(label, actions);

  const progressTrack = document.createElement('div');
  progressTrack.className = 'progress-track';
  const progressFill = document.createElement('div');
  progressFill.className = 'progress-fill indeterminate';
  progressTrack.append(progressFill);

  bar.append(row, progressTrack);
  shadow.append(style, bar);
  document.documentElement.append(host);

  let primaryHandler: (() => void) | undefined;
  let retryHandler: (() => void) | undefined;
  let dismissTimer: ReturnType<typeof setTimeout> | undefined;
  let dismissed = false;

  primary.addEventListener('click', () => primaryHandler?.());
  retry.addEventListener('click', () => retryHandler?.());

  const cancelDismiss = () => {
    if (dismissTimer !== undefined) {
      clearTimeout(dismissTimer);
      dismissTimer = undefined;
    }
  };

  const dismiss = () => {
    if (dismissed) return;
    dismissed = true;
    cancelDismiss();
    host.remove();
    hooks?.unignoreHost?.(host);
    hooks?.onDismiss?.();
  };

  close.addEventListener('click', dismiss);

  return {
    host,
    setLabel: (text: string) => {
      label.textContent = text;
    },
    setProgress: (percent: number | null) => {
      if (percent === null) {
        progressTrack.hidden = true;
        return;
      }
      progressTrack.hidden = false;
      progressFill.classList.toggle('indeterminate', percent === 0);
      progressFill.style.width = `${percent}%`;
    },
    setPrimaryAction: (text: string, onClick: () => void, disabled = false) => {
      primary.textContent = text;
      primary.disabled = disabled;
      primary.hidden = false;
      primaryHandler = onClick;
    },
    hidePrimaryAction: () => {
      primary.hidden = true;
      primaryHandler = undefined;
    },
    showRetry: (onClick: () => void) => {
      retry.disabled = false;
      retry.hidden = false;
      retryHandler = onClick;
    },
    hideRetry: () => {
      retry.hidden = true;
      retryHandler = undefined;
    },
    showClose: () => {
      close.hidden = false;
    },
    hideClose: () => {
      close.hidden = true;
    },
    scheduleDismiss: (ms = TIMINGS.statusDismissMs) => {
      cancelDismiss();
      dismissTimer = setTimeout(dismiss, ms);
    },
    cancelDismiss,
    dismiss,
  };
}
