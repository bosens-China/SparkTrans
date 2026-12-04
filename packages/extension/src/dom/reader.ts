import DOMPurify from 'dompurify';
import githubMarkdownDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import githubMarkdownLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import hljs from 'highlight.js/lib/common';
import hljsLightCss from 'highlight.js/styles/github.min.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.min.css?raw';
import { marked } from 'marked';
import { progressText } from '@/src/core/translation-status';
import type { ReaderSettings } from '@/src/services/config';
import { READER_OPTIONS, TIMINGS } from '@/src/shared/constants';
import { sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { markdownUnits } from './markdown';
import readerShellCss from './reader.css?raw';

let activeDismiss: (() => void) | undefined;

type ReaderView = (typeof READER_OPTIONS.views)[number][0];

const defaultReaderSettings: ReaderSettings = {
  fontSize: '16',
  width: '860',
  defaultTocOpen: true,
  theme: 'auto',
};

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
  const shadow = host.attachShadow({ mode: 'closed' });
  const themeStyle = document.createElement('style');
  const shellStyle = document.createElement('style');
  shellStyle.textContent = readerShellCss;

  const overlay = document.createElement('div');
  overlay.className = 'overlay';
  const header = document.createElement('header');
  const metaGroup = document.createElement('div');
  metaGroup.className = 'header-meta';
  const actionsGroup = document.createElement('div');
  actionsGroup.className = 'header-actions';

  const label = document.createElement('strong');
  label.textContent = `${title} · ${document.location?.hostname ?? ''}`;
  const status = document.createElement('span');
  status.className = 'status-pill';
  status.textContent = '翻译中…';
  const progressBar = document.createElement('progress');
  progressBar.max = 100;
  progressBar.value = 0;
  progressBar.setAttribute('aria-label', '翻译进度');
  const cancel = document.createElement('button');
  cancel.textContent = '取消翻译';
  const close = document.createElement('button');
  close.textContent = '关闭';

  let currentView: ReaderView = 'translation';
  const viewSwitch = document.createElement('div');
  viewSwitch.className = 'view-switch';
  viewSwitch.setAttribute('role', 'group');
  viewSwitch.setAttribute('aria-label', '阅读视图');
  const viewButtons: HTMLButtonElement[] = [];
  for (const [value, itemLabel] of READER_OPTIONS.views) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.view = value;
    button.textContent = itemLabel;
    button.setAttribute('aria-pressed', String(value === currentView));
    button.classList.toggle('active', value === currentView);
    viewButtons.push(button);
    viewSwitch.append(button);
  }

  const force = document.createElement('button');
  force.textContent = '重新翻译';
  force.disabled = true;
  const retry = document.createElement('button');
  retry.textContent = '重试失败内容';
  retry.hidden = true;

  const fontSize = document.createElement('select');
  fontSize.setAttribute('aria-label', '字号');
  for (const [value, name] of READER_OPTIONS.fontSizes) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    fontSize.append(option);
  }
  fontSize.value = readerSettings.fontSize;

  const width = document.createElement('select');
  width.setAttribute('aria-label', '阅读宽度');
  for (const [value, name] of READER_OPTIONS.widths) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    width.append(option);
  }
  width.value = readerSettings.width;

  const theme = document.createElement('select');
  theme.setAttribute('aria-label', '阅读主题');
  for (const [value, name] of READER_OPTIONS.themes) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = name;
    theme.append(option);
  }
  theme.value = readerSettings.theme ?? 'auto';

  const mediaQuery = document.defaultView?.matchMedia?.('(prefers-color-scheme: dark)');
  let appliedResolvedTheme: 'light' | 'dark' | undefined;
  const applyTheme = (mode: ReaderSettings['theme']) => {
    const resolved: 'light' | 'dark' = mode === 'auto' ? (mediaQuery?.matches ? 'dark' : 'light') : mode;
    overlay.dataset.theme = resolved;
    if (resolved !== appliedResolvedTheme) {
      appliedResolvedTheme = resolved;
      themeStyle.textContent =
        resolved === 'dark' ? `${githubMarkdownDarkCss}\n${hljsDarkCss}` : `${githubMarkdownLightCss}\n${hljsLightCss}`;
    }
  };
  applyTheme(theme.value as ReaderSettings['theme']);

  const article = document.createElement('article');
  article.className = 'markdown-body';
  article.style.fontSize = `${readerSettings.fontSize}px`;
  article.style.maxWidth = `${readerSettings.width}px`;

  const layout = document.createElement('div');
  layout.className = 'layout';
  const aside = document.createElement('aside');
  const toc = document.createElement('details');
  toc.open =
    readerSettings.defaultTocOpen && (document.defaultView?.innerWidth ?? 1000) > READER_OPTIONS.narrowScreenBreakpoint;
  const summary = document.createElement('summary');
  summary.textContent = '目录';
  const tocItems = document.createElement('nav');
  toc.append(summary, tocItems);
  aside.append(toc);
  layout.append(aside, article);

  metaGroup.append(label, status, progressBar, cancel);
  actionsGroup.append(viewSwitch, theme, fontSize, width, force, retry, close);
  header.append(metaGroup, actionsGroup);
  overlay.append(header, layout);
  shadow.append(themeStyle, shellStyle, overlay);
  document.documentElement.append(host);

  fontSize.addEventListener('change', () => {
    article.style.fontSize = `${fontSize.value}px`;
  });
  width.addEventListener('change', () => {
    article.style.maxWidth = `${width.value}px`;
  });
  theme.addEventListener('change', () => {
    applyTheme(theme.value as ReaderSettings['theme']);
  });
  const onSystemThemeChange = () => {
    if (theme.value === 'auto') applyTheme('auto');
  };
  mediaQuery?.addEventListener?.('change', onSystemThemeChange);

  const previousOverflow = document.documentElement.style.overflow;
  const scrollX = document.defaultView?.scrollX ?? 0;
  const scrollY = document.defaultView?.scrollY ?? 0;
  document.documentElement.style.overflow = 'hidden';

  let unsubscribeTask: (() => void) | undefined;
  let statusFlashTimer: ReturnType<typeof setTimeout> | undefined;
  const codeCopyTimers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  let lastTaskStatus = '翻译中…';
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

  const setTaskStatus = (text: string) => {
    if (statusFlashTimer) {
      clearTimeout(statusFlashTimer);
      statusFlashTimer = undefined;
    }
    lastTaskStatus = text;
    status.textContent = text;
  };

  const flashStatus = (text: string) => {
    if (statusFlashTimer) clearTimeout(statusFlashTimer);
    status.textContent = text;
    statusFlashTimer = setTimeout(() => {
      statusFlashTimer = undefined;
      if (!closed) status.textContent = lastTaskStatus;
    }, TIMINGS.toastDurationMs);
  };

  const clearCodeCopyTimers = () => {
    for (const copyTimer of codeCopyTimers.values()) clearTimeout(copyTimer);
    codeCopyTimers.clear();
  };

  const dismiss = () => {
    if (closed) return;
    closed = true;
    unsubscribeTask?.();
    unsubscribeTask = undefined;
    if (statusFlashTimer) clearTimeout(statusFlashTimer);
    clearCodeCopyTimers();
    document.removeEventListener('keydown', onKey);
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
    if (event.key === 'Escape') dismiss();
  };
  close.addEventListener('click', dismiss);
  document.addEventListener('keydown', onKey);
  cancel.addEventListener('click', () => {
    cancel.disabled = true;
    setTaskStatus('正在取消…');
    void sendTaskControl('cancel-task', taskId).catch(() => {
      flashStatus('取消请求发送失败');
      cancel.disabled = false;
    });
  });

  const render = async () => {
    const content = currentView === 'original' ? markdown : translated;
    const isWaitingForStream = currentView === 'translation' && !content.trim() && taskRunning;
    const key = `${currentView}\0${isWaitingForStream ? '__waiting__' : content}`;
    if (key === lastRendered) return;
    lastRendered = key;
    clearCodeCopyTimers();

    if (isWaitingForStream) {
      const hint = document.createElement('p');
      hint.className = 'loading-hint';
      hint.textContent = '正在等待模型流式输出译文…';
      article.replaceChildren(hint);
      tocItems.replaceChildren();
      return;
    }

    const html = await marked.parse(content);
    if (lastRendered !== key || closed) return;
    article.innerHTML = DOMPurify.sanitize(html);
    for (const link of article.querySelectorAll('a')) {
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
    }
    for (const code of article.querySelectorAll('pre code')) {
      const plainCode = code.textContent ?? '';
      code.textContent = plainCode;
      hljs.highlightElement(code as HTMLElement);
      const copyCode = document.createElement('button');
      copyCode.className = 'code-copy';
      copyCode.textContent = '复制代码';
      copyCode.addEventListener('click', () => {
        const prevTimer = codeCopyTimers.get(copyCode);
        if (prevTimer) clearTimeout(prevTimer);
        void navigator.clipboard
          .writeText(code.textContent ?? '')
          .then(() => {
            copyCode.textContent = '已复制';
          })
          .catch(() => {
            copyCode.textContent = '复制失败';
          })
          .finally(() => {
            if (closed) return;
            const resetTimer = setTimeout(() => {
              codeCopyTimers.delete(copyCode);
              if (!closed && copyCode.isConnected) copyCode.textContent = '复制代码';
            }, TIMINGS.toastDurationMs);
            codeCopyTimers.set(copyCode, resetTimer);
          });
      });
      code.parentElement?.append(copyCode);
    }

    tocItems.replaceChildren();
    for (const heading of article.querySelectorAll('h1,h2,h3')) {
      const item = document.createElement('button');
      item.textContent = heading.textContent;
      item.style.paddingLeft = `${(Number(heading.tagName[1]) - 1) * 12}px`;
      item.addEventListener('click', () => heading.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      if (!tocItems.children.length) item.classList.add('active');
      tocItems.append(item);
    }
  };

  overlay.addEventListener('scroll', () => {
    const headings = [...article.querySelectorAll('h1,h2,h3')];
    let active = 0;
    headings.forEach((heading, index) => {
      if (heading.getBoundingClientRect().top <= header.getBoundingClientRect().bottom + 30) active = index;
    });
    [...tocItems.children].forEach((item, index) => item.classList.toggle('active', index === active));
  });

  for (const button of viewButtons) {
    button.addEventListener('click', () => {
      const next = button.dataset.view as ReaderView;
      if (next === currentView) return;
      currentView = next;
      for (const item of viewButtons) {
        const selected = item.dataset.view === currentView;
        item.setAttribute('aria-pressed', String(selected));
        item.classList.toggle('active', selected);
      }
      void render();
    });
  }

  const mergeStreaming = (
    existing: Record<string, string> | undefined,
    incoming: Record<string, string> | undefined,
  ): Record<string, string> => {
    const merged = { ...existing };
    if (!incoming) return merged;
    for (const [id, text] of Object.entries(incoming)) {
      if (!(id in merged) || text.length >= (merged[id]?.length ?? 0)) {
        merged[id] = text;
      }
    }
    return merged;
  };

  const applyProgress = (progress: TranslationProgress) => {
    if (closed) return;
    const running = progress.status === 'running' || progress.status === 'pending';
    taskRunning = running;
    translated = running
      ? units.map((unit) => progress.results[unit.id] ?? progress.streaming?.[unit.id] ?? '').join('')
      : units.map((unit) => progress.results[unit.id] ?? unit.text).join('');
    progressBar.max = 100;
    progressBar.value = progress.percent ?? Math.round((progress.completed / Math.max(progress.total, 1)) * 100);
    progressBar.hidden = !running;
    cancel.hidden = !running;
    setTaskStatus(progressText(progress));
    if (!running) {
      unsubscribeTask?.();
      unsubscribeTask = undefined;
      cancel.disabled = true;
      force.disabled = false;
      retry.hidden = progress.status !== 'partial_failed' && progress.status !== 'failed';
    }
    void render();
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
      onMissing() {
        unsubscribeTask?.();
        unsubscribeTask = undefined;
        setTaskStatus('任务已中断，请重新翻译。');
        cancel.hidden = true;
        cancel.disabled = true;
        force.disabled = false;
      },
      onReconnecting() {
        setTaskStatus('连接中断，正在重试…');
      },
      onError() {
        unsubscribeTask?.();
        unsubscribeTask = undefined;
        setTaskStatus('任务状态不可用。');
        cancel.hidden = true;
        cancel.disabled = true;
        force.disabled = false;
      },
    });
  };

  force.addEventListener(
    'click',
    () =>
      void (async () => {
        force.disabled = true;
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
          currentProgress = {
            status: 'pending',
            total: 0,
            completed: 0,
            results: {},
            streaming: {},
            failed: [],
          };
          cancel.hidden = false;
          cancel.disabled = false;
          retry.hidden = true;
          connectStream();
        } catch (error) {
          setTaskStatus(error instanceof Error ? error.message : '无法重新翻译。');
          force.disabled = false;
        }
      })(),
  );
  retry.addEventListener(
    'click',
    () =>
      void (async () => {
        retry.disabled = true;
        setTaskStatus('正在重试失败内容…');
        try {
          const result = await browser.runtime.sendMessage({ type: 'retry-task', id: taskId });
          if (!result?.ok) throw new Error(result?.error ?? '无法重试。');
          currentProgress = {
            ...currentProgress,
            status: 'running',
            streaming: {},
            failed: [],
            error: undefined,
          };
          retry.hidden = true;
          force.disabled = true;
          cancel.hidden = false;
          cancel.disabled = false;
          connectStream();
        } catch (error) {
          setTaskStatus(error instanceof Error ? error.message : '无法重试。');
        } finally {
          retry.disabled = false;
        }
      })(),
  );

  connectStream();
}
