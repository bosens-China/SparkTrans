import { JSDOM } from 'jsdom';
import { vi } from 'vitest';
import type { Unit } from '@/src/shared/types';

export interface MockTaskRecord {
  id: string;
  units: Unit[];
  preference?: string;
  incremental?: boolean;
  force?: boolean;
  emit?: (event: unknown) => void;
  portMessages: unknown[];
}

export function setupHarness(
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

export function defaultTranslate(task: MockTaskRecord): Record<string, string> {
  const prefix = task.preference === '日语' ? '[JA]' : '[ZH]';
  return Object.fromEntries(task.units.map((u) => [u.id, `${prefix}${u.text}`]));
}
