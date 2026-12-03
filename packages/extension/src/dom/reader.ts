import DOMPurify from 'dompurify';
import hljs from 'highlight.js/lib/common';
import { marked } from 'marked';
import { progressText } from '@/src/core/translation-status';
import type { ReaderSettings } from '@/src/services/config';
import { READER_OPTIONS, TIMINGS } from '@/src/shared/constants';
import type { StateSnapshotEvent, TranslationProgress } from '@/src/shared/types';
import { markdownUnits } from './markdown';

let activeDismiss: (() => void) | undefined;

const defaultReaderSettings: ReaderSettings = {
  fontSize: '16',
  width: '860',
  defaultTocOpen: true,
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
  const style = document.createElement('style');
  style.textContent =
    ':host{all:initial}.overlay{position:fixed;inset:0;z-index:2147483647;background:#fafafa;color:#18181b;font:16px/1.75 system-ui,-apple-system,sans-serif;overflow:auto}header{position:sticky;top:0;background:rgba(255,255,255,.94);backdrop-filter:blur(8px);padding:12px 24px;border-bottom:1px solid #e4e4e7;display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between;z-index:2}.header-meta,.header-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.header-meta{min-width:200px;flex:1}header strong{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:420px;font-size:15px}.status-pill{font-size:12px;color:#52525b;background:#f4f4f5;padding:3px 10px;border-radius:999px}button,select{font:inherit;cursor:pointer}progress{width:88px;height:6px;accent-color:#18181b}.layout{display:flex;max-width:1400px;margin:auto}aside{position:sticky;top:88px;align-self:flex-start;width:230px;max-height:76vh;overflow:auto;padding:24px 12px}aside summary{font-size:12px;font-weight:600;color:#71717a;margin-bottom:8px;cursor:pointer}aside button{display:block;text-align:left;background:none;border:0;width:100%;font-size:13px;padding:4px 8px;border-radius:6px;color:#52525b}aside button:hover{background:#f4f4f5;color:#18181b}aside button.active{color:#18181b;font-weight:600;background:#e4e4e7}article{flex:1;min-width:0;max-width:860px;margin:auto;padding:28px 24px 64px;line-height:1.8}article h1,article h2,article h3{scroll-margin-top:140px;line-height:1.35}pre{position:relative;overflow:auto;background:#f4f4f5;padding:16px;border-radius:8px;white-space:pre-wrap}pre button{position:absolute;right:8px;top:8px;font-size:12px}img{max-width:100%;border-radius:6px}.hljs-keyword,.hljs-selector-tag{color:#9b2363}.hljs-string,.hljs-attr{color:#167244}.hljs-comment{color:#71717a}.hljs-number,.hljs-literal{color:#a15400}header button,header select,pre button{font:500 13px system-ui,sans-serif;border:1px solid #e4e4e7;border-radius:7px;padding:6px 10px;background:#fff;color:#18181b}header button:hover,pre button:hover{background:#f4f4f5}header button:disabled{opacity:.45;cursor:default}header select{max-width:160px}article table{border-collapse:collapse;display:block;overflow:auto}article th,article td{padding:8px 12px;border:1px solid #e4e4e7}@media(prefers-color-scheme:dark){.overlay{background:#09090b;color:#f4f4f5;color-scheme:dark}header{background:rgba(24,24,27,.94);border-color:#27272a}.status-pill{background:#27272a;color:#a1a1aa}progress{accent-color:#f4f4f5}aside button{color:#a1a1aa}aside button:hover{background:#18181b;color:#f4f4f5}aside button.active{background:#27272a;color:#f4f4f5}pre{background:#18181b}header button,header select,pre button{background:#18181b;color:#f4f4f5;border-color:#3f3f46}header button:hover,pre button:hover{background:#27272a}article th,article td{border-color:#27272a}}@media(max-width:800px){.layout{display:block}aside{position:static;width:auto;padding:12px 24px}}';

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
  progressBar.max = 1;
  progressBar.value = 0;
  progressBar.setAttribute('aria-label', '翻译进度');
  const cancel = document.createElement('button');
  cancel.textContent = '取消翻译';
  const close = document.createElement('button');
  close.textContent = '关闭';

  const view = document.createElement('select');
  view.setAttribute('aria-label', '阅读视图');
  for (const [value, itemLabel] of READER_OPTIONS.views) {
    const option = document.createElement('option');
    option.value = value;
    option.textContent = itemLabel;
    view.append(option);
  }
  view.value = 'translation';

  const copy = document.createElement('button');
  copy.textContent = '复制译文 MD';
  copy.disabled = true;
  const download = document.createElement('button');
  download.textContent = '下载 .md';
  download.disabled = true;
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

  const article = document.createElement('article');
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
  actionsGroup.append(view, fontSize, width, copy, download, force, retry, close);
  header.append(metaGroup, actionsGroup);
  overlay.append(header, layout);
  shadow.append(style, overlay);
  document.documentElement.append(host);

  fontSize.addEventListener('change', () => {
    article.style.fontSize = `${fontSize.value}px`;
  });
  width.addEventListener('change', () => {
    article.style.maxWidth = `${width.value}px`;
  });
  const previousOverflow = document.documentElement.style.overflow;
  const scrollX = document.defaultView?.scrollX ?? 0;
  const scrollY = document.defaultView?.scrollY ?? 0;
  document.documentElement.style.overflow = 'hidden';

  let timer: ReturnType<typeof setTimeout> | undefined;
  let statusFlashTimer: ReturnType<typeof setTimeout> | undefined;
  const codeCopyTimers = new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>();
  let lastTaskStatus = '翻译中…';
  let translated = '';
  let closed = false;
  let lastRendered = '';
  let statusErrors = 0;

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
    if (timer) clearTimeout(timer);
    if (statusFlashTimer) clearTimeout(statusFlashTimer);
    clearCodeCopyTimers();
    document.removeEventListener('keydown', onKey);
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
    void browser.runtime.sendMessage({ type: 'cancel-task', id: taskId }).catch(() => {
      flashStatus('取消请求发送失败');
      cancel.disabled = false;
    });
  });

  const render = async () => {
    const key = `${view.value}\0${view.value === 'original' ? markdown : translated}`;
    if (key === lastRendered) return;
    lastRendered = key;
    clearCodeCopyTimers();
    if (view.value === 'source') {
      const pre = document.createElement('pre');
      pre.textContent = translated;
      article.replaceChildren(pre);
    } else {
      const html = await marked.parse(view.value === 'original' ? markdown : translated);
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

  view.addEventListener('change', () => void render());
  copy.addEventListener(
    'click',
    () =>
      void navigator.clipboard
        .writeText(translated)
        .then(() => {
          flashStatus('译文已复制');
        })
        .catch(() => {
          flashStatus('复制失败，请检查剪贴板权限');
        }),
  );
  download.addEventListener('click', () => {
    try {
      const url = URL.createObjectURL(new Blob([translated], { type: 'text/markdown;charset=utf-8' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = `${title.replace(/[\\/:*?"<>|]/g, '_') || 'translation'}.md`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), TIMINGS.downloadRevokeDelayMs);
      flashStatus('已开始下载 .md');
    } catch {
      flashStatus('下载失败，请重试');
    }
  });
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
          cancel.disabled = false;
          retry.hidden = true;
          void poll();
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
          retry.hidden = true;
          force.disabled = true;
          cancel.disabled = false;
          void poll();
        } catch (error) {
          setTaskStatus(error instanceof Error ? error.message : '无法重试。');
        } finally {
          retry.disabled = false;
        }
      })(),
  );

  const poll = async () => {
    try {
      const event = (await browser.runtime.sendMessage({
        type: 'task-status',
        id: taskId,
      })) as StateSnapshotEvent | null;
      const progress = event?.type === 'STATE_SNAPSHOT' ? (event.snapshot as TranslationProgress) : null;
      if (closed) return;
      if (!progress) {
        setTaskStatus('任务已中断，请重新翻译。');
        cancel.disabled = true;
        force.disabled = false;
        return;
      }
      statusErrors = 0;
      translated = units
        .map((unit) => progress.results[unit.id] ?? progress.streaming?.[unit.id] ?? unit.text)
        .join('');
      const complete = progress.status === 'completed';
      copy.disabled = !complete;
      download.disabled = !complete;
      progressBar.max = Math.max(progress.total, 1);
      progressBar.value = progress.completed;
      progressBar.hidden = progress.status !== 'running' && progress.status !== 'pending';
      await render();
      if (closed) return;
      setTaskStatus(progressText(progress));
      if (progress.status === 'running' || progress.status === 'pending')
        timer = setTimeout(() => void poll(), TIMINGS.pollIntervalMs);
      else {
        cancel.disabled = true;
        force.disabled = false;
        retry.hidden = progress.status !== 'partial_failed' && progress.status !== 'failed';
      }
    } catch {
      if (closed) return;
      if (++statusErrors <= TIMINGS.maxPollErrors) {
        setTaskStatus('连接中断，正在重试…');
        timer = setTimeout(() => void poll(), TIMINGS.pollErrorRetryIntervalMs);
      } else {
        setTaskStatus('任务状态不可用。');
        cancel.disabled = true;
        force.disabled = false;
      }
    }
  };
  void poll();
}
