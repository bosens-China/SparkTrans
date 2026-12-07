import { afterEach, expect, it, vi } from 'vitest';
import { notifyPageUrlChanged, pageStateInfo, translatePage } from '@/src/dom/in-place';
import { EXPIRED_TASK_RESPONSE } from '@/src/shared/messages';
import { getNodeMarker } from '@/src/dom/node-markers';
import { setupHarness, type MockTaskRecord } from './spa-harness';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('restores only unfinished previews before collecting reused nodes on the new route', async () => {
  const { document, dom, tasks } = setupHarness(
    '<nav><p>Hello <em>world</em></p><p>Done</p><p>Changed</p></nav>',
    'https://docs.dev/preview',
    { autoComplete: () => 'manual' },
  );
  await translatePage(document);
  const first = tasks[0]!;
  const [group, done, changed] = document.querySelectorAll('p');
  const preview = JSON.stringify(['你好 ', 'world']);
  first.emit!({
    type: 'TASK_DELTA',
    taskId: first.id,
    status: 'running',
    total: 1,
    completed: 0,
    streaming: { '0': preview, '1': '完成', '2': '预览' },
  });
  expect(getNodeMarker(done!.firstChild as Text)?.phase).toBe('preview');
  first.emit!({
    type: 'TASK_DELTA',
    taskId: first.id,
    status: 'running',
    total: 1,
    completed: 0,
    results: { '1': '完成' },
  });
  expect(getNodeMarker(done!.firstChild as Text)?.phase).toBe('final');
  expect(group!.textContent).toBe('你好 world');
  (changed!.firstChild as Text).data = 'Updated by site';
  dom.window.history.pushState({}, '', '/new');
  notifyPageUrlChanged(document.location.href);
  await translatePage(document);
  expect(tasks[1]!.units.map((u) => u.text)).toEqual([JSON.stringify(['Hello ', 'world']), 'Updated by site']);
  expect(done!.textContent).toBe('完成');
  expect(changed!.textContent).toBe('Updated by site');
});

it('rescans additions and changed nodes after safely replaying the restored page', async () => {
  const { document, tasks } = setupHarness('<p>Intro</p><p>Old</p>', 'https://docs.dev/replay');
  await translatePage(document);
  await vi.waitFor(() => expect(pageStateInfo(document).status).toBe('translated'));
  await translatePage(document);
  const extra = document.createElement('p');
  extra.textContent = 'Comment';
  document.body.append(extra);
  (document.querySelectorAll('p')[1]!.firstChild as Text).data = 'New';
  await expect(translatePage(document)).rejects.toThrow('部分内容');
  await vi.waitFor(() => expect(extra.textContent).toBe('[ZH]Comment'));
  expect(pageStateInfo(document).status).toBe('translated');
  expect(tasks[1]?.units.map((u) => u.text)).toEqual(['New', 'Comment']);
  expect(document.querySelector('p')!.textContent).toBe('[ZH]Intro');
});

function finish(task: MockTaskRecord, status: 'completed' | 'partial_failed' | 'failed') {
  const success = status === 'completed';
  task.emit!({
    type: 'TASK_SNAPSHOT',
    taskId: task.id,
    snapshot: {
      status,
      total: 1,
      completed: success ? 1 : 0,
      results: success ? Object.fromEntries(task.units.map(({ id }) => [id, '完成'])) : {},
      failed: success ? [] : task.units.map(({ id }) => id),
    },
  });
}

function clickRetry(document: Document) {
  const button = Array.from(document.documentElement.children)
    .flatMap((el) => Array.from(el.shadowRoot?.querySelectorAll('button') ?? []))
    .find((b) => !b.hidden && b.textContent === '重试失败内容');
  expect(button).toBeDefined();
  button!.click();
}

async function retry(task: MockTaskRecord, document: Document) {
  const oldEmit = task.emit;
  clickRetry(document);
  await vi.waitFor(() => expect(task.emit).not.toBe(oldEmit));
}

async function startTwoBatches(url: string) {
  const harness = setupHarness('<p>Intro</p>', url, {
    autoComplete: (task) => (task.incremental ? 'manual' : { '0': '开头' }),
  });
  const { document, tasks } = harness;
  await translatePage(document, false, { debounceMs: 1, maxWaitMs: 5 });
  await vi.waitFor(() => expect(pageStateInfo(document).status).toBe('translated'));
  for (const [index, text] of ['First', 'Second'].entries()) {
    const p = document.createElement('p');
    p.textContent = text;
    document.body.append(p);
    await vi.waitFor(() => expect(tasks[index + 1]?.emit).toBeDefined());
  }
  return { ...harness, a: tasks[1]!, b: tasks[2]! };
}

it('keeps both failed incremental tasks retryable until each one succeeds', async () => {
  const { document, a, b, sendMessage } = await startTwoBatches('https://docs.dev/retries');
  finish(a, 'partial_failed');
  finish(b, 'partial_failed');
  await retry(a, document);
  expect(sendMessage).toHaveBeenCalledWith({ type: 'retry-task', id: a.id });
  finish(a, 'completed');
  expect(pageStateInfo(document).status).toBe('partial');
  await retry(b, document);
  finish(b, 'partial_failed');
  await retry(b, document);
  finish(b, 'completed');
  expect(pageStateInfo(document).status).toBe('translated');
});

it('rescans an interrupted sibling and changes made while watching was stopped', async () => {
  const { document, tasks, a, b } = await startTwoBatches('https://docs.dev/interrupted');
  finish(a, 'failed');
  expect(b.portMessages).toContainEqual({ type: 'stop-task', id: b.id });
  document.body.lastElementChild!.textContent = 'Updated';
  document.body.append(document.createElement('p'));
  document.body.lastElementChild!.textContent = 'Added while paused';
  await retry(a, document);
  finish(a, 'completed');
  expect(pageStateInfo(document)).toEqual({ status: 'partial', watching: true, incrementalRunning: true });
  await vi.waitFor(() => expect(tasks[3]?.emit).toBeDefined());
  expect(tasks[3]!.units.map(({ text }) => text)).toEqual(['Updated', 'Added while paused']);
  finish(tasks[3]!, 'completed');
  expect(pageStateInfo(document).status).toBe('translated');
  expect(document.body.lastElementChild!.textContent).toBe('完成');
});

it('recollects an expired task and keeps the next failed task independently retryable', async () => {
  const { document, tasks, sendMessage, a, b } = await startTwoBatches('https://docs.dev/expired');
  finish(a, 'partial_failed');
  finish(b, 'partial_failed');
  sendMessage.mockResolvedValueOnce(EXPIRED_TASK_RESPONSE);
  clickRetry(document);
  await vi.waitFor(() => expect(tasks[3]?.emit).toBeDefined());
  expect(tasks[3]!.units.map(({ text }) => text)).toEqual(['First']);
  finish(tasks[3]!, 'completed');
  expect(pageStateInfo(document).status).toBe('partial');
  await retry(b, document);
  expect(sendMessage).toHaveBeenLastCalledWith({ type: 'retry-task', id: b.id });
  finish(b, 'completed');
  expect(pageStateInfo(document).status).toBe('translated');
});

it('recovers an expired initial task without retranslating its successful units', async () => {
  const { document, tasks, sendMessage } = setupHarness(
    '<p>Ready</p><p>Retry me</p>',
    'https://docs.dev/initial-expired',
    {
      autoComplete: () => 'manual',
    },
  );
  await translatePage(document);
  tasks[0]!.emit!({
    type: 'TASK_SNAPSHOT',
    taskId: tasks[0]!.id,
    snapshot: { status: 'partial_failed', total: 2, completed: 1, results: { '0': '完成' }, failed: ['1'] },
  });
  sendMessage.mockResolvedValueOnce(EXPIRED_TASK_RESPONSE);
  clickRetry(document);
  await vi.waitFor(() => expect(tasks[1]?.emit).toBeDefined());
  expect(tasks[1]!.units.map(({ text }) => text)).toEqual(['Retry me']);
  finish(tasks[1]!, 'completed');
  expect(pageStateInfo(document).status).toBe('translated');
});
