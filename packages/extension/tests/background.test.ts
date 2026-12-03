import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('registers context menus with URL patterns, disables when unconfigured, and dispatches when ready', async () => {
  let install: (() => void) | undefined;
  let click: ((info: { menuItemId: string }, tab: { id: number; url?: string }) => void) | undefined;
  const create = vi.fn();
  const removeAll = vi.fn().mockResolvedValue(undefined);
  const update = vi.fn().mockResolvedValue(undefined);
  const executeScript = vi.fn().mockResolvedValue(undefined);
  const sendMessage = vi.fn().mockResolvedValue({ ok: true });
  const tabsCreate = vi.fn().mockResolvedValue(undefined);

  let currentSettings: Record<string, unknown> = { profiles: [], activeProfileId: '' };

  vi.stubGlobal('chrome', {
    offscreen: { hasDocument: vi.fn().mockResolvedValue(false), createDocument: vi.fn() },
    action: {},
  });
  vi.stubGlobal('defineBackground', (callback: () => void) => callback());
  vi.stubGlobal('browser', {
    contextMenus: {
      create,
      removeAll,
      update,
      onClicked: {
        addListener: (callback: typeof click) => {
          click = callback;
        },
      },
    },
    scripting: { executeScript },
    tabs: {
      sendMessage,
      create: tabsCreate,
      query: vi.fn().mockResolvedValue([{ id: 7, url: 'https://example.com' }]),
      get: vi.fn().mockResolvedValue({ id: 7, url: 'https://example.com' }),
      onActivated: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() },
    },
    action: { setBadgeText: vi.fn(), setTitle: vi.fn() },
    storage: {
      local: {
        get: vi.fn(async () => ({ settings: currentSettings })),
      },
      onChanged: { addListener: vi.fn() },
    },
    runtime: {
      onInstalled: {
        addListener: (callback: typeof install) => {
          install = callback;
        },
      },
      onStartup: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
      getURL: (path: string) => `chrome-extension://ext${path}`,
    },
  });

  await import('@/entrypoints/background');
  install!();
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(2));
  expect(create.mock.calls.map(([item]) => item.id)).toEqual(['one-click-translate', 'immersive-translate']);
  expect(create.mock.calls.every(([item]) => item.documentUrlPatterns?.includes('https://*/*'))).toBe(true);

  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledWith('one-click-translate', expect.objectContaining({ enabled: false })),
  );

  // 点击时未配置供应商应跳转供应商配置页
  click!({ menuItemId: 'one-click-translate' }, { id: 7, url: 'https://example.com' });
  await vi.waitFor(() =>
    expect(tabsCreate).toHaveBeenCalledWith({ url: 'chrome-extension://ext/options.html#/providers' }),
  );

  // 配置完整模型后可正常触发翻译
  currentSettings = {
    activeProfileId: 'p1',
    profiles: [
      {
        id: 'p1',
        name: 'Test',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'k',
        model: 'gpt-4o',
        contextLength: 128000,
      },
    ],
  };
  click!({ menuItemId: 'immersive-translate' }, { id: 7, url: 'https://example.com/post' });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, { type: 'immersive-translate' }));
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ['/page.js'] });
});
