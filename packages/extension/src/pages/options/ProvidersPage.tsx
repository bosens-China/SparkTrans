import { useRef, useState } from 'react';
import { ChatGPTBridgeCard } from '@/src/components/providers/ChatGPTBridgeCard';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { Input, Select } from '@/src/components/ui/fields';
import { ArrowLeftIcon, KeyIcon, PlusIcon, RefreshIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList, StatusDot } from '@/src/components/ui/list';
import { Switch } from '@/src/components/ui/switch';
import { requiredContextProfileSchema, type Profile, type Settings } from '@/src/services/config';
import { findModel, type CatalogState } from '@/src/services/providers';
import { LIMITS } from '@/src/shared/constants';

const blankProfile = (catalog: CatalogState): Profile => {
  const openai = catalog.providers.find((item) => item.id === 'openai');
  return {
    id: crypto.randomUUID(),
    name: '',
    provider: 'openai',
    baseUrl: openai?.baseUrl ?? 'https://api.openai.com/v1',
    apiKey: '',
    model: '',
    contextLength: undefined,
    temperature: LIMITS.defaultTemperature,
    maxConcurrency: LIMITS.defaultMaxConcurrency,
    requestTimeout: LIMITS.defaultRequestTimeout,
  };
};

interface ProvidersPageProps {
  settings: Settings;
  catalog: CatalogState;
  syncingCatalog: boolean;
  saving: boolean;
  onSyncCatalog: () => Promise<void>;
  onSaveProfile: (profile: Profile) => Promise<boolean>;
  onActivate: (id: string) => Promise<boolean>;
  onRemove: (id: string) => Promise<boolean>;
  onSavePairing: (url: string, key: string) => Promise<boolean>;
  onUpdateBridgeUrl: (url: string) => Promise<boolean>;
  onDismissChatGPTWelcome: () => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function ProvidersPage({
  settings,
  catalog,
  syncingCatalog,
  saving,
  onSyncCatalog,
  onSaveProfile,
  onActivate,
  onRemove,
  onSavePairing,
  onUpdateBridgeUrl,
  onDismissChatGPTWelcome,
  onNotify,
}: ProvidersPageProps) {
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [testing, setTesting] = useState(false);
  const [modelLoading, setModelLoading] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [showKey, setShowKey] = useState(false);
  const modelRequest = useRef(0);

  const openEditor = (target: Profile) => {
    modelRequest.current++;
    setModelLoading(false);
    setAvailableModels([]);
    setShowKey(false);
    setEditingProfile(target);
  };

  const closeEditor = () => {
    modelRequest.current++;
    setModelLoading(false);
    setAvailableModels([]);
    setEditingProfile(null);
  };

  const updateField = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    setEditingProfile((old) => (old ? { ...old, [key]: value } : old));
  };

  const chooseProvider = (providerId: string) => {
    const provider = catalog.providers.find((item) => item.id === providerId);
    modelRequest.current++;
    setModelLoading(false);
    setAvailableModels([]);
    setEditingProfile((old) =>
      old
        ? {
            ...old,
            provider: providerId,
            name: old.name || provider?.name || '',
            baseUrl: provider?.baseUrl ?? '',
            apiKey: '',
            model: '',
            contextLength: undefined,
          }
        : old,
    );
  };

  const chooseModel = (model: string) => {
    if (!editingProfile) return;
    const known = findModel(editingProfile.provider, model, catalog.providers);
    setEditingProfile((old) =>
      old
        ? {
            ...old,
            model,
            contextLength: known?.contextLength ?? old.contextLength,
          }
        : old,
    );
  };

  const loadModels = async () => {
    if (!editingProfile) return;
    const request = ++modelRequest.current;
    setModelLoading(true);
    try {
      const result = (await browser.runtime.sendMessage({
        type: 'list-models',
        provider: editingProfile.provider,
        baseUrl: editingProfile.baseUrl,
        apiKey: editingProfile.apiKey,
      })) as { ok: boolean; models?: string[]; error?: string };
      if (request !== modelRequest.current) return;
      if (!result.ok) throw new Error(result.error || '获取模型失败。');
      setAvailableModels(result.models ?? []);
      onNotify(`已获取 ${result.models?.length ?? 0} 个模型；如未自动填充，请确认上下文长度。`);
    } catch (error) {
      if (request === modelRequest.current) {
        onNotify(error instanceof Error ? error.message : '获取失败，请手动输入模型 ID。');
      }
    } finally {
      if (request === modelRequest.current) setModelLoading(false);
    }
  };

  const handleSave = async () => {
    if (!editingProfile) return;
    const parsed = requiredContextProfileSchema.safeParse({
      ...editingProfile,
      name: editingProfile.name.trim(),
      model: editingProfile.model.trim(),
    });
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[0];
      const errors: Record<string, string> = {
        contextLength: '必须填写有效的上下文长度（至少 256 Token），否则会影响整篇与分段切分预算。',
        temperature: 'Temperature 须为 0–2，或留空使用模型默认值。',
        maxConcurrency: '最大并发数须为 1–8。',
        requestTimeout: '单块超时须为 5–600 秒。',
      };
      onNotify(
        typeof field === 'string' && errors[field]
          ? errors[field]
          : '请填写配置名称、有效的 Base URL、模型 ID 及上下文长度。',
      );
      return;
    }
    if (!(await onSaveProfile(parsed.data))) return;
    closeEditor();
    onNotify('供应商配置已保存并设为当前使用。');
  };

  const handleTest = async () => {
    if (!editingProfile) return;
    const parsed = requiredContextProfileSchema.safeParse({
      ...editingProfile,
      name: editingProfile.name.trim(),
      model: editingProfile.model.trim(),
    });
    if (!parsed.success) {
      onNotify('请先填写完整配置信息（包括上下文长度）后再测试连接。');
      return;
    }
    setTesting(true);
    try {
      const result = (await browser.runtime.sendMessage({ type: 'test-connection', profile: parsed.data })) as {
        ok: boolean;
        error?: string;
      };
      onNotify(result.ok ? '连接测试成功。' : `连接失败：${result.error ?? '未知错误'}`);
    } catch {
      onNotify('连接失败，请检查后台服务是否可用。');
    } finally {
      setTesting(false);
    }
  };

  if (editingProfile) {
    const isExisting = settings.profiles.some((p) => p.id === editingProfile.id);
    const catalogModels =
      catalog.providers.find((item) => item.id === editingProfile.provider)?.models.map((m) => m.id) ?? [];
    const modelOptions = [...new Set([...availableModels, ...catalogModels])];

    return (
      <div className="flex flex-col gap-5">
        <div className="flex items-center justify-between">
          <Button variant="ghost" size="sm" onClick={closeEditor}>
            <ArrowLeftIcon className="h-3.5 w-3.5" />
            返回供应商列表
          </Button>
          <span className="text-xs text-[var(--text-muted)]">{isExisting ? '编辑供应商' : '新增供应商'}</span>
        </div>

        <Card className="flex flex-col gap-5">
          <div className="grid gap-5 sm:grid-cols-2">
            <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
              <span>服务商预设</span>
              <Select
                aria-label="服务商"
                value={editingProfile.provider}
                onChange={(e) => chooseProvider(e.target.value)}
              >
                <option value="custom">自定义 OpenAI 兼容接口</option>
                {catalog.providers.map((provider) => (
                  <option key={provider.id} value={provider.id}>
                    {provider.name}
                  </option>
                ))}
              </Select>
            </label>

            <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
              <span>配置名称</span>
              <Input
                aria-label="名称"
                placeholder="例如：DeepSeek 翻译"
                value={editingProfile.name}
                onChange={(e) => updateField('name', e.target.value)}
              />
            </label>

            <label className="grid gap-2 text-xs font-medium text-[var(--text)] sm:col-span-2">
              <span>Base URL</span>
              <Input
                type="url"
                aria-label="Base URL"
                value={editingProfile.baseUrl}
                onChange={(e) => {
                  modelRequest.current++;
                  setModelLoading(false);
                  setAvailableModels([]);
                  setEditingProfile((old) =>
                    old ? { ...old, baseUrl: e.target.value, provider: 'custom', contextLength: undefined } : old,
                  );
                }}
              />
            </label>

            <label className="grid gap-2 text-xs font-medium text-[var(--text)] sm:col-span-2">
              <span>API Key（本地模型可留空）</span>
              <div className="flex gap-2">
                <Input
                  type={showKey ? 'text' : 'password'}
                  aria-label="API Key"
                  value={editingProfile.apiKey}
                  onChange={(e) => updateField('apiKey', e.target.value)}
                />
                <Button className="shrink-0" onClick={() => setShowKey(!showKey)}>
                  {showKey ? '隐藏' : '显示'}
                </Button>
              </div>
            </label>

            <div className="grid gap-2 sm:col-span-2">
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>模型 ID</span>
                <div className="flex gap-2">
                  <Input
                    list="provider-models"
                    aria-label="模型 ID"
                    placeholder="选择或输入模型 ID"
                    value={editingProfile.model}
                    onChange={(e) => chooseModel(e.target.value)}
                  />
                  <Button className="shrink-0" disabled={modelLoading} onClick={() => void loadModels()}>
                    {modelLoading ? '获取中…' : '获取可用模型'}
                  </Button>
                </div>
              </label>
              <datalist id="provider-models">
                {modelOptions.map((id) => (
                  <option key={id} value={id} />
                ))}
              </datalist>
            </div>

            <div className="grid gap-2 sm:col-span-2">
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>上下文长度（Token，必填）</span>
                <Input
                  type="number"
                  aria-label="上下文长度（Token）"
                  placeholder="例如：128000"
                  min={LIMITS.contextLengthMin}
                  max={LIMITS.contextLengthMax}
                  value={editingProfile.contextLength ?? ''}
                  onChange={(e) => updateField('contextLength', e.target.value ? Number(e.target.value) : undefined)}
                />
              </label>
              <p className="pt-0.5 text-[11px] leading-relaxed text-[var(--text-muted)]">
                决定单次整篇直译与超限分段切分（预算上限为上下文的一半）。已知模型自动填充参考值；自定义或本地模型请务必填写实际支持的上下文长度。
              </p>
            </div>
          </div>

          <details className="rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 px-4 py-3">
            <summary className="cursor-pointer text-xs font-medium text-[var(--text-muted)] select-none">
              高级参数（Temperature / 并发 / 超时）
            </summary>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>Temperature</span>
                <Input
                  type="number"
                  min={LIMITS.temperatureMin}
                  max={LIMITS.temperatureMax}
                  step="0.1"
                  placeholder="默认"
                  value={editingProfile.temperature ?? ''}
                  onChange={(e) => updateField('temperature', e.target.value ? Number(e.target.value) : null)}
                />
              </label>
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>最大并发数</span>
                <Input
                  type="number"
                  min={LIMITS.maxConcurrencyMin}
                  max={LIMITS.maxConcurrencyMax}
                  value={editingProfile.maxConcurrency}
                  onChange={(e) => updateField('maxConcurrency', Number(e.target.value))}
                />
              </label>
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>单批超时（秒）</span>
                <Input
                  type="number"
                  min={LIMITS.requestTimeoutMin}
                  max={LIMITS.requestTimeoutMax}
                  value={editingProfile.requestTimeout}
                  onChange={(e) => updateField('requestTimeout', Number(e.target.value))}
                />
              </label>
            </div>
          </details>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button disabled={testing || saving} onClick={() => void handleTest()}>
              {testing ? '测试中…' : '测试连接'}
            </Button>
            <div className="flex gap-2">
              <Button onClick={closeEditor}>取消</Button>
              <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
                保存并使用
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }

  const catalogDate = catalog.generatedAt ? new Date(catalog.generatedAt).toLocaleDateString('zh-CN') : '未知';
  const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);

  return (
    <div className="flex flex-col gap-5">
      <ChatGPTBridgeCard
        bridgeUrl={settings.bridgeUrl}
        chatgptWelcomeSeen={settings.chatgptWelcomeSeen}
        activeProfile={activeProfile}
        saving={saving}
        key={settings.bridgeUrl}
        pairingKey={settings.bridgePairing?.url === settings.bridgeUrl ? settings.bridgePairing.key : ''}
        onSavePairing={onSavePairing}
        onUpdateBridgeUrl={onUpdateBridgeUrl}
        onDismissWelcome={onDismissChatGPTWelcome}
        onSaveProfile={onSaveProfile}
        onNotify={onNotify}
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--text-muted)]">
          管理 OpenAI 兼容模型配置，翻译内容与 API Key 仅存储在本地并直接发往所选服务商。
        </p>
        <Button
          variant="primary"
          size="sm"
          className="shrink-0 whitespace-nowrap"
          onClick={() => openEditor(blankProfile(catalog))}
        >
          <PlusIcon className="h-3.5 w-3.5" />
          新增供应商
        </Button>
      </div>

      {/* 每日自动同步的模型目录状态条 */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 px-3.5 py-2 text-xs text-[var(--text-muted)]">
        <span>
          模型目录：{catalog.source === 'remote' ? '已同步在线最新目录' : '内置离线快照'}（更新于 {catalogDate}
          ，每天自动更新）
        </span>
        <Button size="xs" variant="ghost" disabled={syncingCatalog} onClick={() => void onSyncCatalog()}>
          <RefreshIcon className="h-3 w-3" />
          {syncingCatalog ? '同步中…' : '同步目录'}
        </Button>
      </div>

      {settings.profiles.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-10 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--text-muted)]">
            <KeyIcon className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text)]">尚未配置任何模型供应商</p>
          <p className="mt-1 mb-5 text-xs text-[var(--text-muted)]">
            添加一个 OpenAI、DeepSeek、OpenRouter 或本地 Ollama/LM Studio 模型即可开始翻译。
          </p>
          <Button variant="primary" size="sm" onClick={() => openEditor(blankProfile(catalog))}>
            <PlusIcon className="h-3.5 w-3.5" />
            新增供应商
          </Button>
        </Card>
      ) : (
        <SectionList>
          {settings.profiles.map((p) => {
            const isActive = p.id === settings.activeProfileId;
            const missingContext = !p.contextLength || p.contextLength < LIMITS.contextLengthMin;
            return (
              <ListRow
                key={p.id}
                className="profile"
                icon={<KeyIcon className="h-4 w-4" />}
                title={
                  <>
                    <span>{p.name}</span>
                    {isActive && <Badge variant="success">当前使用</Badge>}
                    {missingContext && <Badge variant="danger">缺少上下文</Badge>}
                  </>
                }
                description={
                  <>
                    <StatusDot color={missingContext ? 'red' : isActive ? 'green' : 'gray'} />
                    <span className="truncate">
                      {p.model} ·{' '}
                      {p.contextLength ? `${p.contextLength.toLocaleString()} Token 上下文` : '请编辑填写上下文长度'}
                    </span>
                  </>
                }
                right={
                  <>
                    <Button size="xs" variant="ghost" onClick={() => openEditor(p)}>
                      编辑
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() => openEditor({ ...p, id: crypto.randomUUID(), name: `${p.name} 副本` })}
                    >
                      复制
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving}
                      className="hover:text-rose-600"
                      onClick={() => {
                        if (confirm('确定删除此供应商配置？')) void onRemove(p.id);
                      }}
                    >
                      删除
                    </Button>
                    <Switch
                      checked={isActive}
                      disabled={saving || isActive}
                      ariaLabel={`启用 ${p.name}`}
                      onCheckedChange={() => void onActivate(p.id)}
                    />
                  </>
                }
              />
            );
          })}
        </SectionList>
      )}
    </div>
  );
}
