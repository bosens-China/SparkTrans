import {
  savePageChatPreference,
  readSettings,
  resolveReadyProfile,
  settingsSchema,
  type Settings,
} from '@/src/services/config';
import { TIMINGS } from '@/src/shared/constants';

const FAB_DOCKED_WIDTH = 36;
const FAB_SNAP_DURATION_MS = 240;

const FAB_SPARK_SVG = `<svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
  <defs>
    <linearGradient id="sparktrans-fab-spark" x1="4" y1="3" x2="20" y2="21" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fbbf24" />
      <stop offset="0.55" stop-color="#f59e0b" />
      <stop offset="1" stop-color="#f97316" />
    </linearGradient>
  </defs>
  <path fill="url(#sparktrans-fab-spark)" d="M13 2.5C13.7 7.1 16.4 9.8 21 10.5C16.4 11.2 13.7 13.9 13 18.5C12.3 13.9 9.6 11.2 5 10.5C9.6 9.8 12.3 7.1 13 2.5Z" />
  <path fill="url(#sparktrans-fab-spark)" fill-opacity="0.72" d="M6.2 15.2C6.55 17.1 7.6 18.15 9.5 18.5C7.6 18.85 6.55 19.9 6.2 21.8C5.85 19.9 4.8 18.85 2.9 18.5C4.8 18.15 5.85 17.1 6.2 15.2Z" />
</svg>`;

const FAB_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.wrap{position:fixed;z-index:2147483645;font-family:system-ui,-apple-system,sans-serif;user-select:none;touch-action:none;transition:opacity 200ms cubic-bezier(.22,1,.36,1),transform 200ms cubic-bezier(.22,1,.36,1)}
.wrap[data-snapping='true']{transition:left ${FAB_SNAP_DURATION_MS}ms cubic-bezier(.22,1,.36,1),top ${FAB_SNAP_DURATION_MS}ms cubic-bezier(.22,1,.36,1),opacity 200ms cubic-bezier(.22,1,.36,1)}
.wrap[data-chat-open='true']{opacity:0;pointer-events:none;transform:translateY(-50%) scale(.9)!important}
.btn{width:${FAB_DOCKED_WIDTH}px;height:40px;padding:0;border:1px solid rgba(24,24,27,.11);background:rgba(255,255,255,.94);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);display:flex;align-items:center;justify-content:center;cursor:pointer;box-shadow:0 4px 16px rgba(0,0,0,.1),0 1px 3px rgba(0,0,0,.06);transition:width 180ms cubic-bezier(.22,1,.36,1),background-color 160ms ease,box-shadow 180ms ease,border-radius 180ms ease,transform 160ms ease}
.wrap[data-side='right'] .btn{border-right:0;border-radius:12px 0 0 12px;padding-left:2px}
.wrap[data-side='left'] .btn{border-left:0;border-radius:0 12px 12px 0;padding-right:2px}
.wrap[data-side='right']:not([data-dragging='true']) .btn:hover{width:44px;background:#ffffff;box-shadow:-4px 6px 20px rgba(0,0,0,.14)}
.wrap[data-side='left']:not([data-dragging='true']) .btn:hover{width:44px;background:#ffffff;box-shadow:4px 6px 20px rgba(0,0,0,.14)}
.wrap[data-dragging='true'] .btn{width:40px;height:40px;padding:0;border:1px solid rgba(24,24,27,.14);border-radius:12px;cursor:grabbing;box-shadow:0 10px 26px rgba(0,0,0,.2)}
.btn svg{width:20px;height:20px;display:block;transition:transform 180ms cubic-bezier(.22,1,.36,1)}
.wrap:not([data-dragging='true']) .btn:hover svg{transform:scale(1.1)}
.wrap:not([data-dragging='true']) .btn:active{transform:scale(.96)}
.menu{position:absolute;min-width:158px;border-radius:10px;border:1px solid #e4e4e7;background:#ffffff;color:#18181b;padding:4px;box-shadow:0 12px 28px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:2px;opacity:0;transform:scale(.94);pointer-events:none;transition:opacity 180ms cubic-bezier(.22,1,.36,1),transform 180ms cubic-bezier(.22,1,.36,1)}
.wrap:not([data-chat-open='true']) .menu[data-open='true']{opacity:1;transform:scale(1);pointer-events:auto}
.wrap[data-chat-open='true'] .menu{pointer-events:none}
.menu-item{border:0;background:transparent;color:inherit;text-align:left;font:12px/1.4 system-ui,-apple-system,sans-serif;padding:7px 10px;border-radius:7px;cursor:pointer;white-space:nowrap}
.menu-item:hover{background:#f4f4f5}
.toast{position:fixed;right:20px;bottom:20px;z-index:2147483647;border-radius:10px;padding:9px 13px;font:12px/1.4 system-ui,-apple-system,sans-serif;border:1px solid #e4e4e7;background:#18181b;color:#f4f4f5;box-shadow:0 8px 24px rgba(0,0,0,.16)}
@media (prefers-color-scheme:dark){
  .btn{border-color:rgba(255,255,255,.14);background:rgba(24,24,27,.9);box-shadow:0 6px 20px rgba(0,0,0,.44)}
  .wrap[data-side='right']:not([data-dragging='true']) .btn:hover,.wrap[data-side='left']:not([data-dragging='true']) .btn:hover{background:rgba(39,39,42,.96);box-shadow:0 8px 24px rgba(0,0,0,.56)}
  .wrap[data-dragging='true'] .btn{border-color:rgba(255,255,255,.2);background:rgba(39,39,42,.96);box-shadow:0 12px 28px rgba(0,0,0,.58)}
  .menu{border-color:#27272a;background:#18181b;color:#f4f4f5;box-shadow:0 12px 28px rgba(0,0,0,.5)}
  .menu-item:hover{background:#27272a}
  .toast{border-color:#3f3f46;background:#f4f4f5;color:#18181b}
}
`;

function clampTopPercent(value: number): number {
  return Math.min(92, Math.max(8, Math.round(value)));
}

function getViewportWidth(): number {
  return document.documentElement.clientWidth || window.innerWidth;
}

function showFabToast(message: string): void {
  const host = document.createElement('div');
  host.dataset.sparktransUi = 'chat-fab-toast';
  const shadow = host.attachShadow({ mode: 'closed' });
  const style = document.createElement('style');
  style.textContent = FAB_CSS;
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = message;
  shadow.append(style, el);
  document.documentElement.append(host);
  setTimeout(() => host.remove(), TIMINGS.toastDurationMs);
}

export default defineContentScript({
  matches: ['http://*/*', 'https://*/*'],
  excludeMatches: ['https://chromewebstore.google.com/*'],
  runAt: 'document_idle',
  main() {
    if (window.top !== window) return;
    const hostname = window.location.hostname.toLowerCase();
    if (!hostname) return;

    let dismissedSession = false;
    let host: HTMLDivElement | null = null;
    let wrap: HTMLDivElement | null = null;
    let menu: HTMLDivElement | null = null;
    let currentPosition: Settings['chatSettings']['fabPosition'] | null = null;
    let snapTimer: number | null = null;
    let outsidePointerHandler: ((e: PointerEvent) => void) | null = null;

    const clearSnapTimer = () => {
      if (snapTimer !== null) {
        window.clearTimeout(snapTimer);
        snapTimer = null;
      }
    };

    const removeFab = () => {
      clearSnapTimer();
      if (outsidePointerHandler) {
        document.removeEventListener('pointerdown', outsidePointerHandler, true);
        outsidePointerHandler = null;
      }
      host?.remove();
      host = null;
      wrap = null;
      menu = null;
    };

    const applyMenuPosition = (side: 'left' | 'right', topPercent: number) => {
      if (!menu) return;
      if (side === 'left') {
        menu.style.left = '48px';
        menu.style.right = 'auto';
      } else {
        menu.style.right = '48px';
        menu.style.left = 'auto';
      }
      menu.style.top = topPercent > 70 ? 'auto' : '0';
      menu.style.bottom = topPercent > 70 ? '0' : 'auto';
    };

    const applyPosition = (side: 'left' | 'right', topPercent: number) => {
      const pct = clampTopPercent(topPercent);
      currentPosition = { side, topPercent: pct };
      if (!wrap || !menu) return;
      clearSnapTimer();
      wrap.dataset.side = side;
      wrap.dataset.dragging = 'false';
      wrap.dataset.snapping = 'false';
      wrap.style.top = `${pct}vh`;
      wrap.style.transform = 'translateY(-50%)';
      if (side === 'left') {
        wrap.style.left = '0px';
        wrap.style.right = 'auto';
      } else {
        wrap.style.right = '0px';
        wrap.style.left = 'auto';
      }
      applyMenuPosition(side, pct);
    };

    const snapToEdge = (side: 'left' | 'right', topPercent: number) => {
      const pct = clampTopPercent(topPercent);
      currentPosition = { side, topPercent: pct };
      if (!wrap || !menu) return;
      clearSnapTimer();
      const targetLeft = side === 'left' ? 0 : Math.max(0, getViewportWidth() - FAB_DOCKED_WIDTH);
      wrap.dataset.dragging = 'false';
      wrap.dataset.side = side;
      wrap.dataset.snapping = 'true';
      wrap.style.right = 'auto';
      // Trigger smooth glide from dropped coordinates to edge
      void wrap.offsetWidth;
      wrap.style.left = `${targetLeft}px`;
      wrap.style.top = `${pct}vh`;
      applyMenuPosition(side, pct);
      snapTimer = window.setTimeout(() => {
        snapTimer = null;
        applyPosition(side, pct);
      }, FAB_SNAP_DURATION_MS + 20);
    };

    const closeMenu = () => {
      if (!menu || !wrap) return;
      menu.dataset.open = 'false';
      wrap.classList.remove('menu-open');
    };

    const mountFab = (settings: Settings) => {
      if (host) {
        if (wrap?.dataset.dragging !== 'true' && snapTimer === null) {
          applyPosition(settings.chatSettings.fabPosition.side, settings.chatSettings.fabPosition.topPercent);
        }
        return;
      }
      host = document.createElement('div');
      host.dataset.sparktransUi = 'chat-fab';
      const shadow = host.attachShadow({ mode: 'closed', delegatesFocus: true });
      const style = document.createElement('style');
      style.textContent = FAB_CSS;

      wrap = document.createElement('div');
      wrap.className = 'wrap';

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.setAttribute('aria-label', '打开 SparkTrans AI 聊天');
      btn.title = '打开 SparkTrans AI 聊天（拖拽可换边，右键可隐藏）';
      btn.innerHTML = FAB_SPARK_SVG;

      menu = document.createElement('div');
      menu.className = 'menu';
      menu.dataset.open = 'false';

      const addMenuAction = (label: string, onClick: () => void) => {
        const item = document.createElement('button');
        item.type = 'button';
        item.className = 'menu-item';
        item.textContent = label;
        item.addEventListener('click', (e) => {
          e.stopPropagation();
          closeMenu();
          onClick();
        });
        menu!.append(item);
      };

      addMenuAction('本次隐藏（刷新恢复）', () => {
        dismissedSession = true;
        removeFab();
        showFabToast('已隐藏本次页面的 AI 图标，刷新网页后会恢复。');
      });
      addMenuAction('在此网站隐藏', () => {
        void savePageChatPreference({ hideDomain: hostname })
          .then(() => {
            removeFab();
            showFabToast(`已在 ${hostname} 隐藏 AI 图标，可在弹窗或设置中恢复。`);
          })
          .catch(() => showFabToast('保存隐藏设置失败，请重试。'));
      });
      addMenuAction('全局关闭悬浮图标', () => {
        void savePageChatPreference({ fabEnabled: false })
          .then(() => {
            removeFab();
            showFabToast('已全局关闭悬浮图标，可随时从扩展弹窗或网页右键打开聊天。');
          })
          .catch(() => showFabToast('保存设置失败，请重试。'));
      });

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (!menu || !wrap) return;
        const nextOpen = menu.dataset.open !== 'true';
        menu.dataset.open = nextOpen ? 'true' : 'false';
        wrap.classList.toggle('menu-open', nextOpen);
      });

      // Dragging with smooth edge snap & global persistence
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let pointerId: number | null = null;

      const releaseCapture = () => {
        if (pointerId === null) return;
        try {
          btn.releasePointerCapture(pointerId);
        } catch {
          /* ignore */
        }
        pointerId = null;
      };

      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || dragging) return;
        clearSnapTimer();
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        pointerId = e.pointerId;
        btn.setPointerCapture(e.pointerId);
      });

      btn.addEventListener('pointermove', (e) => {
        if (!dragging || !wrap || (pointerId !== null && e.pointerId !== pointerId)) return;
        if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return;
        if (!moved) {
          moved = true;
          closeMenu();
          wrap.dataset.snapping = 'false';
          wrap.dataset.dragging = 'true';
        }
        const clampedX = Math.min(getViewportWidth() - 20, Math.max(20, e.clientX));
        const clampedY = Math.min(window.innerHeight - 24, Math.max(24, e.clientY));
        wrap.style.left = `${clampedX - 20}px`;
        wrap.style.right = 'auto';
        wrap.style.top = `${clampedY}px`;
        wrap.style.transform = 'translateY(-50%)';
      });

      btn.addEventListener('pointerup', (e) => {
        if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
        dragging = false;
        releaseCapture();
        if (!moved) {
          if (currentPosition) applyPosition(currentPosition.side, currentPosition.topPercent);
          closeMenu();
          void browser.runtime
            .sendMessage({ type: 'chat-open-drawer' })
            .then((res) => {
              if (!res?.ok) showFabToast(res?.error || '无法打开 AI 聊天抽屉，请刷新页面后重试。');
            })
            .catch(() => {
              showFabToast('无法打开 AI 聊天抽屉，请刷新页面后重试。');
            });
          return;
        }
        const side: 'left' | 'right' = e.clientX < getViewportWidth() / 2 ? 'left' : 'right';
        const topPercent = clampTopPercent((e.clientY / Math.max(1, window.innerHeight)) * 100);
        currentPosition = { side, topPercent };
        snapToEdge(side, topPercent);
        void savePageChatPreference({ fabPosition: { side, topPercent } }).catch(() =>
          showFabToast('保存悬浮图标位置失败，请重试。'),
        );
      });

      btn.addEventListener('pointercancel', (e) => {
        if (!dragging || (pointerId !== null && e.pointerId !== pointerId)) return;
        dragging = false;
        moved = false;
        releaseCapture();
        if (currentPosition) applyPosition(currentPosition.side, currentPosition.topPercent);
      });

      outsidePointerHandler = (e: PointerEvent) => {
        if (!host || !menu || menu.dataset.open !== 'true') return;
        if (e.composedPath().includes(host)) return;
        closeMenu();
      };
      document.addEventListener('pointerdown', outsidePointerHandler, true);

      wrap.dataset.chatOpen = document.documentElement.dataset.sparktransChatOpen === 'true' ? 'true' : 'false';
      wrap.append(btn, menu);
      shadow.append(style, wrap);
      document.documentElement.append(host);
      applyPosition(settings.chatSettings.fabPosition.side, settings.chatSettings.fabPosition.topPercent);
    };

    const syncChatOpenAttr = () => {
      if (!wrap) return;
      const isChatOpen = document.documentElement.dataset.sparktransChatOpen === 'true';
      wrap.dataset.chatOpen = isChatOpen ? 'true' : 'false';
      if (isChatOpen) closeMenu();
    };
    const attrObserver = new MutationObserver(syncChatOpenAttr);
    attrObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-sparktrans-chat-open'],
    });

    const syncVisibility = (settings: Settings) => {
      const shouldShow =
        !dismissedSession &&
        settings.chatSettings.fabEnabled &&
        Boolean(resolveReadyProfile(settings)) &&
        !settings.chatSettings.hiddenDomains.includes(hostname);
      if (shouldShow) mountFab(settings);
      else removeFab();
    };

    void readSettings()
      .then(syncVisibility)
      .catch(() => {});

    browser.storage.onChanged.addListener((changes, area) => {
      if (area !== 'local' || !changes.settings) return;
      const parsed = settingsSchema.safeParse(changes.settings.newValue);
      if (parsed.success) syncVisibility(parsed.data);
    });

    window.addEventListener('resize', () => {
      if (!host || !currentPosition || wrap?.dataset.dragging === 'true') return;
      applyPosition(currentPosition.side, currentPosition.topPercent);
    });
  },
});
