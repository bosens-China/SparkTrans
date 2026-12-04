import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  notifyPageUrlChanged,
  pageStateInfo,
  pageStatus,
  resumeFollowUp,
  stopFollowUp,
  translatePage,
} from '@/src/dom/in-place';
import type { Unit } from '@/src/shared/types';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface MockTaskRecord {
  id: string;
  units: Unit[];
  preference?: string;
  incremental?: boolean;
  force?: boolean;
  emit?: (event: unknown) => void;
  portMessages: unknown[];
}

function setupHarness(
  html: string,
  url: string,
  options?: {
    autoComplete?: (task: MockTaskRecord) => Record<string, string> | 'manual' | 'failed';
  },
) {
  const dom = new JSDOM(html, { url });
  const { document } = dom.window;
  const attach = dom.window.Element.prototype.attachShadow;
  vi.spyOn(dom.window.Element.prototype, 'attachShadow').mockImplementation(function (this: Element) {
    return attach.call(this, { mode: 'open' });
  });
  vi.stubGlobal('NodeFilter', dom.window.NodeFilter);
  vi.stubGlobal('MutationObserver', dom.window.MutationObserver);

  const tasks: MockTaskRecord[] = [];
  const taskById = new Map<string, MockTaskRecord>();
  const controls: Array<{ type: string; id: string }> = [];

  const sendMessage = vi.fn(async (message: Record<string, unknown>) => {
    if (message.type === 'start-task') {
      const id = `task-${tasks.length + 1}`;
      const record: MockTaskRecord = {
        id,
        units: message.units as Unit[],
        preference: message.preference as string | undefined,
        incremental: Boolean(message.incremental),
        force: Boolean(message.force),
        portMessages: [],
      };
      tasks.push(record);
      taskById.set(id, record);
      return { ok: true, id };
    }
    if (message.type === 'cancel-task' || message.type === 'stop-task') {
      controls.push({ type: String(message.type), id: String(message.id) });
      return true;
    }
    return { ok: true };
  });

  const connect = vi.fn(() => {
    const listeners: Array<(msg: unknown) => void> = [];
    let currentTask: MockTaskRecord | undefined;
    return {
      name: 'sparktrans-task-stream',
      onMessage: { addListener: (fn: (msg: unknown) => void) => listeners.push(fn) },
      onDisconnect: { addListener: vi.fn() },
      disconnect: vi.fn(),
      postMessage: vi.fn((msg: { type?: string; id?: string }) => {
        if (msg.id) {
          currentTask = taskById.get(msg.id);
          currentTask?.portMessages.push(msg);
        }
        if (msg.type !== 'subscribe-task' || !currentTask) return;
        currentTask.emit = (event: unknown) => listeners.forEach((fn) => fn(event));
        const mode = options?.autoComplete?.(currentTask) ?? defaultTranslate(currentTask);
        if (mode === 'manual') return;
        const task = currentTask;
        queueMicrotask(() => {
          if (mode === 'failed') {
            task.emit?.({
              type: 'TASK_SNAPSHOT',
              taskId: task.id,
              snapshot: { status: 'failed', total: 1, completed: 0, results: {}, failed: ['0'], error: '鉴权失败' },
            });
            return;
          }
          task.emit?.({
            type: 'TASK_SNAPSHOT',
            taskId: task.id,
            snapshot: {
              status: 'completed',
              total: 1,
              completed: 1,
              unitTotal: task.units.length,
              unitCompleted: task.units.length,
              percent: 100,
              results: mode,
              failed: [],
            },
          });
        });
      }),
    };
  });

  vi.stubGlobal('browser', { runtime: { sendMessage, connect } });
  return { dom, document, tasks, controls, sendMessage };
}

function defaultTranslate(task: MockTaskRecord): Record<string, string> {
  const prefix = task.preference === '日语' ? '[JA]' : '[ZH]';
  return Object.fromEntries(task.units.map((u) => [u.id, `${prefix}${u.text}`]));
}

describe('dynamic SPA translation', () => {
  it('detects both appended DOM nodes and hidden-to-visible FAQ reveals without self-triggering', async () => {
    const { document, tasks } = setupHarness(
      '<html><body><main><p>Intro</p></main><div id="faq" style="display:none"><p>Hidden Answer</p></div></body></html>',
      'https://docs.dev/dynamic-1',
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 60 });
    await vi.waitFor(() => expect(document.querySelector('main p')?.textContent).toBe('[ZH]Intro'));
    expect(tasks).toHaveLength(1);

    // Reveal hidden FAQ AND append a new comment in the same window -> batched into 1 incremental task
    (document.getElementById('faq') as HTMLElement).style.display = 'block';
    const comment = document.createElement('p');
    comment.textContent = 'New Comment';
    document.body.append(comment);

    await vi.waitFor(() => {
      expect(document.querySelector('#faq p')?.textContent).toBe('[ZH]Hidden Answer');
      expect(comment.textContent).toBe('[ZH]New Comment');
    });
    expect(tasks).toHaveLength(2);
    expect(tasks[1]!.incremental).toBe(true);

    // Wait briefly to confirm our own DOM writes did NOT trigger a 3rd request
    await new Promise((r) => setTimeout(r, 60));
    expect(tasks).toHaveLength(2);
  });

  it('waits when initial screen is empty and auto-translates once SPA content renders', async () => {
    const { document, tasks } = setupHarness(
      '<html><body><div id="app"></div></body></html>',
      'https://spa.dev/loading',
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 60 });
    expect(pageStateInfo(document)).toEqual({ status: 'waiting', watching: true, incrementalRunning: false });
    expect(tasks).toHaveLength(0);

    const article = document.createElement('p');
    article.textContent = 'Loaded Article';
    document.getElementById('app')!.append(article);

    await vi.waitFor(() => expect(article.textContent).toBe('[ZH]Loaded Article'));
    expect(pageStatus(document)).toBe('translated');
    expect(tasks).toHaveLength(1);
  });

  it('keeps FAQ reveals that happen before the initial task ID arrives', async () => {
    const { document, sendMessage, tasks } = setupHarness(
      '<body><p>Body</p><p hidden>FAQ</p></body>',
      'https://spa.dev/task-start',
    );
    const start = sendMessage.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    sendMessage.mockImplementationOnce(async (message) => {
      await gate;
      return start(message);
    });
    const translating = translatePage(document, false, { debounceMs: 5, maxWaitMs: 15 });
    const faq = document.querySelector('[hidden]')!;
    faq.removeAttribute('hidden');
    await new Promise((resolve) => setTimeout(resolve, 30));
    release();
    await translating;
    await vi.waitFor(() => expect(faq.textContent).toBe('[ZH]FAQ'));
    expect(tasks.map((task) => task.units.map((unit) => unit.text))).toEqual([['Body'], ['FAQ']]);
  });

  it('stops an empty-page session when its first task cannot start', async () => {
    const { document, sendMessage } = setupHarness('<body></body>', 'https://spa.dev/empty-config');
    await translatePage(document, false, { debounceMs: 5, maxWaitMs: 15 });
    sendMessage.mockResolvedValueOnce({ ok: false });
    document.body.append('Loaded');
    await vi.waitFor(() => expect(pageStateInfo(document).watching).toBe(false));
    document.body.append('More content');
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(sendMessage).toHaveBeenCalledTimes(1);
  });

  it('revisits a node rewritten while its incremental translation is in flight', async () => {
    const { document, tasks } = setupHarness('<body><p>Body</p></body>', 'https://spa.dev/late-increment', {
      autoComplete: (task) => (task.id === 'task-2' ? 'manual' : defaultTranslate(task)),
    });
    await translatePage(document, false, { debounceMs: 5, maxWaitMs: 15 });
    const status = document.createElement('p');
    const node = document.createTextNode('Pending');
    status.append(node);
    document.body.append(status);
    await vi.waitFor(() => expect(tasks[1]?.emit).toBeDefined());
    const batch = tasks[1]!;
    node.data = 'Shipped';
    await new Promise((resolve) => setTimeout(resolve, 30));
    batch.emit!({
      type: 'TASK_SNAPSHOT',
      taskId: batch.id,
      snapshot: { status: 'completed', total: 1, completed: 1, results: defaultTranslate(batch), failed: [] },
    });
    await vi.waitFor(() => expect(node.data).toBe('[ZH]Shipped'));
    expect(tasks).toHaveLength(3);
  });

  it('queues mutations during first round, flushes after completion, and discards on first-round cancel', async () => {
    const { document, tasks } = setupHarness(
      '<html><body><p id="main">Main</p><div id="faq" hidden><p>FAQ</p></div></body></html>',
      'https://spa.dev/queue-complete',
      { autoComplete: (t) => (t.id === 'task-1' ? 'manual' : defaultTranslate(t)) },
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 10, maxWaitMs: 30 });
    await vi.waitFor(() => expect(tasks[0]?.emit).toBeDefined());

    // Open FAQ while initial translation is still running -> queued, not started yet
    document.getElementById('faq')!.removeAttribute('hidden');
    await new Promise((r) => setTimeout(r, 40));
    expect(tasks).toHaveLength(1);

    // Finish initial round -> queued FAQ automatically translates!
    tasks[0]!.emit!({
      type: 'TASK_SNAPSHOT',
      taskId: 'task-1',
      snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '[ZH]Main' }, failed: [] },
    });
    await vi.waitFor(() => expect(document.querySelector('#faq p')?.textContent).toBe('[ZH]FAQ'));
    expect(tasks).toHaveLength(2);

    // Now test cancel during first round discards queued FAQ and restores page
    const cancelRun = setupHarness(
      '<html><body><p id="main">Main</p><div id="faq" hidden><p>FAQ</p></div></body></html>',
      'https://spa.dev/queue-cancel',
      { autoComplete: () => 'manual' },
    );
    await translatePage(cancelRun.document, false, { preference: '中文', debounceMs: 10, maxWaitMs: 30 });
    await vi.waitFor(() => expect(cancelRun.tasks[0]?.emit).toBeDefined());
    cancelRun.document.getElementById('faq')!.removeAttribute('hidden');
    await new Promise((r) => setTimeout(r, 40));
    cancelRun.tasks[0]!.emit!({
      type: 'TASK_SNAPSHOT',
      taskId: 'task-1',
      snapshot: { status: 'cancelled', total: 1, completed: 0, results: {}, failed: [] },
    });
    await new Promise((r) => setTimeout(r, 40));
    expect(cancelRun.tasks).toHaveLength(1);
    expect(pageStateInfo(cancelRun.document).watching).toBe(false);
  });

  it('stops watching immediately on fatal failure during initial translation', async () => {
    const { document, tasks } = setupHarness('<html><body><p>Hello</p></body></html>', 'https://spa.dev/fatal', {
      autoComplete: () => 'failed',
    });
    await translatePage(document, false, { preference: '中文', debounceMs: 10, maxWaitMs: 30 });
    await vi.waitFor(() => expect(pageStateInfo(document).watching).toBe(false));

    const extra = document.createElement('p');
    extra.textContent = 'Should not fire';
    document.body.append(extra);
    await new Promise((r) => setTimeout(r, 50));
    expect(tasks).toHaveLength(1);
  });

  it('supports idle stopFollowUp and resumeFollowUp using the session-locked prompt', async () => {
    const { document, tasks } = setupHarness('<html><body><p>Body</p></body></html>', 'https://spa.dev/pause-resume');
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 50 });
    await vi.waitFor(() => expect(document.querySelector('p')?.textContent).toBe('[ZH]Body'));

    const stopped = stopFollowUp(document);
    expect(stopped).toEqual({ status: 'translated', watching: false, incrementalRunning: false });
    expect(document.querySelector('p')?.textContent).toBe('[ZH]Body');

    // New comment added while paused is NOT translated
    const c1 = document.createElement('p');
    c1.textContent = 'Paused Comment';
    document.body.append(c1);
    await new Promise((r) => setTimeout(r, 50));
    expect(tasks).toHaveLength(1);
    expect(c1.textContent).toBe('Paused Comment');

    // Resume follow-up: scans paused comment with original locked preference ('中文')
    const resumed = await resumeFollowUp(document);
    expect(resumed.watching).toBe(true);
    await vi.waitFor(() => expect(c1.textContent).toBe('[ZH]Paused Comment'));
    expect(tasks[1]!.preference).toBe('中文');
  });

  it('rejects stale translation when site rewrites the same text node in place', async () => {
    const { document, tasks } = setupHarness(
      '<html><body><p id="status">Pending</p></body></html>',
      'https://spa.dev/in-place-rewrite',
      { autoComplete: (t) => (t.id === 'task-1' ? 'manual' : defaultTranslate(t)) },
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => expect(tasks[0]?.emit).toBeDefined());

    // Site changes text node from "Pending" to "Shipped" before task-1 returns
    const statusText = document.getElementById('status')!.firstChild as Text;
    statusText.data = 'Shipped';

    // Stale result for "Pending" arrives late -> MUST NOT overwrite "Shipped"
    tasks[0]!.emit!({
      type: 'TASK_SNAPSHOT',
      taskId: 'task-1',
      snapshot: { status: 'completed', total: 1, completed: 1, results: { '0': '待发货' }, failed: [] },
    });

    await vi.waitFor(() => expect(statusText.data).toBe('[ZH]Shipped'));
    expect(statusText.data).not.toBe('待发货');
  });

  it('stops on hash/history route change, skips unchanged SPA sidebar on same prompt, retranslates on new prompt, and safely restores', async () => {
    const { dom, document, tasks } = setupHarness(
      '<html><body><nav>Sidebar</nav><main><p>Page A</p></main></body></html>',
      'https://spa.dev/page-a',
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => {
      expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');
      expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page A');
    });

    // Hash change immediately stops watching and resets state
    dom.window.location.hash = '#sec1';
    notifyPageUrlChanged(document.location.href);
    expect(pageStateInfo(document)).toEqual({ status: 'original', watching: false, incrementalRunning: false });

    // History route change to /page-b: main swaps to Page B while <nav> stays translated
    dom.window.history.pushState({}, '', '/page-b');
    document.querySelector('main p')!.textContent = 'Page B';

    // Same prompt -> skips already-translated <nav>, only translates Page B!
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page B'));
    expect(tasks[1]!.units.map((u) => u.text)).toEqual(['Page B']);
    expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');

    await translatePage(document);
    expect(document.querySelector('nav')?.textContent).toBe('Sidebar');
    await translatePage(document);
    expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');
    expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page B');
    expect(tasks).toHaveLength(2);

    // Switch route to /page-c and change prompt to Japanese -> <nav> restores & retranslates to Japanese!
    dom.window.history.pushState({}, '', '/page-c');
    notifyPageUrlChanged(document.location.href);
    document.querySelector('main p')!.textContent = 'Page C';
    await translatePage(document, false, { preference: '日语', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => {
      expect(document.querySelector('nav')?.textContent).toBe('[JA]Sidebar');
      expect(document.querySelector('main p')?.textContent).toBe('[JA]Page C');
    });

    // Site modifies <nav> text externally -> clicking restore reverts <main> but preserves site's new <nav> text
    (document.querySelector('nav')!.firstChild as Text).data = 'Updated By Site';
    await translatePage(document, false, { preference: '日语' });
    expect(document.querySelector('main p')?.textContent).toBe('Page C');
    expect(document.querySelector('nav')?.textContent).toBe('Updated By Site');
    expect(pageStateInfo(document).watching).toBe(false);
  });
});
