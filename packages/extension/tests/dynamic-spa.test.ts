import { setupHarness, defaultTranslate } from './spa-harness';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  notifyPageUrlChanged,
  pageStateInfo,
  pageStatus,
  resumeFollowUp,
  stopFollowUp,
  translatePage,
} from '@/src/dom/in-place';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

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

  it('ignores in-page anchors and tracking param cleanup, stops on real route changes, skips unchanged SPA sidebar on same prompt, retranslates on new prompt, and safely restores', async () => {
    const { dom, document, tasks } = setupHarness(
      '<html><body><nav>Sidebar</nav><main><p>Page A</p></main></body></html>',
      'https://spa.dev/page-a?utm_source=rss',
    );
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => {
      expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');
      expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page A');
    });

    // Site strips tracking params and user jumps to an in-page TOC anchor -> MUST keep watching and auto-translate!
    dom.window.history.replaceState({}, '', '/page-a#sec1');
    notifyPageUrlChanged(document.location.href);
    expect(pageStateInfo(document)).toEqual({ status: 'translated', watching: true, incrementalRunning: false });
    const afterAnchor = document.createElement('p');
    afterAnchor.textContent = 'Comment After Anchor';
    document.querySelector('main')!.append(afterAnchor);
    await vi.waitFor(() => expect(afterAnchor.textContent).toBe('[ZH]Comment After Anchor'));

    // Real SPA hash route (#/...) immediately stops watching and resets state
    dom.window.location.hash = '#/page-hash';
    notifyPageUrlChanged(document.location.href);
    expect(pageStateInfo(document)).toEqual({ status: 'original', watching: false, incrementalRunning: false });

    // Business query parameter change (?page=2) also stops watching
    dom.window.history.pushState({}, '', '/page-a?page=1');
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    expect(pageStateInfo(document).watching).toBe(true);
    dom.window.history.pushState({}, '', '/page-a?page=2');
    notifyPageUrlChanged(document.location.href);
    expect(pageStateInfo(document)).toEqual({ status: 'original', watching: false, incrementalRunning: false });

    // Hash-bang route (#!...) also stops watching
    dom.window.history.pushState({}, '', '/page-a#!/tab1');
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    expect(pageStateInfo(document).watching).toBe(true);
    dom.window.location.hash = '#!/tab2';
    notifyPageUrlChanged(document.location.href);
    expect(pageStateInfo(document)).toEqual({ status: 'original', watching: false, incrementalRunning: false });

    // History route change to /page-b: main swaps to Page B while <nav> stays translated
    dom.window.history.pushState({}, '', '/page-b');
    document.querySelector('main p')!.textContent = 'Page B';
    afterAnchor.remove();

    // Same prompt -> skips already-translated <nav>, only translates Page B!
    await translatePage(document, false, { preference: '中文', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page B'));
    expect(tasks.at(-1)!.units.map((u) => u.text)).toEqual(['Page B']);
    expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');

    await translatePage(document);
    expect(document.querySelector('nav')?.textContent).toBe('Sidebar');
    await translatePage(document);
    expect(document.querySelector('nav')?.textContent).toBe('[ZH]Sidebar');
    expect(document.querySelector('main p')?.textContent).toBe('[ZH]Page B');
    const tasksBeforePageC = tasks.length;

    // Switch route to /page-c and change prompt to Japanese -> <nav> restores & retranslates to Japanese!
    dom.window.history.pushState({}, '', '/page-c');
    notifyPageUrlChanged(document.location.href);
    document.querySelector('main p')!.textContent = 'Page C';
    await translatePage(document, false, { preference: '日语', debounceMs: 15, maxWaitMs: 40 });
    await vi.waitFor(() => {
      expect(document.querySelector('nav')?.textContent).toBe('[JA]Sidebar');
      expect(document.querySelector('main p')?.textContent).toBe('[JA]Page C');
    });
    expect(tasks).toHaveLength(tasksBeforePageC + 1);

    // Site modifies <nav> text externally -> clicking restore reverts <main> but preserves site's new <nav> text
    (document.querySelector('nav')!.firstChild as Text).data = 'Updated By Site';
    await translatePage(document, false, { preference: '日语' });
    expect(document.querySelector('main p')?.textContent).toBe('Page C');
    expect(document.querySelector('nav')?.textContent).toBe('Updated By Site');
    expect(pageStateInfo(document).watching).toBe(false);
  });
});

it('sends only visible summaries and translates newly revealed contents', async () => {
  const { document, tasks } = setupHarness(
    '<details><summary>Question</summary><summary>More</summary><p>Answer</p></details><div style="opacity:0"><p>Faded</p></div>',
    'https://docs.dev/reveal',
  );
  await translatePage(document, false, { preference: '中文', debounceMs: 10, maxWaitMs: 50 });
  await vi.waitFor(() => expect(document.querySelector('summary')?.textContent).toBe('[ZH]Question'));
  expect(tasks[0]!.units.map((unit) => unit.text)).toEqual(['Question']);
  document.querySelector('details')!.open = true;
  document.querySelector('div')!.style.opacity = '1';
  await vi.waitFor(() => expect(document.querySelector('div p')?.textContent).toBe('[ZH]Faded'));
  expect(
    tasks
      .slice(1)
      .flatMap((task) => task.units.map((unit) => unit.text))
      .sort(),
  ).toEqual(['Answer', 'Faded', 'More']);
});
