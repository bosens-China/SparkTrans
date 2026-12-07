import githubMarkdownDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import githubMarkdownLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.min.css?raw';
import hljsLightCss from 'highlight.js/styles/github.min.css?raw';
import { progressText } from '@/src/core/translation-status';
import type { ReaderSettings } from '@/src/services/config';
import { READER_OPTIONS, TIMINGS } from '@/src/shared/constants';
import { sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { markdownUnits } from './markdown';
import { createReaderLightbox, readerLightboxCss } from './reader-lightbox';
import { renderReaderArticle } from './reader-markdown';
import readerContentCss from './reader-content.css?raw';
import {
  createReaderShell,
  defaultReaderSettings,
  FONT_NAMES,
  type ReaderView,
  THEME_NAMES,
  WIDTH_NAMES,
} from './reader-ui';
import readerShellCss from './reader.css?raw';

let activeDismiss: (() => void) | undefined;

function mergeStreaming(
  existing: Record<string, string> | undefined,
  incoming: Record<string, string> | undefined,
): Record<string, string> {
  const merged = { ...existing };
  if (!incoming) return merged;
  for (const [id, text] of Object.entries(incoming)) {
    if (!(id in merged) || text.length >= (merged[id]?.length ?? 0)) merged[id] = text;
  }
  return merged;
}

export async function openReader(
  document: Document,
  title: string,
  markdown: string,
  readerSettings: ReaderSettings = defaultReaderSettings,
): Promise<void> {
  const units = markdownUnits(markdown);
  if (!units.length) throw new Error('页面没有可翻译的正文。');
  const meta = {
    domain: document.location?.hostname || undefined,
    url: document.location?.href || undefined,
    title: title || document.title || undefined,
  };
  const response = await browser.runtime.sendMessage({ type: 'start-task', mode: 'immersive', units, meta });
  if (!response?.ok || !response.id) throw new Error(response?.error ?? '无法启动翻译。');
  activeDismiss?.();
  let taskId = response.id as string;

  const host = document.createElement('div');
  host.dataset.sparktransUi = 'reader';
  const shadow = host.attachShadow({ mode: 'closed' });
  const themeStyle = document.createElement('style');
  const shellStyle = document.createElement('style');
  shellStyle.textContent = `${readerShellCss}\n${readerContentCss}\n${readerLightboxCss}`;

  let currentView: ReaderView = 'translation';
  let currentTheme: ReaderSettings['theme'] = readerSettings.theme ?? 'auto';
  const mediaQuery = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  let appliedResolvedTheme: 'light' | 'dark' | undefined;

  let toastTimer: ReturnType<typeof setTimeout> | undefined;
  const showToast = (text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    if (toastTimer) clearTimeout(toastTimer);
    ui.toast.textContent = text;
    ui.toast.dataset.tone = tone;
    ui.toast.hidden = false;
    toastTimer = setTimeout(() => {
      toastTimer = undefined;
      if (!closed) ui.toast.hidden = true;
    }, TIMINGS.toastDurationMs);
  };

  const ui = createReaderShell({
    document,
    title,
    hostname: document.location?.hostname ?? '',
    readerSettings,
    onThemeSelect: (mode) => {
      applyTheme(mode);
      showToast(`已切换为${THEME_NAMES[mode] ?? mode}主题（仅本次生效）`, 'info');
    },
    onFontSizeSelect: (val) => {
      ui.article.style.fontSize = `${val}px`;
      showToast(`已切换正文字号：${FONT_NAMES[val] ?? val}（仅本次生效）`, 'info');
    },
    onWidthSelect: (val) => {
      ui.article.style.maxWidth = `${val}px`;
      showToast(`已切换版心宽度：${WIDTH_NAMES[val] ?? val}（仅本次生效）`, 'info');
    },
  });
  const lightbox = createReaderLightbox(document, ui.overlay, ui.article);

  const applyTheme = (mode: ReaderSettings['theme']) => {
    currentTheme = mode;
    const resolved: 'light' | 'dark' = mode === 'auto' ? (mediaQuery?.matches ? 'dark' : 'light') : mode;
    ui.overlay.dataset.theme = resolved;
    if (resolved !== appliedResolvedTheme) {
      appliedResolvedTheme = resolved;
      themeStyle.textContent =
        resolved === 'dark' ? `${githubMarkdownDarkCss}\n${hljsDarkCss}` : `${githubMarkdownLightCss}\n${hljsLightCss}`;
    }
  };
  applyTheme(currentTheme);

  shadow.append(themeStyle, shellStyle, ui.overlay);
  document.documentElement.append(host);

  const isTabletWidth = () => (document.defaultView?.innerWidth ?? 1280) <= READER_OPTIONS.narrowScreenBreakpoint;
  let isTablet = isTabletWidth();
  let tocOpen = !isTablet && readerSettings.defaultTocOpen;
  let hasHeadings = false;

  const syncLayout = () => {
    ui.overlay.dataset.layout = isTablet ? 'tablet' : 'desktop';
    const visible = tocOpen && hasHeadings;
    ui.aside.hidden = !visible;
    ui.tocBackdrop.hidden = !(isTablet && visible);
    ui.tocToggle.setAttribute('aria-pressed', String(tocOpen));
    ui.tocToggle.dataset.tooltip = tocOpen ? '收起目录' : '展开目录';
  };
  const closeToc = () => {
    tocOpen = false;
    syncLayout();
  };
  const setPopoverOpen = (open: boolean) => {
    ui.popover.hidden = !open;
    ui.appearanceBtn.setAttribute('aria-expanded', String(open));
  };
  syncLayout();

  const onResize = () => {
    const nextTablet = isTabletWidth();
    if (nextTablet === isTablet) return;
    isTablet = nextTablet;
    if (isTablet) tocOpen = false;
    syncLayout();
  };
  document.defaultView?.addEventListener?.('resize', onResize);

  ui.appearanceBtn.addEventListener('click', (event) => {
    event.stopPropagation();
    setPopoverOpen(ui.popover.hidden);
  });
  ui.overlay.addEventListener('click', (event) => {
    const target = event.target as Node | null;
    if (!ui.popover.hidden && target && !ui.popover.contains(target) && !ui.appearanceBtn.contains(target)) {
      setPopoverOpen(false);
    }
  });
  ui.tocToggle.addEventListener('click', () => {
    tocOpen = !tocOpen;
    syncLayout();
  });
  ui.tocClose.addEventListener('click', closeToc);
  ui.tocBackdrop.addEventListener('click', closeToc);

  const onSystemThemeChange = () => {
    if (currentTheme === 'auto') applyTheme('auto');
  };
  mediaQuery?.addEventListener?.('change', onSystemThemeChange);

  const previousOverflow = document.documentElement.style.overflow;
  const scrollX = document.defaultView?.scrollX ?? 0;
  const scrollY = document.defaultView?.scrollY ?? 0;
  document.documentElement.style.overflow = 'hidden';

  let unsubscribeTask: (() => void) | undefined;
  const codeCopyTimers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  let translated = '';
  let taskRunning = true;
  let closed = false;
  let lastRendered = '';
  let currentProgress: TranslationProgress = {
    status: 'pending',
    total: 0,
    completed: 0,
    results: {},
    streaming: {},
    failed: [],
  };

  const setTaskStatus = (text: string, tone = '') => {
    ui.status.textContent = text;
    ui.status.hidden = !text;
    if (tone) ui.status.dataset.tone = tone;
    else delete ui.status.dataset.tone;
  };
  const clearCodeCopyTimers = () => {
    for (const timer of codeCopyTimers.values()) clearTimeout(timer);
    codeCopyTimers.clear();
  };

  const dismiss = () => {
    if (closed) return;
    closed = true;
    lightbox.close();
    unsubscribeTask?.();
    unsubscribeTask = undefined;
    if (toastTimer) clearTimeout(toastTimer);
    clearCodeCopyTimers();
    document.removeEventListener('keydown', onKey);
    document.defaultView?.removeEventListener?.('resize', onResize);
    mediaQuery?.removeEventListener?.('change', onSystemThemeChange);
    host.remove();
    document.documentElement.style.overflow = previousOverflow;
    if (
      document.defaultView &&
      (document.defaultView.scrollX !== scrollX || document.defaultView.scrollY !== scrollY)
    ) {
      document.defaultView.scrollTo(scrollX, scrollY);
    }
    if (activeDismiss === dismiss) activeDismiss = undefined;
  };
  activeDismiss = dismiss;

  const onKey = (event: KeyboardEvent) => {
    if (lightbox.handleKey(event)) return;
    if (event.key !== 'Escape') return;
    if (!ui.popover.hidden) setPopoverOpen(false);
    else if (isTablet && tocOpen) closeToc();
    else dismiss();
  };
  ui.close.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);
  ui.cancel.addEventListener('click', () => {
    ui.cancel.disabled = true;
    setTaskStatus('正在取消…');
    void sendTaskControl('cancel-task', taskId).catch(() => {
      showToast('取消请求发送失败', 'error');
      ui.cancel.disabled = false;
    });
  });

  const render = async () => {
    const content = currentView === 'original' ? markdown : translated;
    const isWaitingForStream = currentView === 'translation' && !content.trim() && taskRunning;
    const key = `${currentView}\0${isWaitingForStream ? '__waiting__' : content}`;
    if (key === lastRendered) return;
    lastRendered = key;
    clearCodeCopyTimers();
    const count = await renderReaderArticle({
      document,
      article: ui.article,
      tocItems: ui.tocItems,
      content,
      isWaitingForStream,
      codeCopyTimers,
      isStale: () => lastRendered !== key || closed,
      onHeadingClick: () => {
        if (isTablet) closeToc();
      },
      onNotify: (text, tone) => showToast(text, tone),
    });
    if (lastRendered === key && !closed) {
      hasHeadings = count > 0;
      syncLayout();
    }
  };

  ui.overlay.addEventListener('scroll', () => {
    const headings = [...ui.article.querySelectorAll('h1,h2,h3')];
    let active = 0;
    const threshold = ui.header.getBoundingClientRect().bottom + 30;
    headings.forEach((heading, index) => {
      if (heading.getBoundingClientRect().top <= threshold) active = index;
    });
    [...ui.tocItems.children].forEach((item, index) => item.classList.toggle('active', index === active));
  });

  for (const button of ui.viewButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.view as ReaderView;
      if (next === currentView) return;
      currentView = next;
      for (const item of ui.viewButtons) {
        const selected = item.dataset.view === currentView;
        item.setAttribute('aria-pressed', String(selected));
        item.classList.toggle('active', selected);
      }
      void render();
    });
  }

  const applyProgress = (progress: TranslationProgress) => {
    if (closed) return;
    const running = progress.status === 'running' || progress.status === 'pending';
    taskRunning = running;
    translated = running
      ? units.map((unit) => progress.results[unit.id] ?? progress.streaming?.[unit.id] ?? '').join('')
      : units.map((unit) => progress.results[unit.id] ?? unit.text).join('');
    const percent = progress.percent ?? Math.round((progress.completed / Math.max(progress.total, 1)) * 100);
    ui.progressTrack.setAttribute('aria-valuenow', String(percent));
    ui.progressFill.style.width = `${percent}%`;
    ui.progressTrack.hidden = !running;
    ui.cancel.hidden = !running;
    const plainDone = progress.status === 'completed' && !progress.fromCache && !progress.error;
    setTaskStatus(plainDone ? '' : progressText(progress), progress.fromCache ? 'subtle' : '');
    if (!running) {
      unsubscribeTask?.();
      unsubscribeTask = undefined;
      ui.cancel.disabled = true;
      ui.force.disabled = false;
      ui.retry.hidden = progress.status !== 'partial_failed' && progress.status !== 'failed';
    }
    void render();
  };

  const stopOnUnavailable = (message: string) => {
    unsubscribeTask?.();
    unsubscribeTask = undefined;
    setTaskStatus(message);
    ui.cancel.hidden = true;
    ui.cancel.disabled = true;
    ui.progressTrack.hidden = true;
    ui.force.disabled = false;
  };

  const connectStream = () => {
    unsubscribeTask?.();
    unsubscribeTask = subscribeTask(taskId, {
      onSnapshot(snapshot) {
        currentProgress =
          snapshot.status === 'running' || snapshot.status === 'pending'
            ? {
                ...snapshot,
                results: { ...currentProgress.results, ...snapshot.results },
                streaming: mergeStreaming(currentProgress.streaming, snapshot.streaming),
              }
            : snapshot;
        applyProgress(currentProgress);
      },
      onDelta(delta: TaskDeltaEvent) {
        currentProgress = {
          ...currentProgress,
          status: delta.status,
          total: delta.total,
          completed: delta.completed,
          unitTotal: delta.unitTotal ?? currentProgress.unitTotal,
          unitCompleted: delta.unitCompleted ?? currentProgress.unitCompleted,
          percent: delta.percent ?? currentProgress.percent,
          results: delta.results ? { ...currentProgress.results, ...delta.results } : currentProgress.results,
          streaming: mergeStreaming(currentProgress.streaming, delta.streaming),
          ...(delta.error !== undefined ? { error: delta.error } : {}),
          ...(delta.failed ? { failed: [...new Set([...currentProgress.failed, ...delta.failed])] } : {}),
        };
        applyProgress(currentProgress);
      },
      onMissing: () => stopOnUnavailable('任务已中断，请重新翻译。'),
      onReconnecting: () => setTaskStatus('连接中断，正在重试…'),
      onError: () => stopOnUnavailable('任务状态不可用。'),
    });
  };

  const beginTaskStream = () => {
    ui.cancel.hidden = false;
    ui.cancel.disabled = false;
    ui.progressTrack.hidden = false;
    ui.retry.hidden = true;
    connectStream();
  };

  ui.force.addEventListener('click', () => {
    void (async () => {
      ui.force.disabled = true;
      setTaskStatus('正在重新翻译…');
      try {
        const next = await browser.runtime.sendMessage({
          type: 'start-task',
          mode: 'immersive',
          units,
          force: true,
          meta,
        });
        if (!next?.ok || !next.id) throw new Error(next?.error ?? '无法重新翻译。');
        if (closed) return;
        taskId = next.id as string;
        currentProgress = { status: 'pending', total: 0, completed: 0, results: {}, streaming: {}, failed: [] };
        beginTaskStream();
      } catch (error) {
        setTaskStatus(error instanceof Error ? error.message : '无法重新翻译。');
        ui.force.disabled = false;
      }
    })();
  });
  ui.retry.addEventListener('click', () => {
    void (async () => {
      ui.retry.disabled = true;
      setTaskStatus('正在重试失败内容…');
      try {
        const result = await browser.runtime.sendMessage({ type: 'retry-task', id: taskId });
        if (!result?.ok) throw new Error(result?.error ?? '无法重试。');
        currentProgress = { ...currentProgress, status: 'running', streaming: {}, failed: [], error: undefined };
        ui.force.disabled = true;
        beginTaskStream();
      } catch (error) {
        setTaskStatus(error instanceof Error ? error.message : '无法重试。');
      } finally {
        ui.retry.disabled = false;
      }
    })();
  });

  connectStream();
}
