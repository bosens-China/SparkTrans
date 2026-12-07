import { useState } from 'react';
import { ProviderEditor } from './ProviderEditor';
import { ChatGPTBridgeCard } from '@/src/components/providers/ChatGPTBridgeCard';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { KeyIcon, PlusIcon, RefreshIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList, StatusDot } from '@/src/components/ui/list';
import { Switch } from '@/src/components/ui/switch';
import type { NotifyFn } from '@/src/components/ui/toast';
import { type Profile, type Settings } from '@/src/services/config';
import { type CatalogState } from '@/src/services/providers';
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
  onNotify: NotifyFn;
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
  const [pendingDelete, setPendingDelete] = useState<Profile | null>(null);
  const openEditor = (target: Profile) => setEditingProfile(target);
  if (editingProfile) {
    return (
      <ProviderEditor
        initialProfile={editingProfile}
        bridgeUrl={settings.bridgeUrl}
        isExisting={settings.profiles.some((p) => p.id === editingProfile.id)}
        catalog={catalog}
        saving={saving}
        onClose={() => setEditingProfile(null)}
        onSaveProfile={onSaveProfile}
        onNotify={onNotify}
      />
    );
  }

  const catalogDate = catalog.generatedAt ? new Date(catalog.generatedAt).toLocaleDateString('zh-CN') : '未知';
  const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);

  return (
    <div className="flex flex-col gap-5">
      <ChatGPTBridgeCard
        bridgeUrl={settings.bridgeUrl}
        chatgptWelcomeSeen={settings.chatgptWelcomeSeen}
        profiles={settings.profiles}
        activeProfile={activeProfile}
        saving={saving}
        key={settings.bridgeUrl}
        pairingKey={settings.bridgePairing?.url === settings.bridgeUrl ? settings.bridgePairing.key : ''}
        onSavePairing={onSavePairing}
        onActivate={onActivate}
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
        <Card className="flex flex-col items-center justify-center px-6 py-12 text-center">
          <div className="mb-4 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--text-muted)]">
            <KeyIcon className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text)]">尚未配置任何模型供应商</p>
          <p className="mt-2 mb-6 max-w-md text-xs leading-relaxed text-[var(--text-muted)]">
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
                      onClick={() => {
                        openEditor({ ...p, id: crypto.randomUUID(), name: `${p.name} 副本` });
                        onNotify(`已复制「${p.name}」的配置，修改后保存即可创建。`, 'info');
                      }}
                    >
                      复制
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={saving}
                      className="hover:text-rose-600"
                      onClick={() => setPendingDelete(p)}
                    >
                      删除
                    </Button>
                    <Switch
                      checked={isActive}
                      disabled={saving || isActive}
                      ariaLabel={`启用 ${p.name}`}
                      onCheckedChange={() =>
                        void onActivate(p.id).then((ok) => {
                          if (ok) onNotify(`已切换当前供应商为「${p.name}」。`, 'success');
                        })
                      }
                    />
                  </>
                }
              />
            );
          })}
        </SectionList>
      )}

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        onOpenChange={(open) => {
          if (!open) setPendingDelete(null);
        }}
        title="删除供应商配置"
        description={`确定删除供应商「${pendingDelete?.name ?? ''}」？`}
        confirmLabel="删除"
        onConfirm={() => {
          const target = pendingDelete;
          setPendingDelete(null);
          if (!target) return;
          void onRemove(target.id).then((ok) => {
            if (ok) onNotify(`已删除供应商「${target.name}」。`, 'success');
          });
        }}
      />
    </div>
  );
}
