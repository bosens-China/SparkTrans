import { useRef, useState } from 'react';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { CollapsiblePanel } from '@/src/components/ui/collapsible';
import { Input } from '@/src/components/ui/fields';
import { Select } from '@/src/components/ui/select';
import { ArrowLeftIcon } from '@/src/components/ui/icons';
import type { NotifyFn } from '@/src/components/ui/toast';
import { requiredContextProfileSchema, type Profile } from '@/src/services/config';
import { findModel, type CatalogState } from '@/src/services/providers';
import { LIMITS } from '@/src/shared/constants';
import { normalizeBaseUrl } from '@/src/shared/urls';

export function ProviderEditor({
  initialProfile,
  bridgeUrl,
  isExisting,
  catalog,
  saving,
  onClose,
  onSaveProfile,
  onNotify,
}: {
  initialProfile: Profile;
  bridgeUrl: string;
  isExisting: boolean;
  catalog: CatalogState;
  saving: boolean;
  onClose: () => void;
  onSaveProfile: (profile: Profile) => Promise<boolean>;
  onNotify: NotifyFn;
}) {
  const [editingProfile, setEditingProfile] = useState<Profile>(initialProfile);
  const [testing, setTesting] = useState(false);
  const [modelLoading, setModelLoading] = useState(false);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [showKey, setShowKey] = useState(false);
  const modelRequest = useRef(0);
  const savedPlan = initialProfile.provider === BRIDGE_DEFAULTS.providerId ? initialProfile : undefined;
  const presets = [
    {
      id: BRIDGE_DEFAULTS.providerId,
      name: 'ChatGPT 套餐',
      baseUrl: savedPlan?.baseUrl ?? `${normalizeBaseUrl(bridgeUrl)}/v1`,
    },
    ...catalog.providers,
  ];

  const closeEditor = () => {
    modelRequest.current++;
    setModelLoading(false);
    setAvailableModels([]);
    onClose();
  };

  const updateField = <K extends keyof Profile>(key: K, value: Profile[K]) => {
    setEditingProfile((old) => (old ? { ...old, [key]: value } : old));
  };

  const chooseProvider = (providerId: string) => {
    if (providerId === editingProfile.provider) return;
    const provider = presets.find((item) => item.id === providerId);
    const plan = providerId === BRIDGE_DEFAULTS.providerId ? savedPlan : undefined;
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
            model: plan?.model ?? '',
            contextLength: plan?.contextLength,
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
      onNotify(`已获取 ${result.models?.length ?? 0} 个模型；如未自动填充，请确认上下文长度。`, 'success');
    } catch (error) {
      if (request === modelRequest.current) {
        onNotify(error instanceof Error ? error.message : '获取失败，请手动输入模型 ID。', 'error');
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
        maxConcurrency: '最大并发数须为不小于 1 的整数。',
        requestTimeout: '流式响应空闲超时须为 5–600 秒。',
      };
      onNotify(
        typeof field === 'string' && errors[field]
          ? errors[field]
          : '请填写配置名称、有效的 Base URL、模型 ID 及上下文长度。',
        'error',
      );
      return;
    }
    if (!(await onSaveProfile(parsed.data))) return;
    closeEditor();
    onNotify('供应商配置已保存并设为当前使用。', 'success');
  };

  const handleTest = async () => {
    if (!editingProfile) return;
    const parsed = requiredContextProfileSchema.safeParse({
      ...editingProfile,
      name: editingProfile.name.trim(),
      model: editingProfile.model.trim(),
    });
    if (!parsed.success) {
      onNotify('请先填写完整配置信息（包括上下文长度）后再测试连接。', 'error');
      return;
    }
    setTesting(true);
    try {
      const result = (await browser.runtime.sendMessage({ type: 'test-connection', profile: parsed.data })) as {
        ok: boolean;
        error?: string;
      };
      onNotify(
        result.ok ? '连接测试成功。' : `连接失败：${result.error ?? '未知错误'}`,
        result.ok ? 'success' : 'error',
      );
    } catch {
      onNotify('连接失败，请检查后台服务是否可用。', 'error');
    } finally {
      setTesting(false);
    }
  };

  {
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
            <div className="grid gap-2 text-xs font-medium text-[var(--text)]">
              <span>服务商预设</span>
              <Select
                ariaLabel="服务商"
                value={editingProfile.provider}
                onValueChange={chooseProvider}
                options={[
                  { value: 'custom', label: '自定义 OpenAI 兼容接口' },
                  ...presets.map((provider) => ({ value: provider.id, label: provider.name })),
                ]}
              />
            </div>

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

          <CollapsiblePanel title="高级参数（Temperature / 并发 / 超时）">
            <div className="grid gap-4 sm:grid-cols-3">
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
                  value={editingProfile.maxConcurrency}
                  onChange={(e) => updateField('maxConcurrency', Number(e.target.value))}
                />
              </label>
              <label className="grid gap-2 text-xs font-medium text-[var(--text)]">
                <span>流式响应空闲超时（秒）</span>
                <Input
                  type="number"
                  min={LIMITS.requestTimeoutMin}
                  max={LIMITS.requestTimeoutMax}
                  value={editingProfile.requestTimeout}
                  onChange={(e) => updateField('requestTimeout', Number(e.target.value))}
                />
              </label>
            </div>
          </CollapsiblePanel>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <Button disabled={testing || saving} onClick={() => void handleTest()}>
              {testing ? '测试中…' : '测试连接'}
            </Button>
            <div className="flex gap-2">
              <Button onClick={closeEditor}>取消</Button>
              <Button variant="primary" disabled={saving} onClick={() => void handleSave()}>
                {saving ? '保存中…' : '保存并使用'}
              </Button>
            </div>
          </div>
        </Card>
      </div>
    );
  }
}
