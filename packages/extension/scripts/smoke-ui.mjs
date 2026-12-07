import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import http from 'node:http';

const chromePath =
  process.env.CHROME_PATH ??
  (process.platform === 'darwin'
    ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
    : process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
      : '/usr/bin/google-chrome');
if (!existsSync(chromePath)) throw new Error('Set CHROME_PATH to a Chromium executable before running this check.');
const extensionPath = resolve('.output/chrome-mv3');
const dir = await mkdtemp(join(tmpdir(), 'sparktrans-ui-'));
let releaseTranslation;
const translationGate = new Promise((resolve) => {
  releaseTranslation = resolve;
});
const server = http.createServer((req, res) => {
  if (req.url === '/v1/models') {
    res.writeHead(req.headers.authorization === 'Bearer test-pairing' ? 200 : 401, {
      'content-type': 'application/json',
    });
    res.end(JSON.stringify({ data: [{ id: 'plan-model' }] }));
  } else if (req.url === '/v1/chat/completions') {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', async () => {
      await translationGate;
      const content = JSON.parse(body).messages.at(-1).content;
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.end(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\ndata: [DONE]\n\n`,
      );
    });
  } else {
    res.setHeader('content-type', 'text/html');
    res.end(
      '<title>Example</title><img src="/slow-image"><main><h1>Title</h1><p>Hello</p><h2>Next</h2><p>World</p></main>',
    );
  }
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
let context;
try {
  context = await chromium.launchPersistentContext(dir, {
    executablePath: chromePath,
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const sw = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const id = new URL(sw.url()).host;
  const settings = await context.newPage();
  await settings.goto(`chrome-extension://${id}/options.html#/providers`);
  await settings.evaluate(
    async (port) =>
      chrome.storage.local.set({
        settings: {
          profiles: [
            {
              id: 'p',
              name: 'Local',
              provider: 'custom',
              baseUrl: `http://127.0.0.1:${port}/v1`,
              apiKey: '',
              model: 'm',
              contextLength: 8192,
              temperature: 0.3,
              maxConcurrency: 3,
              requestTimeout: 60,
            },
            {
              id: 'plan',
              name: 'ChatGPT 套餐',
              provider: 'chatgpt-bridge',
              baseUrl: `http://127.0.0.1:${port}/v1`,
              apiKey: '',
              model: 'plan-model',
              contextLength: 1050000,
            },
          ],
          activeProfileId: 'p',
          bridgeUrl: `http://127.0.0.1:${port}`,
          bridgePairing: { url: `http://127.0.0.1:${port}`, key: 'test-pairing' },
        },
      }),
    server.address().port,
  );
  await settings.reload();
  await settings.getByRole('button', { name: '用量', exact: true }).click();
  await settings.waitForURL('**/options.html#/usage');
  await settings.reload();
  await settings.getByRole('button', { name: '供应商', exact: true }).click();
  await settings.waitForURL('**/options.html#/providers');
  await settings.goBack();
  await settings.waitForURL('**/options.html#/usage');
  await settings.goForward();
  await settings.waitForURL('**/options.html#/providers');
  const editPlan = settings
    .locator('.profile')
    .filter({ hasText: 'ChatGPT 套餐' })
    .getByRole('button', { name: '编辑' });
  await editPlan.click();
  const preset = settings.getByRole('combobox', { name: '服务商' });
  await preset.getByText('ChatGPT 套餐', { exact: true }).waitFor();
  await preset.click();
  await settings.getByRole('option', { name: '自定义 OpenAI 兼容接口' }).click();
  await preset.click();
  await settings.getByRole('option', { name: 'ChatGPT 套餐', exact: true }).click();
  if (
    (await settings.getByLabel('模型 ID', { exact: true }).inputValue()) !== 'plan-model' ||
    (await settings.getByLabel('上下文长度（Token）', { exact: true }).inputValue()) !== '1050000'
  ) {
    throw new Error('Switching back to the plan discarded its saved model or context length.');
  }
  await settings.getByRole('button', { name: '获取可用模型' }).click();
  await settings.getByText(/已获取 1 个模型/).waitFor();
  await settings.getByRole('button', { name: '保存并使用' }).click();
  await editPlan.click();
  await preset.getByText('ChatGPT 套餐', { exact: true }).waitFor();
  await settings.getByRole('button', { name: '取消', exact: true }).click();
  await settings.getByRole('button', { name: '新增供应商' }).click();
  await settings.getByRole('combobox', { name: '服务商' }).click();
  await settings.getByRole('option', { name: '自定义 OpenAI 兼容接口' }).click();
  await settings.getByLabel('名称', { exact: true }).fill('Second');
  await settings.getByLabel('Base URL', { exact: true }).fill(`http://127.0.0.1:${server.address().port}/v1`);
  await settings.getByLabel('模型 ID', { exact: true }).fill('other');
  await settings.getByLabel('上下文长度（Token）', { exact: true }).fill('8192');
  // Simulate a failed settings write, then retry the same draft.
  await settings.evaluate(() => {
    Object.defineProperty(navigator.locks, 'request', {
      configurable: true,
      value: async () => {
        Reflect.deleteProperty(navigator.locks, 'request');
        throw new Error('Simulated storage failure');
      },
    });
  });
  const save = settings.getByRole('button', { name: '保存并使用' });
  await save.click();
  await settings.getByText('操作失败，请检查浏览器存储权限。').waitFor();
  if ((await settings.getByLabel('名称', { exact: true }).inputValue()) !== 'Second') {
    throw new Error('Failed save discarded the provider draft.');
  }
  await save.click();
  await settings.waitForFunction(() => document.querySelectorAll('.profile').length === 3);

  await settings.getByRole('button', { name: '缓存', exact: true }).click();
  await settings.getByText('暂无任何翻译缓存').waitFor();
  await settings.evaluate(async () => {
    const request = indexedDB.open('sparktrans');
    await new Promise((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction('translation_cache', 'readwrite');
        const store = tx.objectStore('translation_cache');
        for (const [key, mode] of [
          ['match', 'one_click'],
          ['hidden', 'one_click'],
          ['reader', 'immersive'],
        ]) {
          store.put({
            key,
            mode,
            version: 2,
            title: key,
            domain: 'example.test',
            results: {},
            size: 10,
            accessedAt: Date.now(),
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onabort = () => reject(tx.error);
      };
    });
  });
  await settings.getByRole('button', { name: '刷新', exact: true }).click();
  await settings.getByText('example.test', { exact: true }).waitFor();
  await settings.getByLabel('搜索域名或页面标题').fill('match');
  await settings.getByRole('combobox', { name: '筛选翻译模式' }).click();
  await settings.getByRole('option', { name: '一键翻译' }).click();
  await settings.getByRole('button', { name: '清空', exact: true }).click();
  const confirmation = settings.getByRole('alertdialog');
  await confirmation.getByText(/2 条一键翻译缓存。其中 1 条未显示/).waitFor();
  await confirmation.getByRole('button', { name: '清空', exact: true }).click();
  await settings.getByText('已清理「example.test」的 2 条缓存。').waitFor();
  await settings.getByLabel('搜索域名或页面标题').fill('');
  await settings.getByRole('combobox', { name: '筛选翻译模式' }).click();
  await settings.getByRole('option', { name: '沉浸阅读' }).click();
  await settings.getByRole('button', { name: '查看明细' }).click();
  await settings.getByText('reader', { exact: true }).waitFor();

  const popup = await context.newPage();
  await popup.goto(`chrome-extension://${id}/popup.html`);
  await popup.getByRole('button', { name: '一键翻译' }).waitFor();
  await popup.getByRole('combobox', { name: '当前模型' }).click();
  await popup.getByRole('option', { name: 'Local · m' }).click();
  await popup.waitForFunction(async () => {
    const { settings } = await chrome.storage.local.get('settings');
    return settings.activeProfileId === 'p';
  });

  const article = await context.newPage();
  const url = `http://127.0.0.1:${server.address().port}/article`;
  let releaseImage;
  const imageGate = new Promise((resolve) => {
    releaseImage = resolve;
  });
  await article.route('**/slow-image', async (route) => {
    await imageGate;
    await route.fulfill({ status: 204 });
  });
  await article.bringToFront();
  try {
    await article.goto(url, { waitUntil: 'domcontentloaded' });
    await popup.waitForFunction(() => !document.body.textContent.includes('当前页面不支持翻译'));
    if (await popup.getByText('页面加载中', { exact: true }).isVisible()) throw new Error('Unexpected loading prompt');
    for (const name of ['一键翻译', '沉浸阅读']) {
      if (!(await popup.getByRole('button', { name, exact: true }).isDisabled()))
        throw new Error(name + ' was enabled before page load');
    }
  } finally {
    releaseImage();
  }
  await article.waitForLoadState('load');
  await article.setViewportSize({ width: 375, height: 740 });
  await popup.waitForFunction(() =>
    ['一键翻译', '沉浸阅读'].every((text) =>
      [...document.querySelectorAll('button')].some((button) => button.textContent.trim() === text && !button.disabled),
    ),
  );
  await settings.evaluate(async (url) => {
    const [tab] = await chrome.tabs.query({ url });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['/page.js'] });
    const r = await chrome.tabs.sendMessage(tab.id, { type: 'immersive-translate' });
    if (!r.ok) throw Error(r.error);
    const [hit] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => {
        const reader = chrome.dom.openOrClosedShadowRoot(document.documentElement.lastElementChild);
        const cancel = reader.querySelector('button[aria-label="取消翻译"]');
        const rect = cancel.getBoundingClientRect();
        return cancel.contains(reader.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2));
      },
    });
    if (!hit.result) throw new Error('The reader cancel button is covered at 375px');
  }, url);
  releaseTranslation();
  console.log(JSON.stringify({ multipleProfiles: true, popupModelSwitch: true, readerStarted: true }));
} finally {
  releaseTranslation();
  await context?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
