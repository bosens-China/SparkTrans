import { JSDOM } from 'jsdom';
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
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
if (!existsSync(join(extensionPath, 'manifest.json'))) throw new Error('Run pnpm build before the browser check.');
const browserData = await mkdtemp(join(tmpdir(), 'sparktrans-smoke-'));
let failSecondBatch = true;
let calls = 0;
let translation = '你好';
const longText = 'Hello '.repeat(60).trim();
const longCode = `// Hello ${'x'.repeat(300)}`;
const server = http.createServer((request, response) => {
  if (request.url !== '/v1/chat/completions') {
    response.end(`<title>Example</title><main><p>${longText}</p><pre><code>${longCode}</code></pre></main>`);
    return;
  }
  let body = '';
  request.on('data', (part) => {
    body += part;
  });
  request.on('end', () => {
    calls++;
    const input = JSON.parse(body);
    const doc = JSDOM.fragment(input.messages.at(-1).content);
    const items = [...doc.querySelectorAll('[id]')]
      .map((element) => ({
        id: element.id,
        text: [...element.childNodes]
          .filter((node) => node.nodeType === 3)
          .map((node) => node.textContent)
          .join(''),
      }))
      .filter((item) => item.text.trim());
    const hasCode = items.some((item) => item.text.startsWith('//'));
    if (hasCode && failSecondBatch) {
      response.writeHead(503, { 'content-type': 'application/json' });
      response.end('{"error":{"message":"temporary"}}');
      return;
    }
    const content = items
      .map(({ id, text }) => JSON.stringify({ id, value: text.startsWith('//') ? `// ${translation}` : translation }))
      .join('\n');
    const chunk = {
      id: 'test',
      object: 'chat.completion.chunk',
      created: 1,
      model: 'test',
      choices: [{ index: 0, delta: { content }, finish_reason: null }],
    };
    response.writeHead(200, { 'content-type': 'text/event-stream' });
    response.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
});
await new Promise((resolveServer) => server.listen(0, '127.0.0.1', resolveServer));
let context;
try {
  context = await chromium.launchPersistentContext(browserData, {
    executablePath: chromePath,
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const background = context.serviceWorkers()[0] ?? (await context.waitForEvent('serviceworker'));
  const extensionId = new URL(background.url()).host;
  const options = await context.newPage();
  await options.goto(`chrome-extension://${extensionId}/options.html`);
  const unconfigured = await options.evaluate(() =>
    chrome.runtime.sendMessage({
      type: 'start-task',
      mode: 'one_click',
      units: [{ id: '0', text: 'Hello', kind: 'text' }],
    }),
  );
  if (unconfigured.ok || !unconfigured.error.includes('设置'))
    throw new Error('Missing model configuration was not reported.');
  const port = server.address().port;
  await options.evaluate(
    async (portNumber) =>
      chrome.storage.local.set({
        settings: {
          activeProfileId: 'test',
          profiles: [
            {
              id: 'test',
              name: 'Test',
              provider: 'custom',
              baseUrl: `http://127.0.0.1:${portNumber}/v1`,
              apiKey: '',
              model: 'test',
              temperature: 0.3,
              contextLength: 2048,
              maxConcurrency: 1,
              requestTimeout: 60,
            },
          ],
        },
      }),
    port,
  );
  const url = `http://127.0.0.1:${port}/article`;
  const page = await context.newPage();
  await page.goto(url);
  const inject = () =>
    options.evaluate(async (pageUrl) => {
      const [tab] = await chrome.tabs.query({ url: pageUrl });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['/page.js'] });
    }, url);
  const send = (type) =>
    options.evaluate(
      async ({ pageUrl, messageType }) => {
        const [tab] = await chrome.tabs.query({ url: pageUrl });
        return chrome.tabs.sendMessage(tab.id, { type: messageType });
      },
      { pageUrl: url, messageType: type },
    );
  await inject();
  if (!(await send('one-click-translate')).ok) throw new Error('Could not start page translation.');
  for (let i = 0; i < 100 && (await send('page-status')).status !== 'partial'; i++)
    await new Promise((wait) => setTimeout(wait, 100));
  if (
    (await send('page-status')).status !== 'partial' ||
    (await page.locator('p').textContent()) !== '你好' ||
    (await page.locator('code').textContent()) !== longCode
  )
    throw new Error('Failed chunks did not preserve successful results.');
  failSecondBatch = false;
  const cdp = await context.newCDPSession(page);
  await cdp.send('DOM.enable');
  const root = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })).root;
  const stack = [root];
  let clicked = false;
  while (stack.length) {
    const node = stack.pop();
    for (const shadow of node.shadowRoots ?? []) {
      const object = await cdp.send('DOM.resolveNode', { nodeId: shadow.nodeId });
      const result = await cdp.send('Runtime.callFunctionOn', {
        objectId: object.object.objectId,
        functionDeclaration:
          'function(){const b=[...this.querySelectorAll("button")].find(x=>x.textContent==="重试失败内容");if(!b||b.hidden)return false;b.click();return true}',
        returnByValue: true,
      });
      if (result.result.value) clicked = true;
    }
    stack.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
  }
  if (!clicked) throw new Error('Retry button was not displayed.');
  await page.waitForFunction(() => document.querySelector('code')?.textContent === '// 你好');
  for (let i = 0; i < 100 && (await send('page-status')).status !== 'translated'; i++)
    await new Promise((wait) => setTimeout(wait, 100));
  if ((await send('page-status')).status !== 'translated')
    throw new Error('The completed retry was not marked complete.');
  const previousCalls = calls;
  const cachedUsage = await options.evaluate(
    (pageUrl) =>
      new Promise((resolveUsage, reject) => {
        const request = indexedDB.open('sparktrans');
        request.onerror = () => reject(request.error);
        request.onsuccess = () => {
          const db = request.result;
          const records = db.transaction('translation_cache').objectStore('translation_cache').getAll();
          records.onsuccess = () => {
            const pages = records.result.filter((item) => item.mode === 'one_click' && item.url === pageUrl);
            const [page] = pages;
            resolveUsage(pages.length === 1 && Object.keys(page.results).length === 2 ? page.usage : undefined);
            db.close();
          };
          records.onerror = () => {
            reject(records.error);
            db.close();
          };
        };
      }),
    url,
  );
  if (!Array.isArray(cachedUsage) || cachedUsage.length < 2 || cachedUsage.some((item) => item.model !== 'test'))
    throw new Error('Completed cache is missing request usage metadata.');
  const usageCount = () =>
    options.evaluate(
      () =>
        new Promise((resolveCount, reject) => {
          const request = indexedDB.open('sparktrans_usage', 1);
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const db = request.result;
            const count = db.transaction('calls').objectStore('calls').getAll();
            count.onsuccess = () => {
              resolveCount(count.result.reduce((sum, item) => sum + item.input + item.output, 0));
              db.close();
            };
            count.onerror = () => {
              reject(count.error);
              db.close();
            };
          };
        }),
    );
  const previousUsage = await usageCount();
  await page.reload();
  await inject();
  await send('one-click-translate');
  await page.waitForFunction(() => document.querySelector('code')?.textContent === '// 你好');
  for (let i = 0; i < 100 && (await send('page-status')).status !== 'translated'; i++)
    await new Promise((wait) => setTimeout(wait, 100));
  const cachedTree = (await cdp.send('DOM.getDocument', { depth: -1, pierce: true })).root;
  const cachedNodes = [cachedTree];
  let cacheBadge = false;
  while (cachedNodes.length) {
    const node = cachedNodes.pop();
    for (const shadow of node.shadowRoots ?? []) {
      const object = await cdp.send('DOM.resolveNode', { nodeId: shadow.nodeId });
      const value = await cdp.send('Runtime.callFunctionOn', {
        objectId: object.object.objectId,
        functionDeclaration: 'function(){return this.textContent.includes("来自缓存")}',
        returnByValue: true,
      });
      cacheBadge ||= Boolean(value.result.value);
    }
    cachedNodes.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
  }
  if (!cacheBadge) throw new Error('Cache hit was not displayed to the user.');
  if (calls !== previousCalls) throw new Error('The complete result was not cached after retry.');
  if ((await usageCount()) !== previousUsage) throw new Error('A cache hit incorrectly increased model usage.');
  await send('one-click-translate');
  if ((await page.locator('p').textContent()) !== longText || (await page.locator('code').textContent()) !== longCode)
    throw new Error('Original page text was not restored.');
  translation = '新版';
  await send('one-click-force');
  await page.waitForFunction(() => document.querySelector('code')?.textContent === '// 新版');
  for (let i = 0; i < 100 && (await send('page-status')).status !== 'translated'; i++)
    await new Promise((wait) => setTimeout(wait, 100));
  if (calls <= previousCalls) throw new Error('Forced translation did not call the model.');
  const afterForce = calls;
  await page.reload();
  await inject();
  await send('one-click-translate');
  await page.waitForFunction(() => document.querySelector('code')?.textContent === '// 新版');
  if (calls !== afterForce) throw new Error('Forced translation did not replace the cached result.');
  console.log('Browser smoke passed: partial failure, retry, cache, usage, restoration and forced translation.');
} finally {
  await context?.close();
  await new Promise((closeServer) => server.close(closeServer));
  await rm(browserData, { recursive: true, force: true });
}
