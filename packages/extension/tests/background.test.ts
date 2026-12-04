import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('registers context menus with URL patterns, disables translation when unconfigured, keeps extract-markdown enabled, and dispatches when ready', async () => {
  let install: (() => void) | undefined;
  let click: ((info: { menuItemId: string }, tab: { id: number; url?: string; status: string }) => void) | undefined;
  const create = vi.fn();
  const removeAll = vi.fn().mockResolvedValue(undefined);
  const update = vi.fn().mockResolvedValue(undefined);
  const executeScript = vi.fn().mockResolvedValue(undefined);
  const sendMessage = vi.fn().mockResolvedValue({ ok: true });
  const tabsCreate = vi.fn().mockResolvedValue(undefined);

  let tabStatus = 'complete';
  let tabUpdate!: (id: number, change: { status: string }, tab: { active: boolean }) => void;
  let currentSettings: Record<string, unknown> = { profiles: [], activeProfileId: '' };

  vi.stubGlobal('chrome', {
    offscreen: { hasDocument: vi.fn().mockResolvedValue(false), createDocument: vi.fn() },
    action: {},
  });
  vi.stubGlobal('defineBackground', (callback: () => void) => callback());
  vi.stubGlobal('browser', {
    windows: { onFocusChanged: { addListener: vi.fn() } },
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
      query: vi.fn(async () => [{ id: 7, status: tabStatus, url: 'https://example.com' }]),
      get: vi.fn().mockResolvedValue({ id: 7, status: 'complete', url: 'https://example.com' }),
      onActivated: { addListener: vi.fn() },
      onUpdated: {
        addListener: (fn: typeof tabUpdate) => {
          tabUpdate = fn;
        },
      },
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
      onConnect: { addListener: vi.fn() },
      onMessage: { addListener: vi.fn() },
      getURL: (path: string) => `chrome-extension://ext${path}`,
    },
  });

  await import('@/entrypoints/background');
  install!();
  await vi.waitFor(() => expect(create).toHaveBeenCalledTimes(3));
  expect(create.mock.calls.map(([item]) => item.id)).toEqual([
    'one-click-translate',
    'immersive-translate',
    'extract-markdown',
  ]);
  expect(create.mock.calls.every(([item]) => item.documentUrlPatterns?.includes('https://*/*'))).toBe(true);

  await vi.waitFor(() =>
    expect(update).toHaveBeenCalledWith('one-click-translate', expect.objectContaining({ enabled: false })),
  );
  expect(update).toHaveBeenCalledWith('extract-markdown', expect.objectContaining({ enabled: true }));

  // 未配置供应商时，提取 Markdown 仍可直接执行，不跳转配置页
  click!({ menuItemId: 'extract-markdown' }, { id: 7, status: 'complete', url: 'https://example.com/doc' });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, { type: 'extract-markdown' }));
  expect(tabsCreate).not.toHaveBeenCalled();

  // 点击翻译时未配置供应商应跳转供应商配置页
  click!({ menuItemId: 'one-click-translate' }, { id: 7, status: 'complete', url: 'https://example.com' });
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
  for (const status of ['loading', 'complete']) {
    tabStatus = status;
    update.mockClear();
    tabUpdate(7, { status }, { active: true });
    for (const [id, title] of [
      ['one-click-translate', '一键翻译'],
      ['immersive-translate', '沉浸阅读'],
      ['extract-markdown', '提取 Markdown'],
    ] as const) {
      await vi.waitFor(() => expect(update).toHaveBeenCalledWith(id, { enabled: status === 'complete', title }));
      if (status === 'loading') {
        executeScript.mockClear();
        click!({ menuItemId: id }, { id: 7, url: 'https://example.com', status });
        expect(executeScript).not.toHaveBeenCalled();
      }
    }
  }
  click!({ menuItemId: 'immersive-translate' }, { id: 7, status: 'complete', url: 'https://example.com/post' });
  await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledWith(7, { type: 'immersive-translate' }));
  expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ['/page.js'] });
});

it('streams initial snapshot on Port subscribe and forwards task-event deltas until disconnect', async () => {
  type PortHandler = (port: {
    name: string;
    postMessage: (msg: unknown) => void;
    disconnect: () => void;
    onMessage: { addListener: (fn: (msg: unknown) => void) => void };
    onDisconnect: { addListener: (fn: () => void) => void };
  }) => void;
  type RuntimeMsgHandler = (message: unknown, sender: unknown, sendResponse: (res: unknown) => void) => unknown;

  let onConnectHandler: PortHandler | undefined;
  let onMessageHandler: RuntimeMsgHandler | undefined;

  vi.stubGlobal('chrome', {
    offscreen: { hasDocument: vi.fn().mockResolvedValue(true), createDocument: vi.fn() },
    action: {},
  });
  vi.stubGlobal('defineBackground', (callback: () => void) => callback());
  vi.stubGlobal('browser', {
    windows: { onFocusChanged: { addListener: vi.fn() } },
    contextMenus: {
      create: vi.fn(),
      removeAll: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
      onClicked: { addListener: vi.fn() },
    },
    scripting: { executeScript: vi.fn() },
    tabs: {
      sendMessage: vi.fn(),
      create: vi.fn(),
      query: vi.fn().mockResolvedValue([]),
      get: vi.fn(),
      onActivated: { addListener: vi.fn() },
      onUpdated: { addListener: vi.fn() },
    },
    action: { setBadgeText: vi.fn(), setTitle: vi.fn() },
    storage: {
      local: { get: vi.fn(async () => ({ settings: { profiles: [] } })) },
      onChanged: { addListener: vi.fn() },
    },
    runtime: {
      onInstalled: { addListener: vi.fn() },
      onStartup: { addListener: vi.fn() },
      onConnect: {
        addListener: (handler: PortHandler) => {
          onConnectHandler = handler;
        },
      },
      onMessage: {
        addListener: (handler: RuntimeMsgHandler) => {
          onMessageHandler = handler;
        },
      },
      sendMessage: vi.fn(async (msg: { type?: string; id?: string }) => {
        if (msg.type === 'task-status' && msg.id === 'task-1') {
          return {
            type: 'STATE_SNAPSHOT',
            snapshot: { status: 'running', total: 1, completed: 0, results: {}, failed: [] },
          };
        }
        return null;
      }),
      getURL: (path: string) => `chrome-extension://ext${path}`,
    },
  });

  await import('@/entrypoints/background');
  const msgListeners: Array<(msg: unknown) => void> = [];
  const disconnectListeners: Array<() => void> = [];
  const portPostMessage = vi.fn();
  const disconnect = vi.fn();

  onConnectHandler!({
    name: 'sparktrans-task-stream',
    postMessage: portPostMessage,
    disconnect,
    onMessage: { addListener: (fn) => msgListeners.push(fn) },
    onDisconnect: { addListener: (fn) => disconnectListeners.push(fn) },
  });

  msgListeners.forEach((fn) => fn({ type: 'subscribe-task', id: 'task-1' }));
  await vi.waitFor(() =>
    expect(portPostMessage).toHaveBeenCalledWith({
      type: 'TASK_SNAPSHOT',
      taskId: 'task-1',
      snapshot: { status: 'running', total: 1, completed: 0, results: {}, failed: [] },
    }),
  );

  const deltaEvent = {
    type: 'TASK_DELTA',
    taskId: 'task-1',
    status: 'running',
    total: 1,
    completed: 0,
    percent: 50,
    streaming: { '0': '你好' },
  };
  onMessageHandler!({ type: 'task-event', event: deltaEvent }, {}, vi.fn());
  expect(portPostMessage).toHaveBeenCalledWith(deltaEvent);

  vi.mocked(browser.runtime.sendMessage).mockRejectedValueOnce(new Error('offscreen closed'));
  msgListeners.forEach((fn) => fn({ type: 'subscribe-task', id: 'task-1' }));
  await vi.waitFor(() => expect(disconnect).toHaveBeenCalledOnce());

  // After disconnect, further task events are no longer delivered
  disconnectListeners.forEach((fn) => fn());
  portPostMessage.mockClear();
  onMessageHandler!({ type: 'task-event', event: deltaEvent }, {}, vi.fn());
  expect(portPostMessage).not.toHaveBeenCalled();
});
