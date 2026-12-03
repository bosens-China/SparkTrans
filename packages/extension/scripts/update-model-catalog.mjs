import { writeFile } from 'node:fs/promises';
import { generatedAt, providers } from '@opencode-ai/models/snapshot';

const selected = [
  { id: 'openai', name: 'OpenAI', url: 'https://api.openai.com/v1' },
  { id: 'deepseek', name: 'DeepSeek' },
  { id: 'openrouter', name: 'OpenRouter' },
  { id: 'siliconflow-cn', name: '硅基流动（中国）' },
  { id: 'volcengine', name: '火山方舟' },
  { id: 'lmstudio', name: 'LM Studio' },
];
const entries = selected.map(({ id, name, url }) => {
  const provider = providers[id];
  if (!provider) throw new Error(`Missing models.dev provider: ${id}`);
  const baseUrl = url ?? provider.api;
  if (!baseUrl) throw new Error(`Missing provider URL: ${id}`);
  const models = Object.values(provider.models)
    .filter(
      (model) =>
        model.status !== 'deprecated' &&
        model.status !== 'alpha' &&
        model.limit?.context > 0 &&
        model.modalities?.input?.includes('text') &&
        model.modalities?.output?.includes('text'),
    )
    .map((model) => ({ id: model.id, name: model.name, contextLength: model.limit.context }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return { id, name, baseUrl, models };
});
entries.push({ id: 'ollama', name: 'Ollama', baseUrl: 'http://127.0.0.1:11434/v1', models: [] });
await writeFile(
  'src/services/provider-catalog.json',
  JSON.stringify({ source: 'https://github.com/anomalyco/models.dev', generatedAt, providers: entries }) + '\n',
);
