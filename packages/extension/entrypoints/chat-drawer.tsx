import React from 'react';
import ReactDOM from 'react-dom/client';
import githubMarkdownDarkCss from 'github-markdown-css/github-markdown-dark.css?raw';
import githubMarkdownLightCss from 'github-markdown-css/github-markdown-light.css?raw';
import hljsDarkCss from 'highlight.js/styles/github-dark.min.css?raw';
import hljsLightCss from 'highlight.js/styles/github.min.css?raw';
import { ChatDrawerApp } from '@/src/components/chat/ChatDrawerApp';
import chatComposerCss from '@/src/components/chat/chat-composer.css?raw';
import chatDrawerCss from '@/src/components/chat/chat-drawer.css?raw';
import chatHistoryCss from '@/src/components/chat/chat-history.css?raw';
import chatMessagesCss from '@/src/components/chat/chat-messages.css?raw';
import { executeDomTool } from '@/src/dom/dom-tools';
import readerContentCss from '@/src/dom/reader-content.css?raw';
import type { DomToolRequest } from '@/src/shared/chat-types';
import { listenForMessage } from '@/src/shared/messages';

const HOST_SPLIT_STYLE = `
html.sparktrans-split-active {
  width: calc(100% - var(--sparktrans-chat-width, 0px)) !important;
  box-sizing: border-box !important;
  transition: width 260ms cubic-bezier(0.22, 1, 0.36, 1) !important;
}
html.sparktrans-split-body-scroll {
  height: 100% !important;
  overflow: hidden !important;
}
html.sparktrans-split-body-scroll > body {
  height: calc(100% - var(--sparktrans-body-vmargin, 0px)) !important;
  overflow-y: auto !important;
  overflow-x: auto !important;
  box-sizing: border-box !important;
}
html.sparktrans-split-dragging {
  transition: none !important;
}
`;

export default defineUnlistedScript(() => {
  const scope = globalThis as typeof globalThis & { __sparkTransChatMounted?: boolean };
  if (scope.__sparkTransChatMounted) return;
  scope.__sparkTransChatMounted = true;

  const splitStyle = document.createElement('style');
  splitStyle.dataset.sparktransUi = 'chat-split-style';
  splitStyle.textContent = HOST_SPLIT_STYLE;
  (document.head ?? document.documentElement).append(splitStyle);

  const host = document.createElement('div');
  host.dataset.sparktransUi = 'chat-drawer';
  const shadow = host.attachShadow({ mode: 'closed' });

  const mediaQuery = window.matchMedia?.('(prefers-color-scheme: dark)');
  let resolvedTheme: 'light' | 'dark' = mediaQuery?.matches ? 'dark' : 'light';
  let isOpen = false;
  let openSession = 0;
  let previousFocus: HTMLElement | null = null;
  let hasFirstPaint = false;
  let openRaf1: number | undefined;
  let openRaf2: number | undefined;
  let splitRaf1: number | undefined;
  let splitRaf2: number | undefined;
  let currentUrl = window.location.href;
  let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

  const cancelPendingOpen = () => {
    if (openRaf1 !== undefined) cancelAnimationFrame(openRaf1);
    if (openRaf2 !== undefined) cancelAnimationFrame(openRaf2);
    openRaf1 = undefined;
    openRaf2 = undefined;
  };

  const enableBodyScrollContainer = () => {
    const html = document.documentElement;
    const body = document.body;
    if (!body || html.classList.contains('sparktrans-split-body-scroll')) return;
    const htmlStyle = getComputedStyle(html);
    const bodyStyle = getComputedStyle(body);
    const canMove =
      htmlStyle.overflowY !== 'hidden' &&
      htmlStyle.overflowY !== 'clip' &&
      bodyStyle.overflowY !== 'hidden' &&
      bodyStyle.overflowY !== 'clip';
    if (!canMove) return;
    const savedY = window.scrollY;
    const savedX = window.scrollX;
    const vMargin = (parseFloat(bodyStyle.marginTop) || 0) + (parseFloat(bodyStyle.marginBottom) || 0);
    html.style.setProperty('--sparktrans-body-vmargin', `${vMargin}px`);
    html.classList.add('sparktrans-split-body-scroll');
    body.scrollTop = savedY;
    body.scrollLeft = savedX;
  };

  const restoreViewportScroll = () => {
    const html = document.documentElement;
    if (!html.classList.contains('sparktrans-split-body-scroll')) return;
    const body = document.body;
    const savedY = body?.scrollTop ?? 0;
    const savedX = body?.scrollLeft ?? 0;
    html.classList.remove('sparktrans-split-body-scroll');
    html.style.removeProperty('--sparktrans-body-vmargin');
    window.scrollTo(savedX, savedY);
  };

  const applySplitLayout = (width: number, dragging: boolean) => {
    const html = document.documentElement;
    if (cleanupTimer !== undefined) {
      clearTimeout(cleanupTimer);
      cleanupTimer = undefined;
    }
    if (splitRaf1 !== undefined) cancelAnimationFrame(splitRaf1);
    if (splitRaf2 !== undefined) cancelAnimationFrame(splitRaf2);
    splitRaf1 = undefined;
    splitRaf2 = undefined;

    html.classList.toggle('sparktrans-split-dragging', dragging);
    if (width > 0) {
      html.dataset.sparktransChatOpen = 'true';
      enableBodyScrollContainer();
      if (!html.classList.contains('sparktrans-split-active')) {
        html.style.setProperty('--sparktrans-chat-width', '0px');
        html.classList.add('sparktrans-split-active');
        // Double rAF guarantees the browser paints 0px first so opening transitions smoothly.
        splitRaf1 = requestAnimationFrame(() => {
          splitRaf1 = undefined;
          splitRaf2 = requestAnimationFrame(() => {
            splitRaf2 = undefined;
            html.style.setProperty('--sparktrans-chat-width', `${width}px`);
          });
        });
      } else {
        html.style.setProperty('--sparktrans-chat-width', `${width}px`);
      }
    } else {
      html.dataset.sparktransChatOpen = 'false';
      html.style.setProperty('--sparktrans-chat-width', '0px');
      cleanupTimer = setTimeout(() => {
        cleanupTimer = undefined;
        restoreViewportScroll();
        html.classList.remove('sparktrans-split-active', 'sparktrans-split-dragging');
        html.style.removeProperty('--sparktrans-chat-width');
      }, 280);
    }
  };

  const themeStyle = document.createElement('style');
  const appStyle = document.createElement('style');
  appStyle.textContent = `${readerContentCss}\n${chatDrawerCss}\n${chatMessagesCss}\n${chatComposerCss}\n${chatHistoryCss}`;
  const mountNode = document.createElement('div');

  const syncThemeCss = () => {
    themeStyle.textContent =
      resolvedTheme === 'dark'
        ? `${githubMarkdownDarkCss}\n${hljsDarkCss}`
        : `${githubMarkdownLightCss}\n${hljsLightCss}`;
  };
  syncThemeCss();

  shadow.append(themeStyle, appStyle, mountNode);
  document.documentElement.append(host);

  const root = ReactDOM.createRoot(mountNode);
  const render = () => {
    root.render(
      <React.StrictMode>
        <ChatDrawerApp
          open={isOpen}
          openSession={openSession}
          theme={resolvedTheme}
          pageUrl={currentUrl}
          onClose={() => setOpenSmoothly(false)}
          onLayoutChange={applySplitLayout}
        />
      </React.StrictMode>,
    );
  };
  render();
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      hasFirstPaint = true;
    });
  });

  const setOpenSmoothly = (nextOpen: boolean) => {
    cancelPendingOpen();
    if (nextOpen && !isOpen) {
      openSession += 1;
      previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    }
    if (!nextOpen && isOpen) {
      if (document.activeElement === host) {
        if (shadow.activeElement instanceof HTMLElement) shadow.activeElement.blur();
        if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true });
      }
      previousFocus = null;
    }
    if (!nextOpen || hasFirstPaint) {
      isOpen = nextOpen;
      render();
      return;
    }
    // Wait two animation frames after initial mount so data-open="false" paints before sliding in.
    openRaf1 = requestAnimationFrame(() => {
      openRaf1 = undefined;
      openRaf2 = requestAnimationFrame(() => {
        openRaf2 = undefined;
        hasFirstPaint = true;
        isOpen = true;
        render();
      });
    });
  };

  mediaQuery?.addEventListener?.('change', (ev) => {
    resolvedTheme = ev.matches ? 'dark' : 'light';
    syncThemeCss();
    render();
  });

  const syncLocation = (nextUrl?: string) => {
    const resolved = nextUrl || window.location.href;
    if (resolved !== currentUrl) {
      currentUrl = resolved;
      render();
    }
  };
  window.addEventListener('popstate', () => syncLocation());
  window.addEventListener('hashchange', () => syncLocation());

  listenForMessage((message) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return;
    if (message.type === 'open-chat-drawer') {
      syncLocation();
      setOpenSmoothly(true);
      return Promise.resolve({ ok: true });
    }
    if (message.type === 'toggle-chat-drawer') {
      syncLocation();
      setOpenSmoothly(!isOpen);
      return Promise.resolve({ ok: true });
    }
    if (message.type === 'page-url-changed') {
      syncLocation('url' in message && typeof message.url === 'string' ? message.url : undefined);
      return Promise.resolve({ ok: true });
    }
    if (message.type === 'chat-exec-dom-tool' && 'request' in message) {
      const result = executeDomTool(
        document,
        message.request as DomToolRequest,
        'pageUrl' in message && typeof message.pageUrl === 'string' ? message.pageUrl : '',
      );
      return Promise.resolve(result);
    }
  });
});
