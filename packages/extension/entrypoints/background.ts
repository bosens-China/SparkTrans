import { testConnection } from '@/src/core/model';
import { startTaskSchema } from '@/src/core/tasks';
import { pairedProfile, profileSchema, readSettings } from '@/src/services/config';
import { fetchModels, syncCatalog } from '@/src/services/providers';
import { LIMITS } from '@/src/shared/constants';
import { connectionError } from '@/src/shared/errors';
import { normalizeBaseUrl } from '@/src/shared/urls';

const chrome = (
  globalThis as unknown as {
    chrome: {
      action: { openPopup?: () => Promise<void> };
      offscreen: {
        hasDocument(): Promise<boolean>;
        createDocument(options: { url: string; reasons: string[]; justification: string }): Promise<void>;
      };
    };
  }
).chrome;

const MENU_ONE_CLICK = 'one-click-translate';
const MENU_IMMERSIVE = 'immersive-translate';
const DOCUMENT_URL_PATTERNS = ['http://*/*', 'https://*/*'];

let creatingOffscreen: Promise<void> | undefined;
async function ensureTaskWorker(): Promise<void> {
  if (await chrome.offscreen.hasDocument()) return;
  creatingOffscreen ??= chrome.offscreen
    .createDocument({
      url: 'offscreen.html',
      reasons: ['WORKERS'],
      justification: 'Run long translations independently of webpage and service worker lifetimes',
    })
    .finally(() => {
      creatingOffscreen = undefined;
    });
  await creatingOffscreen;
}

function isSupportedPageUrl(url?: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return (
      (parsed.protocol === 'http:' || parsed.protocol === 'https:') && parsed.hostname !== 'chromewebstore.google.com'
    );
  } catch {
    return false;
  }
}

async function createContextMenus(): Promise<void> {
  await browser.contextMenus.removeAll().catch(() => {});
  browser.contextMenus.create({
    id: MENU_ONE_CLICK,
    title: '一键翻译',
    contexts: ['page', 'selection'],
    documentUrlPatterns: DOCUMENT_URL_PATTERNS,
  });
  browser.contextMenus.create({
    id: MENU_IMMERSIVE,
    title: '沉浸翻译',
    contexts: ['page', 'selection'],
    documentUrlPatterns: DOCUMENT_URL_PATTERNS,
  });
}

async function syncContextMenus(tabUrl?: string): Promise<void> {
  try {
    const [settings, activeTabs] = await Promise.all([
      readSettings(),
      tabUrl === undefined
        ? browser.tabs.query({ active: true, lastFocusedWindow: true }).catch(() => [])
        : Promise.resolve([]),
    ]);
    const currentUrl = tabUrl ?? activeTabs[0]?.url;
    const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);
    const hasProvider = Boolean(activeProfile);
    const hasContext = Boolean(activeProfile?.contextLength && activeProfile.contextLength >= LIMITS.contextLengthMin);
    const pageOk = currentUrl === undefined ? true : isSupportedPageUrl(currentUrl);

    const enabled = hasProvider && hasContext && pageOk;
    const suffix = !hasProvider
      ? '（需先配置供应商）'
      : !hasContext
        ? '（需先填写上下文长度）'
        : !pageOk
          ? '（当前页面不支持）'
          : '';

    await Promise.all([
      browser.contextMenus.update(MENU_ONE_CLICK, { enabled, title: `一键翻译${suffix}` }).catch(() => {}),
      browser.contextMenus.update(MENU_IMMERSIVE, { enabled, title: `沉浸翻译${suffix}` }).catch(() => {}),
    ]);
  } catch {
    /* 忽略菜单初始化前的竞态更新。 */
  }
}

export default defineBackground(() => {
  browser.runtime.onInstalled.addListener(() => {
    void createContextMenus().then(() => syncContextMenus());
    void syncCatalog(false);
  });

  browser.runtime.onStartup.addListener(() => {
    void syncContextMenus();
    void syncCatalog(false);
  });

  browser.storage.onChanged.addListener((_changes, area) => {
    if (area === 'local') void syncContextMenus();
  });

  browser.tabs.onActivated.addListener(({ tabId }) => {
    void browser.tabs
      .get(tabId)
      .then((tab) => syncContextMenus(tab.url))
      .catch(() => {});
  });

  browser.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
    if (!tab.active) return;
    if (changeInfo.url || changeInfo.status === 'complete') {
      void syncContextMenus(tab.url);
    }
  });

  browser.contextMenus.onClicked.addListener((info, tab) => {
    if (!tab?.id || typeof info.menuItemId !== 'string') return;
    const tabId = tab.id;
    if (!isSupportedPageUrl(tab.url)) {
      void browser.action.setBadgeText({ tabId, text: '!' });
      void browser.action.setTitle({ tabId, title: '当前页面不支持翻译。' });
      return;
    }
    void (async () => {
      const settings = await readSettings();
      const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);
      if (!activeProfile || !activeProfile.contextLength || activeProfile.contextLength < LIMITS.contextLengthMin) {
        await browser.tabs.create({ url: browser.runtime.getURL('/options.html#/providers') });
        return;
      }
      await browser.scripting.executeScript({ target: { tabId }, files: ['/page.js'] });
      const result = await browser.tabs.sendMessage(tabId, { type: info.menuItemId });
      void browser.action.setBadgeText({ tabId, text: '' });
      if (result?.ok === false && result.error?.includes('设置')) {
        await browser.tabs.create({ url: browser.runtime.getURL('/options.html#/providers') });
      }
    })().catch(() => {
      void browser.action.setBadgeText({ tabId, text: '!' });
      void browser.action.setTitle({ tabId, title: '当前页面不支持翻译。' });
      void chrome.action.openPopup?.().catch(() => {});
    });
  });

  browser.runtime.onMessage.addListener((message: unknown) => {
    if (typeof message !== 'object' || message === null || !('type' in message)) return;
    if ('target' in message && message.target === 'translation-worker') return;
    if (
      message.type === 'list-models' &&
      'baseUrl' in message &&
      typeof message.baseUrl === 'string' &&
      'apiKey' in message &&
      typeof message.apiKey === 'string'
    ) {
      return (async () => {
        try {
          const provider = 'provider' in message && typeof message.provider === 'string' ? message.provider : 'custom';
          let apiKey = message.apiKey as string;
          if (!apiKey && provider === 'chatgpt-bridge') {
            const temp = profileSchema.parse({
              id: 'list-models',
              name: 'list-models',
              model: 'list-models',
              provider,
              baseUrl: normalizeBaseUrl(message.baseUrl as string),
              apiKey,
            });
            apiKey = pairedProfile(temp, await readSettings()).apiKey;
          }
          return { ok: true, models: await fetchModels(message.baseUrl as string, apiKey) };
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : '获取模型失败，可手动输入模型 ID。' };
        }
      })();
    }
    if (message.type === 'start-task') {
      return (async () => {
        try {
          const input = startTaskSchema.parse(message);
          const settings = await readSettings();
          await ensureTaskWorker();
          return await browser.runtime.sendMessage({
            target: 'translation-worker',
            type: 'start-task',
            input,
            settings,
          });
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : '无法创建任务' };
        }
      })();
    }
    if (message.type === 'retry-task' && 'id' in message && typeof message.id === 'string') {
      return (async () => {
        try {
          if (!(await chrome.offscreen.hasDocument())) throw new Error('任务已中断，请重新翻译。');
          return await browser.runtime.sendMessage({
            target: 'translation-worker',
            type: 'retry-task',
            id: message.id,
            settings: await readSettings(),
          });
        } catch (error) {
          return { ok: false, error: error instanceof Error ? error.message : '无法重试。' };
        }
      })();
    }
    if (message.type === 'task-status' && 'id' in message && typeof message.id === 'string') {
      return (async () =>
        (await chrome.offscreen.hasDocument())
          ? browser.runtime.sendMessage({ target: 'translation-worker', type: 'task-status', id: message.id })
          : null)();
    }
    if (message.type === 'cancel-task' && 'id' in message && typeof message.id === 'string') {
      return (async () =>
        (await chrome.offscreen.hasDocument())
          ? browser.runtime.sendMessage({ target: 'translation-worker', type: 'cancel-task', id: message.id })
          : false)();
    }
    if (message.type === 'test-connection' && 'profile' in message) {
      return (async () => {
        try {
          const profile = profileSchema.parse(message.profile);
          await testConnection(pairedProfile(profile, await readSettings()));
          return { ok: true };
        } catch (error) {
          return { ok: false, error: connectionError(error) };
        }
      })();
    }
  });
});
