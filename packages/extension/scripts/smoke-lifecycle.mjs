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
const dir = await mkdtemp(join(tmpdir(), 'sparktrans-resume-'));
let calls = 0;
const server = http.createServer((req, res) => {
  if (req.url !== '/v1/chat/completions') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<main><p>Hello</p></main>');
    return;
  }
  calls++;
  const timer = setTimeout(() => {
    res.writeHead(200, { 'content-type': 'text/event-stream' });
    const send = (content) =>
      res.write(
        `data: ${JSON.stringify({ id: 'x', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`,
      );
    send('你');
    setTimeout(() => {
      send('好');
      res.end('data: [DONE]\n\n');
    }, 1500);
  }, 32000);
  res.on('close', () => clearTimeout(timer));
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
  const extensionId = new URL(sw.url()).host;
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/options.html`);
  const message = { type: 'start-task', mode: 'immersive', units: [{ id: '0', text: 'Hello', kind: 'text' }] };
  await page.evaluate(
    async (port) =>
      chrome.storage.local.set({
        settings: {
          profiles: [
            {
              id: 'p',
              name: 'Test',
              provider: 'custom',
              baseUrl: `http://127.0.0.1:${port}/v1`,
              apiKey: '',
              model: 'm',
              temperature: 0.3,
              maxConcurrency: 1,
              contextLength: 8192,
              requestTimeout: 60,
            },
          ],
          activeProfileId: 'p',
          translationPreference: '',
        },
      }),
    server.address().port,
  );
  const articleUrl = `http://127.0.0.1:${server.address().port}/article`;
  const article = await context.newPage();
  await article.goto(articleUrl);
  const openReader = () =>
    page.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['/page.js'] });
      return chrome.tabs.sendMessage(tab.id, { type: 'immersive-translate' });
    }, articleUrl);
  if (!(await openReader()).ok) throw new Error('reader did not start');
  const first = await page.evaluate((m) => chrome.runtime.sendMessage(m), message);
  if (!first.ok) throw new Error(JSON.stringify(first));
  const cdp = await context.newCDPSession(page);
  await cdp.send('ServiceWorker.enable');
  await cdp.send('ServiceWorker.stopAllWorkers');
  await article.reload();
  const refreshedBody = await article.locator('body').textContent();
  if (refreshedBody !== 'Hello')
    throw new Error(`refreshed page did not remain clean: ${JSON.stringify(refreshedBody)}`);
  if (!(await openReader()).ok) throw new Error('reader did not reopen after refresh');
  const again = await page.evaluate((m) => chrome.runtime.sendMessage(m), message);
  if (again.id !== first.id) throw new Error('task was not resumed after worker stop');
  await new Promise((resolve) => setTimeout(resolve, 30000));
  let partial;
  for (let i = 0; i < 100; i++) {
    partial = await page.evaluate((id) => chrome.runtime.sendMessage({ type: 'task-status', id }), first.id);
    if (partial?.snapshot?.streaming?.['0'] === '你') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (partial?.snapshot?.streaming?.['0'] !== '你') throw new Error(`no streaming preview: ${JSON.stringify(partial)}`);
  const articleCdp = await context.newCDPSession(article);
  await articleCdp.send('DOM.enable');
  let readerPreview = false;
  for (let attempt = 0; attempt < 10 && !readerPreview; attempt++) {
    const root = (await articleCdp.send('DOM.getDocument', { depth: -1, pierce: true })).root;
    const stack = [root];
    while (stack.length) {
      const node = stack.pop();
      for (const shadow of node.shadowRoots ?? []) {
        const object = await articleCdp.send('DOM.resolveNode', { nodeId: shadow.nodeId });
        const value = await articleCdp.send('Runtime.callFunctionOn', {
          objectId: object.object.objectId,
          functionDeclaration: 'function(){return this.querySelector("article")?.textContent}',
          returnByValue: true,
        });
        if (typeof value.result.value === 'string' && value.result.value.trim() === '你') readerPreview = true;
      }
      stack.push(...(node.children ?? []), ...(node.shadowRoots ?? []));
    }
    if (!readerPreview) await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (!readerPreview) throw new Error('reopened reader did not display the streaming preview');
  let final;
  for (let i = 0; i < 100; i++) {
    final = await page.evaluate((id) => chrome.runtime.sendMessage({ type: 'task-status', id }), first.id);
    if (final?.snapshot?.status === 'completed') break;
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  if (final?.snapshot?.status !== 'completed' || final.snapshot.results['0'] !== '你好' || calls !== 1)
    throw new Error(`bad result: ${JSON.stringify({ final, calls })}`);
  const pendingInput = { ...message, units: [{ id: '0', text: 'Unfinished', kind: 'text' }] };
  const unfinished = await page.evaluate((m) => chrome.runtime.sendMessage(m), pendingInput);
  for (let i = 0; i < 50 && calls < 2; i++) await new Promise((resolve) => setTimeout(resolve, 100));
  if (!unfinished.ok || calls !== 2) throw new Error('unfinished task did not start');
  await context.close();
  context = await chromium.launchPersistentContext(dir, {
    executablePath: chromePath,
    headless: true,
    args: [`--disable-extensions-except=${extensionPath}`, `--load-extension=${extensionPath}`],
  });
  const newWorker = context.serviceWorkers()[0] || (await context.waitForEvent('serviceworker'));
  const newPage = await context.newPage();
  await newPage.goto(`chrome-extension://${new URL(newWorker.url()).host}/options.html`);
  const oldTask = await newPage.evaluate(
    (id) => chrome.runtime.sendMessage({ type: 'task-status', id }),
    unfinished.id,
  );
  if (oldTask !== null) throw new Error('in-memory tasks survived browser closure');
  const checkExpiredRetry = async () => {
    const response = await newPage.evaluate(
      (id) => chrome.runtime.sendMessage({ type: 'retry-task', id }),
      unfinished.id,
    );
    if (response.ok !== false || response.code !== 'TASK_EXPIRED')
      throw new Error('missing task was not reported as expired');
  };
  await checkExpiredRetry();
  const cached = await newPage.evaluate((m) => chrome.runtime.sendMessage(m), message);
  const cachedStatus = await newPage.evaluate(
    (id) => chrome.runtime.sendMessage({ type: 'task-status', id }),
    cached.id,
  );
  if (!cachedStatus?.snapshot?.fromCache || calls !== 2)
    throw new Error('completed cache did not survive browser closure');
  await checkExpiredRetry();
  const restarted = await newPage.evaluate((m) => chrome.runtime.sendMessage(m), pendingInput);
  if (!restarted.ok || restarted.id === unfinished.id) throw new Error('unfinished task was incorrectly restored');
  console.log(
    JSON.stringify({
      unfinishedTaskDiscarded: true,
      resumed: again.id === first.id,
      preview: partial.snapshot.streaming['0'],
      result: final.snapshot.results['0'],
      calls,
      cacheSurvivedBrowserRestart: true,
    }),
  );
} finally {
  await context?.close();
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
}
