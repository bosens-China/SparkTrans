import { BridgePairingForm } from './BridgePairingForm';
import { ChatGPTAccountList } from './ChatGPTAccountList';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BRIDGE_DEFAULTS, type ChatGPTAccountSummary, type ChatGPTStatusData } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { Input, Select } from '@/src/components/ui/fields';
import { RefreshIcon, ShieldIcon, SparkIcon } from '@/src/components/ui/icons';
import { StatusDot } from '@/src/components/ui/list';
import type { NotifyFn } from '@/src/components/ui/toast';
import {
  BridgePairingRequired,
  activateChatGPTAccount,
  deleteChatGPTAccount,
  exchangeBridgePairingCode,
  getBridgeHealth,
  getChatGPTStatus,
  listChatGPTModels,
  signOutChatGPTAccount,
  startChatGPTAuth,
} from '@/src/services/bridge';
import type { Profile } from '@/src/services/config';
import { LIMITS } from '@/src/shared/constants';
import { isLocalBridgeUrl, normalizeBaseUrl } from '@/src/shared/urls';

const DEFAULT_CHATGPT_CONTEXT_LENGTH = 128_000;
const AUTH_POLL_INTERVAL_MS = 1500;
const AUTH_POLL_TIMEOUT_MS = 180_000;

async function tryActivateBridgeProfile(options: {
  bridgeUrl: string;
  pairingKey: string;
  status: ChatGPTStatusData;
  existing: Profile | undefined;
  activeProfile: Profile | undefined;
  onActivate: (id: string) => Promise<boolean>;
  onSaveProfile: (profile: Profile) => Promise<boolean>;
}): Promise<boolean> {
  const { bridgeUrl, pairingKey, status, existing, activeProfile, onActivate, onSaveProfile } = options;
  const nextBaseUrl = `${normalizeBaseUrl(bridgeUrl)}/v1`;
  const readyAccount = status.accounts.find((item) => item.active && item.signedIn && item.planUsageEnabled);
  if (!readyAccount) return false;

  const modelResult = await listChatGPTModels(bridgeUrl, readyAccount.clientId, pairingKey);
  if (existing && modelResult.models.some((model) => model.slug === existing.model)) {
    return activeProfile?.id === existing.id || onActivate(existing.id);
  }

  const firstModel = modelResult.models[0];
  if (!firstModel) return false;

  return onSaveProfile({
    id: existing?.id ?? `chatgpt-bridge:${nextBaseUrl}`,
    name: 'ChatGPT 套餐',
    provider: BRIDGE_DEFAULTS.providerId,
    baseUrl: nextBaseUrl,
    apiKey: '',
    model: firstModel.slug,
    contextLength: firstModel.contextLength ?? DEFAULT_CHATGPT_CONTEXT_LENGTH,
    temperature: null,
    maxConcurrency: LIMITS.defaultMaxConcurrency,
    requestTimeout: LIMITS.defaultRequestTimeout,
  });
}

interface ChatGPTBridgeCardProps {
  bridgeUrl: string;
  pairingKey: string;
  onSavePairing: (url: string, key: string) => Promise<boolean>;
  chatgptWelcomeSeen: boolean;
  profiles: Profile[];
  activeProfile: Profile | undefined;
  saving: boolean;
  onActivate: (id: string) => Promise<boolean>;
  onUpdateBridgeUrl: (url: string) => Promise<boolean>;
  onDismissWelcome: () => Promise<boolean>;
  onSaveProfile: (profile: Profile) => Promise<boolean>;
  onNotify: NotifyFn;
}

export function ChatGPTBridgeCard({
  bridgeUrl,
  pairingKey,
  onSavePairing,
  chatgptWelcomeSeen,
  profiles,
  activeProfile,
  saving,
  onActivate,
  onUpdateBridgeUrl,
  onDismissWelcome,
  onSaveProfile,
  onNotify,
}: ChatGPTBridgeCardProps) {
  const nextBaseUrl = `${normalizeBaseUrl(bridgeUrl)}/v1`;
  const bridgeProfile = profiles.find((p) => p.provider === BRIDGE_DEFAULTS.providerId && p.baseUrl === nextBaseUrl);
  const queryClient = useQueryClient();
  const [pairingDraft, setPairingDraft] = useState('');
  const [authPending, setAuthPending] = useState(false);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const [selectedSlugOverride, setSelectedSlugOverride] = useState<string | null>(null);
  const [contextLengthOverride, setContextLengthOverride] = useState<number | null>(null);
  const authStartSavedAtRef = useRef<string | undefined>(undefined);
  const authTimeoutRef = useRef<number | null>(null);

  const clearAuthTimeout = () => {
    if (authTimeoutRef.current !== null) {
      window.clearTimeout(authTimeoutRef.current);
      authTimeoutRef.current = null;
    }
  };

  useEffect(() => clearAuthTimeout, []);

  const healthQuery = useQuery({
    queryKey: ['bridge', 'health', bridgeUrl],
    queryFn: () => getBridgeHealth(bridgeUrl),
  });

  const online = healthQuery.isSuccess;
  const checking = healthQuery.isFetching;

  const statusQuery = useQuery({
    queryKey: ['bridge', 'status', bridgeUrl],
    queryFn: () => getChatGPTStatus(bridgeUrl, pairingKey),
    enabled: Boolean(healthQuery.data?.pairingRequired && pairingKey),
    refetchInterval: authPending ? AUTH_POLL_INTERVAL_MS : false,
  });

  const status = statusQuery.data ?? null;
  const activeAccount = status?.accounts.find((item) => item.active);

  const modelsQuery = useQuery({
    queryKey: ['bridge', 'models', bridgeUrl, activeAccount?.clientId],
    queryFn: () => listChatGPTModels(bridgeUrl, activeAccount?.clientId, pairingKey),
    enabled: Boolean(online && activeAccount?.signedIn && activeAccount?.planUsageEnabled),
  });

  useEffect(() => {
    if (!authPending || !status) return;
    const nextActive = status.accounts.find((item) => item.active);
    const completed =
      !status.hasPendingAuth && nextActive?.signedIn && nextActive.savedAt !== authStartSavedAtRef.current;
    if (!completed) return;

    clearAuthTimeout();
    queueMicrotask(() => {
      setAuthPending(false);
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      if (!nextActive.planUsageEnabled) {
        onNotify('已完成登录，但未勾选套餐使用权限，请点击“重新授权”。', 'error');
        return;
      }
      const label = nextActive.email || nextActive.label;
      if (!bridgeProfile || activeProfile?.id !== bridgeProfile.id) {
        void tryActivateBridgeProfile({
          bridgeUrl,
          pairingKey,
          status,
          existing: bridgeProfile,
          activeProfile,
          onActivate,
          onSaveProfile,
        })
          .then((switched) => {
            onNotify(
              switched
                ? `ChatGPT 登录成功（${label}），已自动切换默认翻译模型为 ChatGPT 套餐。`
                : `ChatGPT 登录成功：${label}`,
              'success',
            );
          })
          .catch(() => {
            onNotify(`ChatGPT 登录成功：${label}`, 'success');
          });
      } else {
        onNotify(`ChatGPT 登录成功：${label}`, 'success');
      }
    });
  }, [
    activeProfile,
    authPending,
    bridgeUrl,
    onActivate,
    onNotify,
    onSaveProfile,
    pairingKey,
    bridgeProfile,
    queryClient,
    status,
  ]);

  const startAuthMutation = useMutation({
    mutationFn: (options: { clientId?: string; forceConsent?: boolean }) =>
      startChatGPTAuth(bridgeUrl, options, pairingKey),
    onSuccess: async (result) => {
      authStartSavedAtRef.current = activeAccount?.savedAt;
      setAuthPending(true);
      clearAuthTimeout();
      authTimeoutRef.current = window.setTimeout(() => {
        setAuthPending(false);
        onNotify('登录等待超时，如已完成授权请点击“重新检测”。', 'error');
      }, AUTH_POLL_TIMEOUT_MS);
      await browser.tabs.create({ url: result.authorizeUrl });
      onNotify('已打开 ChatGPT 授权页面，请在浏览器中完成登录并同意权限。', 'info');
    },
    onError: (error) => {
      setAuthPending(false);
      onNotify(error instanceof Error ? error.message : '无法发起 ChatGPT 登录。', 'error');
    },
  });

  const pairMutation = useMutation({
    mutationFn: async () => {
      const code = pairingDraft.trim();
      const { pairingKey: key } = await exchangeBridgePairingCode(bridgeUrl, code);
      if (!(await onSavePairing(bridgeUrl, key))) return;
      setPairingDraft('');
      const pairedStatus = await getChatGPTStatus(bridgeUrl, key);
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], pairedStatus);
      await queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      const switched = await tryActivateBridgeProfile({
        bridgeUrl,
        pairingKey: key,
        status: pairedStatus,
        existing: bridgeProfile,
        activeProfile,
        onActivate,
        onSaveProfile,
      }).catch(() => false);
      onNotify(switched ? '本地助手已连接，已自动切换默认翻译模型为 ChatGPT 套餐。' : '本地助手已连接。', 'success');
    },
    onError: (error) => onNotify(error instanceof Error ? error.message : '配对失败。', 'error'),
  });

  const activateMutation = useMutation({
    mutationFn: (clientId: string) => activateChatGPTAccount(bridgeUrl, clientId, pairingKey),
    onSuccess: (nextStatus, clientId) => {
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], nextStatus);
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      const nextActive = nextStatus.accounts.find((item) => item.active);
      onNotify(`已切换 ChatGPT 账号：${nextActive?.email || nextActive?.label || clientId}`, 'success');
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '切换账号失败。', 'error');
    },
  });

  const signOutMutation = useMutation({
    mutationFn: (account: ChatGPTAccountSummary) => signOutChatGPTAccount(bridgeUrl, account.clientId, pairingKey),
    onSuccess: async (result) => {
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      await queryClient.invalidateQueries({ queryKey: ['bridge'] });
      onNotify(
        result.revokedRemotely
          ? '已退出登录并吊销远端会话。'
          : '已清除本机登录令牌（未能确认远端吊销，可在 ChatGPT 设置中断开连接）。',
        'success',
      );
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '退出登录失败。', 'error');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (account: ChatGPTAccountSummary) => deleteChatGPTAccount(bridgeUrl, account.clientId, pairingKey),
    onSuccess: (nextStatus) => {
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], nextStatus);
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      onNotify('已删除该 ChatGPT 账号记录。', 'success');
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '删除账号失败。', 'error');
    },
  });

  const models = modelsQuery.data?.models ?? [];
  const activeBridgeModel = activeProfile?.provider === BRIDGE_DEFAULTS.providerId ? activeProfile.model : undefined;
  const preferredModel =
    (activeBridgeModel ? models.find((m) => m.slug === activeBridgeModel) : undefined) ?? models[0];
  const selectedSlug =
    selectedSlugOverride && models.some((m) => m.slug === selectedSlugOverride)
      ? selectedSlugOverride
      : (preferredModel?.slug ?? '');
  const selectedModelItem = models.find((m) => m.slug === selectedSlug);
  const contextLength = contextLengthOverride ?? selectedModelItem?.contextLength ?? DEFAULT_CHATGPT_CONTEXT_LENGTH;

  const draftUrl = editedUrl ?? bridgeUrl;
  const needsPairing =
    online &&
    Boolean(healthQuery.data?.pairingRequired) &&
    (!pairingKey || statusQuery.error instanceof BridgePairingRequired);
  const isUsingChatGPTPlan = activeProfile?.provider === BRIDGE_DEFAULTS.providerId;
  const showWelcomeBanner =
    online && Boolean(activeAccount?.signedIn && activeAccount?.planUsageEnabled) && !chatgptWelcomeSeen;
  const mutatingClient = activateMutation.isPending || signOutMutation.isPending || deleteMutation.isPending;

  const handleApplyModel = async () => {
    const slug = selectedSlug.trim();
    if (!slug) {
      onNotify('请先选择一个 ChatGPT 模型。', 'error');
      return;
    }
    if (!Number.isInteger(contextLength) || contextLength < LIMITS.contextLengthMin) {
      onNotify('请填写有效的上下文长度（至少 256 Token）。', 'error');
      return;
    }
    const saved = await onSaveProfile({
      id: bridgeProfile?.id ?? `chatgpt-bridge:${nextBaseUrl}`,
      name: 'ChatGPT 套餐',
      provider: BRIDGE_DEFAULTS.providerId,
      baseUrl: nextBaseUrl,
      apiKey: '',
      model: slug,
      contextLength,
      temperature: null,
      maxConcurrency: LIMITS.defaultMaxConcurrency,
      requestTimeout: LIMITS.defaultRequestTimeout,
    });
    if (saved) onNotify(`已将 ${slug}（通过 ChatGPT 套餐）设为当前翻译模型。`, 'success');
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText('npx sparktrans-bridge');
      onNotify('已复制命令：npx sparktrans-bridge', 'success');
    } catch {
      onNotify('请手动在终端运行：npx sparktrans-bridge', 'info');
    }
  };

  const handleSaveBridgeUrl = async () => {
    try {
      const normalized = normalizeBaseUrl(draftUrl);
      if (!isLocalBridgeUrl(normalized)) {
        throw new Error('无效协议');
      }
      if (!(await onUpdateBridgeUrl(normalized))) return;
      setEditedUrl(null);
      onNotify('已更新本地助手地址。', 'success');
    } catch {
      onNotify('请输入有效的本地助手地址（如 http://127.0.0.1:17455）。', 'error');
    }
  };

  const handleRecheck = async () => {
    const healthResult = await healthQuery.refetch();
    if (!healthResult.isSuccess) {
      onNotify('未检测到本地助手，请确认已在终端运行 npx sparktrans-bridge。', 'error');
      return;
    }
    if (!healthResult.data?.pairingRequired) {
      onNotify('检测到旧版助手，请升级本地助手以启用安全配对。', 'error');
      return;
    }
    if (!pairingKey) {
      onNotify('已检测到本地助手，请输入 8 位配对码完成连接。', 'info');
      return;
    }
    const statusResult = await statusQuery.refetch();
    if (statusResult.error instanceof BridgePairingRequired) {
      onNotify('已检测到本地助手，请输入 8 位配对码完成连接。', 'info');
      return;
    }
    if (statusResult.isError) {
      onNotify(statusResult.error instanceof Error ? statusResult.error.message : '读取本地助手状态失败。', 'error');
      return;
    }
    void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
    onNotify('本地助手连接正常，状态已刷新。', 'success');
  };

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
            <SparkIcon className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold text-[var(--text)]">使用 ChatGPT 套餐（可选本地助手）</span>
          <Badge variant={online && !needsPairing ? 'success' : needsPairing ? 'warning' : 'neutral'}>
            <StatusDot color={online && !needsPairing ? 'green' : needsPairing ? 'amber' : 'gray'} />
            <span className="ml-1">
              {checking ? '检测中…' : !online ? '未启动（可选）' : needsPairing ? '待配对' : '本地助手已连接'}
            </span>
          </Badge>
        </div>
        <Button size="xs" variant="ghost" disabled={checking} onClick={() => void handleRecheck()}>
          <RefreshIcon className="h-3 w-3" />
          重新检测
        </Button>
      </div>

      {!online ? (
        <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-xs text-[var(--text-muted)]">
          <p className="leading-relaxed">
            不启动本地助手也可正常在下方配置 API Key 使用。如需直接登录 ChatGPT
            账号使用会员订阅额度，请在本机终端运行以下命令后点击“重新检测”：
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-[12px] text-[var(--text)]">
            <code>npx sparktrans-bridge</code>
            <Button size="xs" variant="ghost" onClick={() => void handleCopyCommand()}>
              复制命令
            </Button>
          </div>
        </div>
      ) : !healthQuery.data?.pairingRequired ? (
        <p className="text-xs">请升级本地助手以启用安全配对。</p>
      ) : needsPairing ? (
        <BridgePairingForm
          value={pairingDraft}
          onChange={setPairingDraft}
          pending={pairMutation.isPending}
          onPair={() => pairMutation.mutate()}
        />
      ) : statusQuery.isError ? (
        <p className="text-xs">{statusQuery.error.message}</p>
      ) : (
        <div className="flex flex-col gap-3.5">
          {showWelcomeBanner && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-emerald-200 bg-emerald-50/80 px-3.5 py-2.5 text-xs text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/30 dark:text-emerald-200">
              <div className="space-y-0.5">
                <div className="font-medium">正在使用你的 ChatGPT 套餐</div>
                <div className="text-[11px] opacity-90">
                  符合条件的翻译请求将计入你的 ChatGPT 套餐额度，可随时前往 ChatGPT 设置管理用量。
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <a
                  href={BRIDGE_DEFAULTS.chatgptUsageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs font-medium underline underline-offset-2"
                >
                  管理用量
                </a>
                <Button
                  size="xs"
                  variant="primary"
                  disabled={saving}
                  onClick={() =>
                    void onDismissWelcome().then((ok) => {
                      if (ok) onNotify('已确认套餐使用提示。', 'success');
                    })
                  }
                >
                  知道了
                </Button>
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs text-[var(--text-muted)]">
              OAuth 凭证仅保存在本机受保护文件中（不存入浏览器），通过 <code className="font-mono">127.0.0.1</code>{' '}
              转发推理请求。
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={authPending || startAuthMutation.isPending}
              onClick={() => startAuthMutation.mutate({})}
            >
              <ShieldIcon className="h-3.5 w-3.5" />
              {authPending
                ? '等待浏览器授权…'
                : status?.accounts.length
                  ? '添加其他 ChatGPT 账号'
                  : '使用 ChatGPT 继续'}
            </Button>
          </div>

          <ChatGPTAccountList
            accounts={status?.accounts ?? []}
            busy={mutatingClient}
            authPending={authPending}
            onActivate={(id) => activateMutation.mutate(id)}
            onAuthorize={(options) => startAuthMutation.mutate(options)}
            onSignOut={(account) => signOutMutation.mutate(account)}
            onDelete={(account) => deleteMutation.mutate(account)}
          />

          {activeAccount?.signedIn && activeAccount.planUsageEnabled && (
            <div className="grid gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-3.5 sm:grid-cols-[1fr_140px_auto] sm:items-end">
              <label className="grid gap-1.5 text-xs font-medium text-[var(--text)]">
                <span>ChatGPT 可用模型</span>
                <Select
                  aria-label="ChatGPT 可用模型"
                  value={selectedSlug}
                  disabled={modelsQuery.isFetching || models.length === 0}
                  onChange={(event) => {
                    const slug = event.target.value;
                    setSelectedSlugOverride(slug);
                    const matched = models.find((item) => item.slug === slug);
                    setContextLengthOverride(matched?.contextLength ?? null);
                  }}
                >
                  {models.length === 0 ? (
                    <option value="">
                      {modelsQuery.isFetching ? '正在加载模型…' : modelsQuery.isError ? '加载模型失败' : '暂无可用模型'}
                    </option>
                  ) : (
                    models.map((item) => (
                      <option key={item.slug} value={item.slug}>
                        {item.displayName} ({item.slug})
                      </option>
                    ))
                  )}
                </Select>
              </label>

              <label className="grid gap-1.5 text-xs font-medium text-[var(--text)]">
                <span>上下文长度</span>
                <Input
                  type="number"
                  min={LIMITS.contextLengthMin}
                  max={LIMITS.contextLengthMax}
                  value={contextLength}
                  onChange={(event) => setContextLengthOverride(Number(event.target.value))}
                />
              </label>

              <Button
                variant="primary"
                size="sm"
                disabled={saving || modelsQuery.isFetching || !selectedSlug}
                onClick={() => void handleApplyModel()}
              >
                设为当前翻译模型
              </Button>
            </div>
          )}

          {modelsQuery.isError && (
            <p className="text-xs text-rose-600">
              {modelsQuery.error instanceof Error ? modelsQuery.error.message : '获取 ChatGPT 模型列表失败。'}
            </p>
          )}

          {isUsingChatGPTPlan && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[var(--text-muted)]">
              <span>当前翻译正在使用 ChatGPT 套餐（{activeProfile?.model}）</span>
              <a
                href={BRIDGE_DEFAULTS.chatgptUsageUrl}
                target="_blank"
                rel="noreferrer"
                className="font-medium text-[var(--text)] underline underline-offset-2"
              >
                管理用量
              </a>
            </div>
          )}
        </div>
      )}

      <details className="text-xs text-[var(--text-muted)]">
        <summary className="cursor-pointer select-none">本地助手地址设置（默认 {BRIDGE_DEFAULTS.url}）</summary>
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Input
            type="url"
            aria-label="本地助手地址"
            className="max-w-xs"
            value={draftUrl}
            onChange={(event) => setEditedUrl(event.target.value)}
          />
          <Button size="xs" onClick={() => void handleSaveBridgeUrl()}>
            保存地址
          </Button>
        </div>
      </details>
    </Card>
  );
}
