import { createParser } from 'eventsource-parser';

export async function readSseData(
  body: ReadableStream<Uint8Array>,
  onData: (data: string) => void,
  isComplete: () => boolean,
  onActivity?: () => void,
): Promise<void> {
  const decoder = new TextDecoder();
  const parser = createParser({
    onEvent({ data }) {
      if (!isComplete()) onData(data);
    },
  });
  const reader = body.getReader();
  let reachedEnd = false;
  try {
    while (!isComplete()) {
      const { done, value } = await reader.read();
      if (done) {
        reachedEnd = true;
        // Some compatible servers close immediately after the final data line.
        parser.feed(decoder.decode() + '\n\n');
        break;
      }
      if (value.byteLength) onActivity?.();
      parser.feed(decoder.decode(value, { stream: true }));
    }
  } finally {
    if (!reachedEnd) void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
