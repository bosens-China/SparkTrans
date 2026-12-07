import {
  cancelTask,
  getTask,
  getTaskEvent,
  onTaskEvent,
  retryTask,
  startTask,
  startTaskSchema,
} from '@/src/core/tasks';
import { settingsSchema } from '@/src/services/config';
import { EXPIRED_TASK_RESPONSE } from '@/src/shared/messages';

export default defineUnlistedScript(() => {
  onTaskEvent((event) => {
    self.postMessage({ type: 'task-event', event });
  });

  self.addEventListener('message', (event: MessageEvent) => {
    const { requestId, type, input, settings, id } = event.data;
    void (async () => {
      if (type === 'start-task')
        return { ok: true, id: await startTask(startTaskSchema.parse(input), settingsSchema.parse(settings)) };
      if (type === 'retry-task' && typeof id === 'string') {
        if (!getTask(id)) return EXPIRED_TASK_RESPONSE;
        await retryTask(id, settingsSchema.parse(settings));
        return { ok: true };
      }
      if (type === 'task-status' && typeof id === 'string') return getTaskEvent(id) ?? null;
      if (type === 'cancel-task' && typeof id === 'string') return cancelTask(id);
      throw new Error('未知任务操作。');
    })()
      .then((result) => self.postMessage({ requestId, result }))
      .catch((error: unknown) =>
        self.postMessage({ requestId, error: error instanceof Error ? error.message : '任务操作失败。' }),
      );
  });
});
