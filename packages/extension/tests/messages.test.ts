import { afterEach, expect, it, vi } from 'vitest';
import { listenForMessage, sendTaskControl, subscribeTask } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';

afterEach(() => vi.unstubAllGlobals());

it('keeps the message channel open for handled requests and replies on failure', async () => {
  const addListener =
    vi.fn<(listener: (message: unknown, sender: unknown, reply: (value: unknown) => void) => unknown) => void>();
  vi.stubGlobal('browser', { runtime: { onMessage: { addListener } } });
  const success = Promise.resolve({ ok: true, id: 'task' });
  listenForMessage((message) => {
    if (message === 'start-task') return success;
    if (message === 'failed-task') {
      return Promise.reject(
        new Error(
          'A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received',
        ),
      );
    }
  });

  const listener = addListener.mock.calls[0]![0];
  const reply = vi.fn();
  expect(listener('unrelated', {}, reply)).toBeUndefined();
  expect(listener('start-task', {}, reply)).toBe(true);
  expect(listener('failed-task', {}, reply)).toBe(true);
  expect(reply).not.toHaveBeenCalled();
  await success;
  expect(reply.mock.calls).toEqual([
    [{ ok: true, id: 'task' }],
    [{ ok: false, error: '与翻译扩展的连接已断开，请刷新网页后重试。' }],
  ]);
});

it('treats a failed task-control response as a rejected request', async () => {
  const sendMessage = vi.fn().mockResolvedValue({ ok: false, error: '翻译后台已中断，请重新翻译。' });
  vi.stubGlobal('browser', { runtime: { sendMessage } });
  await expect(sendTaskControl('task-status', 'task')).rejects.toThrow('翻译后台已中断');
  expect(sendMessage).toHaveBeenCalledWith({ type: 'task-status', id: 'task' });
});

it('subscribes to task push events over Port, reconnects on transient disconnect, and closes on terminal state', async () => {
  type MsgHandler = (msg: unknown) => void;
  type DisconnectHandler = () => void;
  const ports: Array<{
    postMessage: ReturnType<typeof vi.fn>;
    disconnect: ReturnType<typeof vi.fn>;
    emitMessage: (msg: unknown) => void;
    emitDisconnect: () => void;
  }> = [];

  vi.stubGlobal('browser', {
    runtime: {
      connect: vi.fn(() => {
        const msgListeners: MsgHandler[] = [];
        const disconnectListeners: DisconnectHandler[] = [];
        const entry = {
          postMessage: vi.fn(),
          disconnect: vi.fn(),
          emitMessage: (msg: unknown) => msgListeners.forEach((fn) => fn(msg)),
          emitDisconnect: () => disconnectListeners.forEach((fn) => fn()),
        };
        ports.push(entry);
        return {
          name: 'sparktrans-task-stream',
          postMessage: entry.postMessage,
          disconnect: entry.disconnect,
          onMessage: { addListener: (fn: MsgHandler) => msgListeners.push(fn) },
          onDisconnect: { addListener: (fn: DisconnectHandler) => disconnectListeners.push(fn) },
        };
      }),
    },
  });

  const snapshots: TranslationProgress[] = [];
  const deltas: TaskDeltaEvent[] = [];
  const onReconnecting = vi.fn();

  vi.useFakeTimers();
  try {
    subscribeTask('t1', {
      onSnapshot: (s) => snapshots.push(s),
      onDelta: (d) => deltas.push(d),
      onReconnecting,
    });

    expect(ports).toHaveLength(1);
    expect(ports[0]!.postMessage).toHaveBeenCalledWith({ type: 'subscribe-task', id: 't1' });

    ports[0]!.emitMessage({
      type: 'TASK_SNAPSHOT',
      taskId: 't1',
      snapshot: { status: 'running', total: 1, completed: 0, results: {}, failed: [] },
    });
    expect(snapshots).toHaveLength(1);

    // Transient disconnect triggers bounded reconnect
    ports[0]!.emitDisconnect();
    expect(onReconnecting).toHaveBeenCalledOnce();
    await vi.advanceTimersByTimeAsync(1000);
    expect(ports).toHaveLength(2);
    expect(ports[1]!.postMessage).toHaveBeenCalledWith({ type: 'subscribe-task', id: 't1' });

    ports[1]!.emitMessage({
      type: 'TASK_DELTA',
      taskId: 't1',
      status: 'completed',
      total: 1,
      completed: 1,
      percent: 100,
      results: { '0': '你好' },
    });
    expect(deltas).toHaveLength(1);
    expect(ports[1]!.disconnect).toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
