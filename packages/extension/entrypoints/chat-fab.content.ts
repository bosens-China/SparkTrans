import logoSvg from '@/assets/logo.svg?raw';
import {
  savePageChatPreference,
  readSettings,
  resolveReadyProfile,
  settingsSchema,
  type Settings,
} from '@/src/services/config';
import { TIMINGS } from '@/src/shared/constants';

const FAB_CSS = `
:host{all:initial}
*{box-sizing:border-box}
.wrap{position:fixed;z-index:2147483645;font-family:system-ui,-apple-system,sans-serif;user-select:none;touch-action:none;transition:opacity 220ms cubic-bezier(.22,1,.36,1),transform 220ms cubic-bezier(.22,1,.36,1)}
.wrap[data-chat-open='true']{opacity:0;pointer-events:none;transform:translateY(-50%) scale(.88)!important}
.btn{width:40px;height:40px;padding:0;border-radius:12px;border:0;background:transparent;display:flex;align-items:center;justify-content:center;cursor:pointer;overflow:hidden;box-shadow:0 6px 18px rgba(0,0,0,.18),0 1px 4px rgba(0,0,0,.1);transition:transform 180ms cubic-bezier(.22,1,.36,1),box-shadow 180ms ease}
.btn svg{width:100%;height:100%;display:block}
.btn:hover{transform:translateY(-1px) scale(1.03);box-shadow:0 10px 24px rgba(0,0,0,.24)}
.btn:active{transform:scale(.95)}
.close{position:absolute;top:-7px;right:-7px;width:18px;height:18px;border-radius:999px;border:1px solid #e4e4e7;background:#ffffff;color:#71717a;display:flex;align-items:center;justify-content:center;cursor:pointer;opacity:0;pointer-events:none;transition:opacity 160ms ease,color 140ms ease,background-color 140ms ease;padding:0;box-shadow:0 2px 6px rgba(0,0,0,.1)}
.wrap:hover .close,.wrap:focus-within .close,.wrap.menu-open .close{opacity:1;pointer-events:auto}
.close:hover{background:#f4f4f5;color:#18181b}
.menu{position:absolute;min-width:154px;border-radius:10px;border:1px solid #e4e4e7;background:#ffffff;color:#18181b;padding:4px;box-shadow:0 12px 28px rgba(0,0,0,.14);display:flex;flex-direction:column;gap:2px;opacity:0;transform:scale(.94);pointer-events:none;transition:opacity 180ms cubic-bezier(.22,1,.36,1),transform 180ms cubic-bezier(.22,1,.36,1)}
.menu[data-open='true']{opacity:1;transform:scale(1);pointer-events:auto}
.menu-item{border:0;background:transparent;color:inherit;text-align:left;font:12px/1.4 system-ui,-apple-system,sans-serif;padding:7px 10px;border-radius:7px;cursor:pointer;white-space:nowrap}
.menu-item:hover{background:#f4f4f5}
.toast{position:fixed;right:20px;bottom:20px;z-index:2147483647;border-radius:10px;padding:9px 13px;font:12px/1.4 system-ui,-apple-system,sans-serif;border:1px solid #e4e4e7;background:#18181b;color:#f4f4f5;box-shadow:0 8px 24px rgba(0,0,0,.16)}
@media (prefers-color-scheme:dark){
  .btn{box-shadow:0 8px 22px rgba(0,0,0,.48)}
  .close{border-color:#3f3f46;background:#18181b;color:#a1a1aa}
  .close:hover{background:#27272a;color:#f4f4f5}
  .menu{border-color:#27272a;background:#18181b;color:#f4f4f5;box-shadow:0 12px 28px rgba(0,0,0,.5)}
  .menu-item:hover{background:#27272a}
  .toast{border-color:#3f3f46;background:#f4f4f5;color:#18181b}
}
`;

function clampTopPercent(value: number): number {
  return Math.min(92, Math.max(8, Math.round(value)));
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
    let currentSettings: Settings | null = null;

    const removeFab = () => {
      host?.remove();
      host = null;
      wrap = null;
      menu = null;
    };

    const applyPosition = (side: 'left' | 'right', topPercent: number) => {
      if (!wrap || !menu) return;
      const pct = clampTopPercent(topPercent);
      wrap.style.top = `${pct}vh`;
      wrap.style.transform = 'translateY(-50%)';
      if (side === 'left') {
        wrap.style.left = '14px';
        wrap.style.right = 'auto';
        menu.style.left = '48px';
        menu.style.right = 'auto';
      } else {
        wrap.style.right = '14px';
        wrap.style.left = 'auto';
        menu.style.right = '48px';
        menu.style.left = 'auto';
      }
      menu.style.top = pct > 70 ? 'auto' : '0';
      menu.style.bottom = pct > 70 ? '0' : 'auto';
    };

    const closeMenu = () => {
      if (!menu || !wrap) return;
      menu.dataset.open = 'false';
      wrap.classList.remove('menu-open');
    };

    const mountFab = (settings: Settings) => {
      if (host) {
        applyPosition(settings.chatSettings.fabPosition.side, settings.chatSettings.fabPosition.topPercent);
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
      btn.title = 'SparkTrans AI 聊天（可拖拽移动）';
      btn.innerHTML = logoSvg;

      const closeBtn = document.createElement('button');
      closeBtn.type = 'button';
      closeBtn.className = 'close';
      closeBtn.setAttribute('aria-label', '隐藏选项');
      closeBtn.title = '隐藏悬浮图标';
      closeBtn.innerHTML =
        '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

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
            showFabToast('已全局关闭悬浮图标，可随时从扩展弹窗或右键打开聊天。');
          })
          .catch(() => showFabToast('保存设置失败，请重试。'));
      });

      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!menu || !wrap) return;
        const nextOpen = menu.dataset.open !== 'true';
        menu.dataset.open = nextOpen ? 'true' : 'false';
        wrap.classList.toggle('menu-open', nextOpen);
      });

      btn.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        if (!menu || !wrap) return;
        menu.dataset.open = 'true';
        wrap.classList.add('menu-open');
      });

      // Dragging with edge snap & global persistence
      let dragging = false;
      let moved = false;
      let startX = 0;
      let startY = 0;
      let pointerId: number | null = null;

      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        moved = false;
        startX = e.clientX;
        startY = e.clientY;
        pointerId = e.pointerId;
        btn.setPointerCapture(e.pointerId);
      });

      btn.addEventListener('pointermove', (e) => {
        if (!dragging || !wrap) return;
        if (!moved && Math.hypot(e.clientX - startX, e.clientY - startY) < 5) return;
        moved = true;
        closeMenu();
        const clampedX = Math.min(window.innerWidth - 24, Math.max(24, e.clientX));
        const clampedY = Math.min(window.innerHeight - 24, Math.max(24, e.clientY));
        wrap.style.left = `${clampedX - 20}px`;
        wrap.style.right = 'auto';
        wrap.style.top = `${clampedY}px`;
        wrap.style.transform = 'translateY(-50%)';
      });

      const finishDrag = (e: PointerEvent) => {
        if (!dragging) return;
        dragging = false;
        if (pointerId !== null) {
          try {
            btn.releasePointerCapture(pointerId);
          } catch {
            /* ignore */
          }
          pointerId = null;
        }
        if (!moved) {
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
        const side: 'left' | 'right' = e.clientX < window.innerWidth / 2 ? 'left' : 'right';
        const topPercent = clampTopPercent((e.clientY / Math.max(1, window.innerHeight)) * 100);
        applyPosition(side, topPercent);
        void savePageChatPreference({ fabPosition: { side, topPercent } }).catch(() =>
          showFabToast('保存悬浮图标位置失败，请重试。'),
        );
      };

      btn.addEventListener('pointerup', finishDrag);
      btn.addEventListener('pointercancel', finishDrag);

      document.addEventListener('click', (e) => {
        if (!host || !menu || menu.dataset.open !== 'true') return;
        if (e.composedPath().includes(host)) return;
        closeMenu();
      });

      wrap.dataset.chatOpen = document.documentElement.dataset.sparktransChatOpen === 'true' ? 'true' : 'false';
      wrap.append(btn, closeBtn, menu);
      shadow.append(style, wrap);
      document.documentElement.append(host);
      applyPosition(settings.chatSettings.fabPosition.side, settings.chatSettings.fabPosition.topPercent);
    };

    const syncChatOpenAttr = () => {
      if (wrap) {
        wrap.dataset.chatOpen = document.documentElement.dataset.sparktransChatOpen === 'true' ? 'true' : 'false';
      }
    };
    const attrObserver = new MutationObserver(syncChatOpenAttr);
    attrObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-sparktrans-chat-open'],
    });

    const syncVisibility = (settings: Settings) => {
      currentSettings = settings;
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
      if (currentSettings && host) {
        applyPosition(
          currentSettings.chatSettings.fabPosition.side,
          currentSettings.chatSettings.fabPosition.topPercent,
        );
      }
    });
  },
});
