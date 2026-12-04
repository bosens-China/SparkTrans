import { ChatOpenAI } from '@langchain/openai';
import type { Profile } from '@/src/services/config';
import { recordUsage } from '@/src/services/usage';
import { TIMINGS } from '@/src/shared/constants';
import type { TranslationMode, Unit, UsageSummary } from '@/src/shared/types';
import { normalizeBaseUrl } from '@/src/shared/urls';
import { translationMessages } from './prompt';

export { normalizeBaseUrl } from '@/src/shared/urls';
export { translationMessages, translationPrompt } from './prompt';

export function createModel(profile: Profile, streamUsage = true): ChatOpenAI {
  const anonymousFetch: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.delete('authorization');
    return fetch(input as string, { ...init, headers });
  };
  return new ChatOpenAI({
    model: profile.model,
    apiKey: profile.apiKey || 'local',
    ...(profile.temperature === null ? {} : { temperature: profile.temperature }),
    streamUsage,
    maxRetries: 0,
    configuration: { baseURL: normalizeBaseUrl(profile.baseUrl), ...(profile.apiKey ? {} : { fetch: anonymousFetch }) },
  });
}

export async function testConnection(profile: Profile): Promise<void> {
  const prompt = 'Reply with OK.';
  const result = await createModel(profile).invoke(prompt, {
    signal: AbortSignal.timeout(TIMINGS.testConnectionTimeoutMs),
  });
  const usage = result.usage_metadata;
  await recordUsage(
    profile.model,
    usage?.input_tokens ?? prompt.length,
    usage?.output_tokens ?? (typeof result.content === 'string' ? result.content.length : 0),
    !usage,
  ).catch(() => {});
}

export async function translateBatch(
  profile: Profile,
  mode: TranslationMode,
  userPrompt: string,
  units: Unit[],
  signal: AbortSignal,
  onText?: (text: string, delta: string) => void,
  onUsage?: (usage: UsageSummary) => void,
): Promise<string> {
  const messages = translationMessages(mode, userPrompt, units);
  const inputLength = messages.reduce((sum, message) => sum + message.content.length, 0);
  for (const includeUsage of [true, false]) {
    let content = '';
    let received = false;
    let completed = false;
    let usage: { input_tokens: number; output_tokens: number } | undefined;
    try {
      const stream = await createModel(profile, includeUsage).stream(messages, { signal });
      for await (const chunk of stream) {
        received = true;
        if (typeof chunk.content !== 'string') throw new Error('模型返回了不支持的内容格式。');
        content += chunk.content;
        if (chunk.usage_metadata) usage = chunk.usage_metadata;
        onText?.(content, chunk.content);
      }
      completed = true;
      return content;
    } catch (error) {
      if (
        !includeUsage ||
        received ||
        !(error instanceof Error) ||
        !/stream_options|include_usage/i.test(error.message)
      )
        throw error;
    } finally {
      if (received || completed || signal.aborted) {
        const summary: UsageSummary = {
          model: profile.model,
          input: usage?.input_tokens ?? inputLength,
          output: usage?.output_tokens ?? content.length,
          estimated: !usage,
        };
        onUsage?.(summary);
        await recordUsage(summary.model, summary.input, summary.output, summary.estimated).catch(() => {});
      }
    }
  }
  throw new Error('无法建立流式请求。');
}
