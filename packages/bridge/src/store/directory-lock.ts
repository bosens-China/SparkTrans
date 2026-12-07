import { mkdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { lock } from 'proper-lockfile';

export async function lockDataDirectory(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const canonical = await realpath(directory);
  try {
    // The lock is renewed while running and released on process exit.
    return await lock(canonical, { lockfilePath: join(canonical, '.bridge.lock'), stale: 60_000 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ELOCKED') {
      throw new Error('本机助手的数据目录已被占用，请使用已启动的助手或通过 --data-dir 指定另一个目录。');
    }
    throw error;
  }
}
