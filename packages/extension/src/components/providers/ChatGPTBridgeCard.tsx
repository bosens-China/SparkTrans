import { BridgePairingForm } from './BridgePairingForm';
import { ChatGPTAccountList } from './ChatGPTAccountList';
import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BRIDGE_DEFAULTS, type ChatGPTAccountSummary, type ChatGPTStatusData } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { Input } from '@/src/components/ui/fields';
import { Select } from '@/src/components/ui/select';
import { PlusIcon, RefreshIcon, SettingsIcon, ShieldIcon, SparkIcon } from '@/src/components/ui/icons';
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
  const [manageOpen, setManageOpen] = useState(false);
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
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      const nextActive = nextStatus.accounts.find((item) => item.active);
      onNotify(`已切换 ChatGPT 账号：${nextActive?.email || nextActive?.label || clientId}`, 'success');
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '切换账号失败。', 'error');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (account: ChatGPTAccountSummary) => deleteChatGPTAccount(bridgeUrl, account.clientId, pairingKey),
    onSuccess: ({ revokedRemotely, ...nextStatus }, account) => {
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], nextStatus);
      setSelectedSlugOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      if (!account.signedIn) onNotify('已删除本地账号记录。', 'success');
      else if (revokedRemotely) onNotify('已删除本地账号记录，并已吊销远端刷新令牌。', 'success');
      else onNotify('已删除本地账号记录，未能确认远端刷新令牌已吊销。', 'info');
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

  const draftUrl = editedUrl ?? bridgeUrl;
  const needsPairing =
    online &&
    Boolean(healthQuery.data?.pairingRequired) &&
    (!pairingKey || statusQuery.error instanceof BridgePairingRequired);
  const isUsingChatGPTPlan = activeProfile?.provider === BRIDGE_DEFAULTS.providerId;
  const showWelcomeBanner =
    online &&
    !needsPairing &&
    Boolean(activeAccount?.signedIn && activeAccount?.planUsageEnabled) &&
    !chatgptWelcomeSeen;
  const mutatingClient = activateMutation.isPending || deleteMutation.isPending;

  const applyModel = async (rawSlug: string) => {
    const slug = rawSlug.trim();
    if (!slug) {
      onNotify('请先选择一个 ChatGPT 模型。', 'error');
      return;
    }
    const matched = models.find((item) => item.slug === slug);
    const contextLength = matched?.contextLength ?? DEFAULT_CHATGPT_CONTEXT_LENGTH;
    const wasUsingChatGPTPlan = isUsingChatGPTPlan;
    const saved = await onSaveProfile({
      id: bridgeProfile?.id ?? `chatgpt-bridge:${nextBaseUrl}`,
      name: 'ChatGPT 套餐',
      provider: BRIDGE_DEFAULTS.providerId,
      baseUrl: nextBaseUrl,
      apiKey: '',
      model: slug,
      contextLength,
      temperature: bridgeProfile?.temperature ?? null,
      maxConcurrency: bridgeProfile?.maxConcurrency ?? LIMITS.defaultMaxConcurrency,
      requestTimeout: bridgeProfile?.requestTimeout ?? LIMITS.defaultRequestTimeout,
    });
    setSelectedSlugOverride(null);
    if (saved) {
      onNotify(
        wasUsingChatGPTPlan ? `已切换 ChatGPT 翻译模型为 ${slug}。` : `已将 ${slug}（ChatGPT 套餐）设为当前翻译模型。`,
        'success',
      );
    }
  };

  const handleSelectModel = (slug: string) => {
    setSelectedSlugOverride(slug);
    if (isUsingChatGPTPlan && slug && slug !== activeBridgeModel) {
      void applyModel(slug);
    }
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

  const renderStatusBadge = () => {
    if (checking) {
      return (
        <Badge variant="neutral">
          <StatusDot color="gray" />
          <span className="ml-1">检测中…</span>
        </Badge>
      );
    }
    if (!online) {
      return (
        <Badge variant="neutral">
          <StatusDot color="gray" />
          <span className="ml-1">未启动</span>
        </Badge>
      );
    }
    if (!healthQuery.data?.pairingRequired) {
      return (
        <Badge variant="warning">
          <StatusDot color="amber" />
          <span className="ml-1">需升级</span>
        </Badge>
      );
    }
    if (needsPairing) {
      return (
        <Badge variant="warning">
          <StatusDot color="amber" />
          <span className="ml-1">待配对</span>
        </Badge>
      );
    }
    if (statusQuery.isError) {
      return (
        <Badge variant="danger">
          <StatusDot color="red" />
          <span className="ml-1">状态异常</span>
        </Badge>
      );
    }
    if (activeAccount?.signedIn && activeAccount.planUsageEnabled) {
      return (
        <Badge variant="success">
          <StatusDot color="green" />
          <span className="ml-1 max-w-[200px] truncate">{activeAccount.email || activeAccount.label}</span>
        </Badge>
      );
    }
    if (activeAccount && !activeAccount.signedIn) {
      return (
        <Badge variant="warning">
          <StatusDot color="amber" />
          <span className="ml-1 max-w-[200px] truncate">已退出 · {activeAccount.email || activeAccount.label}</span>
        </Badge>
      );
    }
    if (activeAccount && !activeAccount.planUsageEnabled) {
      return (
        <Badge variant="danger">
          <StatusDot color="red" />
          <span className="ml-1">未授权套餐</span>
        </Badge>
      );
    }
    return (
      <Badge variant="success">
        <StatusDot color="green" />
        <span className="ml-1">已连接</span>
      </Badge>
    );
  };

  const accounts = status?.accounts ?? [];
  const connected = online && Boolean(healthQuery.data?.pairingRequired) && !needsPairing && !statusQuery.isError;
  const activeReady = Boolean(activeAccount?.signedIn && activeAccount?.planUsageEnabled);

  return (
    <Card className="flex flex-col gap-3.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
            <SparkIcon className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold text-[var(--text)]">ChatGPT 套餐</span>
          {renderStatusBadge()}
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {connected && activeReady && (
            <a
              href={BRIDGE_DEFAULTS.chatgptUsageUrl}
              target="_blank"
              rel="noreferrer"
              className="px-1.5 text-xs text-[var(--text-muted)] transition-colors hover:text-[var(--text)]"
            >
              管理用量 ↗
            </a>
          )}
          {(!online || needsPairing || statusQuery.isError) && (
            <Button size="xs" variant="ghost" disabled={checking} onClick={() => void handleRecheck()}>
              <RefreshIcon className="h-3 w-3" />
              重新检测
            </Button>
          )}
          <Button
            size="xs"
            variant={manageOpen ? 'secondary' : 'ghost'}
            aria-expanded={manageOpen}
            onClick={() => setManageOpen((v) => !v)}
          >
            <SettingsIcon className="h-3 w-3" />
            {online ? '管理' : '设置'}
          </Button>
        </div>
      </div>

      {!online ? (
        <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3 text-xs text-[var(--text-muted)]">
          <p className="leading-relaxed">
            可选功能：不启动也可在下方直接配置 API Key。如需使用 ChatGPT 订阅额度，在终端运行后点击“重新检测”：
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-[12px] text-[var(--text)]">
            <code>npx sparktrans-bridge</code>
            <Button size="xs" variant="ghost" onClick={() => void handleCopyCommand()}>
              复制命令
            </Button>
          </div>
        </div>
      ) : !healthQuery.data?.pairingRequired ? (
        <p className="text-xs text-[var(--text-muted)]">请升级本地助手以启用安全配对。</p>
      ) : needsPairing ? (
        <BridgePairingForm
          value={pairingDraft}
          onChange={setPairingDraft}
          pending={pairMutation.isPending}
          onPair={() => pairMutation.mutate()}
        />
      ) : statusQuery.isError ? (
        <p className="text-xs text-rose-600">{statusQuery.error.message}</p>
      ) : (
        <div className="flex flex-col gap-3">
          {showWelcomeBanner && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
              <span>符合条件的翻译请求将计入你的 ChatGPT 套餐额度。</span>
              <Button
                size="xs"
                variant="ghost"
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
          )}

          {accounts.length === 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-xs text-[var(--text-muted)]">
                登录个人 ChatGPT 账号即可使用套餐额度，凭证仅保存在本机。
              </span>
              <Button
                variant="primary"
                size="sm"
                disabled={authPending || startAuthMutation.isPending}
                onClick={() => startAuthMutation.mutate({})}
              >
                <ShieldIcon className="h-3.5 w-3.5" />
                {authPending ? '等待浏览器授权…' : '使用 ChatGPT 继续'}
              </Button>
            </div>
          ) : activeReady ? (
            <>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex min-w-0 flex-1 items-center gap-2 text-xs text-[var(--text-muted)]">
                  <span className="shrink-0 font-medium">模型</span>
                  <Select
                    ariaLabel="ChatGPT 可用模型"
                    className="min-w-[180px] flex-1"
                    value={selectedSlug}
                    placeholder={
                      modelsQuery.isFetching ? '正在加载模型…' : modelsQuery.isError ? '加载模型失败' : '暂无可用模型'
                    }
                    disabled={saving || modelsQuery.isFetching || models.length === 0}
                    onValueChange={handleSelectModel}
                    options={models.map((item) => ({
                      value: item.slug,
                      label: `${item.displayName} (${item.slug})`,
                    }))}
                  />
                </div>

                {isUsingChatGPTPlan ? (
                  <Badge variant="success" className="shrink-0 px-2.5 py-1">
                    <StatusDot color="green" />
                    当前使用中
                  </Badge>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    className="shrink-0"
                    disabled={saving || modelsQuery.isFetching || !selectedSlug}
                    onClick={() => void applyModel(selectedSlug)}
                  >
                    设为默认
                  </Button>
                )}
              </div>

              {modelsQuery.isError && (
                <p className="text-xs text-rose-600">
                  {modelsQuery.error instanceof Error ? modelsQuery.error.message : '获取 ChatGPT 模型列表失败。'}
                </p>
              )}

              {accounts.length > 1 && !manageOpen && (
                <ChatGPTAccountList
                  accounts={accounts}
                  busy={mutatingClient}
                  authPending={authPending}
                  onActivate={(id) => activateMutation.mutate(id)}
                  onAuthorize={(options) => startAuthMutation.mutate(options)}
                  onDelete={(account) => deleteMutation.mutate(account)}
                />
              )}
            </>
          ) : (
            <div className="flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200/80 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 dark:border-amber-900/50 dark:bg-amber-950/30 dark:text-amber-200">
                <span>
                  {!activeAccount
                    ? '请选择一个已登录的 ChatGPT 账号。'
                    : !activeAccount.signedIn
                      ? '当前账号已退出登录，请重新授权。'
                      : '当前账号未授予套餐额度权限，请重新授权。'}
                </span>
                {activeAccount && (
                  <Button
                    variant="primary"
                    size="xs"
                    disabled={mutatingClient || authPending || startAuthMutation.isPending}
                    onClick={() =>
                      startAuthMutation.mutate({
                        clientId: activeAccount.clientId,
                        forceConsent: !activeAccount.planUsageEnabled,
                      })
                    }
                  >
                    重新授权
                  </Button>
                )}
              </div>

              {(!activeAccount || accounts.length > 1) && !manageOpen && (
                <ChatGPTAccountList
                  accounts={accounts}
                  busy={mutatingClient}
                  authPending={authPending}
                  onActivate={(id) => activateMutation.mutate(id)}
                  onAuthorize={(options) => startAuthMutation.mutate(options)}
                  onDelete={(account) => deleteMutation.mutate(account)}
                />
              )}
            </div>
          )}
        </div>
      )}

      {manageOpen && (
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-3 text-xs">
          {connected && status && (
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-[var(--text)]">账号管理</span>
                <Button
                  size="xs"
                  variant="default"
                  disabled={authPending || startAuthMutation.isPending}
                  onClick={() => startAuthMutation.mutate({})}
                >
                  <PlusIcon className="h-3 w-3" />
                  添加其他账号
                </Button>
              </div>
              <ChatGPTAccountList
                accounts={accounts}
                busy={mutatingClient}
                authPending={authPending}
                onActivate={(id) => activateMutation.mutate(id)}
                onAuthorize={(options) => startAuthMutation.mutate(options)}
                onDelete={(account) => deleteMutation.mutate(account)}
              />
            </div>
          )}

          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-medium text-[var(--text)]">本地助手地址</span>
              <Button size="xs" variant="ghost" disabled={checking} onClick={() => void handleRecheck()}>
                <RefreshIcon className="h-3 w-3" />
                重新检测
              </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="url"
                aria-label="本地助手地址"
                className="h-8 max-w-xs flex-1 text-xs"
                value={draftUrl}
                onChange={(event) => setEditedUrl(event.target.value)}
              />
              <Button size="xs" onClick={() => void handleSaveBridgeUrl()}>
                保存地址
              </Button>
            </div>
          </div>
        </div>
      )}
    </Card>
  );
}
