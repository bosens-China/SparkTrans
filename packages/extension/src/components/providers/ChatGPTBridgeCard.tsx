import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BRIDGE_DEFAULTS, type BridgePairingRequestData, type ChatGPTAccountSummary } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { Input, Select } from '@/src/components/ui/fields';
import { RefreshIcon, ShieldIcon, SparkIcon } from '@/src/components/ui/icons';
import { StatusDot } from '@/src/components/ui/list';
import {
  BridgePairingRequired,
  activateChatGPTAccount,
  deleteChatGPTAccount,
  getBridgeHealth,
  getChatGPTStatus,
  listChatGPTModels,
  pollBridgePairing,
  requestBridgePairing,
  signOutChatGPTAccount,
  startChatGPTAuth,
} from '@/src/services/bridge';
import type { Profile } from '@/src/services/config';
import { LIMITS } from '@/src/shared/constants';
import { isLocalBridgeUrl, normalizeBaseUrl } from '@/src/shared/urls';

const BRIDGE_PROFILE_ID = 'chatgpt-bridge-active';
const DEFAULT_CHATGPT_CONTEXT_LENGTH = 128_000;
const AUTH_POLL_INTERVAL_MS = 1500;
const AUTH_POLL_TIMEOUT_MS = 180_000;

interface ChatGPTBridgeCardProps {
  bridgeUrl: string;
  pairingKey: string;
  onSavePairing: (url: string, key: string) => Promise<boolean>;
  chatgptWelcomeSeen: boolean;
  activeProfile: Profile | undefined;
  saving: boolean;
  onUpdateBridgeUrl: (url: string) => Promise<boolean>;
  onDismissWelcome: () => Promise<boolean>;
  onSaveProfile: (profile: Profile) => Promise<boolean>;
  onNotify: (msg: string) => void;
}

export function ChatGPTBridgeCard({
  bridgeUrl,
  pairingKey,
  onSavePairing,
  chatgptWelcomeSeen,
  activeProfile,
  saving,
  onUpdateBridgeUrl,
  onDismissWelcome,
  onSaveProfile,
  onNotify,
}: ChatGPTBridgeCardProps) {
  const queryClient = useQueryClient();
  const [pairingDraft, setPairingDraft] = useState('');
  const [pendingPairing, setPendingPairing] = useState<BridgePairingRequestData | null>(null);
  const [authPending, setAuthPending] = useState(false);
  const [editedUrl, setEditedUrl] = useState<string | null>(null);
  const [selectedSlugOverride, setSelectedSlugOverride] = useState<string | null>(null);
  const [contextLengthOverride, setContextLengthOverride] = useState<number | null>(null);
  const authStartSavedAtRef = useRef<string | undefined>(undefined);
  const authTimeoutRef = useRef<number | null>(null);
  const handledPairingIdRef = useRef<string | null>(null);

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
      onNotify(
        nextActive.planUsageEnabled
          ? `ChatGPT 登录成功：${nextActive.email || nextActive.label}`
          : '已完成登录，但未勾选套餐使用权限，请点击“重新授权”。',
      );
    });
  }, [authPending, bridgeUrl, onNotify, queryClient, status]);

  const startAuthMutation = useMutation({
    mutationFn: (options: { clientId?: string; forceConsent?: boolean }) =>
      startChatGPTAuth(bridgeUrl, options, pairingKey),
    onSuccess: async (result) => {
      authStartSavedAtRef.current = activeAccount?.savedAt;
      setAuthPending(true);
      clearAuthTimeout();
      authTimeoutRef.current = window.setTimeout(() => {
        setAuthPending(false);
        onNotify('登录等待超时，如已完成授权请点击“重新检测”。');
      }, AUTH_POLL_TIMEOUT_MS);
      await browser.tabs.create({ url: result.authorizeUrl });
      onNotify('已打开 ChatGPT 授权页面，请在浏览器中完成登录并同意权限。');
    },
    onError: (error) => {
      setAuthPending(false);
      onNotify(error instanceof Error ? error.message : '无法发起 ChatGPT 登录。');
    },
  });

  const pairMutation = useMutation({
    mutationFn: async () => {
      const key = pairingDraft.trim();
      const pairedStatus = await getChatGPTStatus(bridgeUrl, key);
      if (!(await onSavePairing(bridgeUrl, key))) return;
      setPairingDraft('');
      setPendingPairing(null);
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], pairedStatus);
      await queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      onNotify('本地助手已配对。');
    },
    onError: (error) => onNotify(error instanceof Error ? error.message : '配对失败。'),
  });

  const requestPairingMutation = useMutation({
    mutationFn: () => requestBridgePairing(bridgeUrl),
    onSuccess: (data) => {
      handledPairingIdRef.current = null;
      setPendingPairing(data);
      onNotify(`请在运行助手的终端核对配对码 ${data.code} 后按回车确认。`);
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '发起配对失败。');
    },
  });

  const pairingPollQuery = useQuery({
    queryKey: ['bridge', 'pairing-poll', bridgeUrl, pendingPairing?.requestId],
    queryFn: () => pollBridgePairing(bridgeUrl, pendingPairing!.requestId),
    enabled: Boolean(online && pendingPairing),
    refetchInterval: 1000,
  });

  useEffect(() => {
    if (!pendingPairing) return;
    if (pairingPollQuery.isError) {
      if (handledPairingIdRef.current === pendingPairing.requestId) return;
      handledPairingIdRef.current = pendingPairing.requestId;
      queueMicrotask(() => {
        setPendingPairing(null);
        onNotify(pairingPollQuery.error instanceof Error ? pairingPollQuery.error.message : '配对请求已失效，请重试。');
      });
      return;
    }

    const result = pairingPollQuery.data;
    if (!result || result.status === 'pending') return;
    if (handledPairingIdRef.current === pendingPairing.requestId) return;
    handledPairingIdRef.current = pendingPairing.requestId;

    queueMicrotask(() => {
      void (async () => {
        setPendingPairing(null);
        if (result.status === 'approved' && result.pairingKey) {
          if (!(await onSavePairing(bridgeUrl, result.pairingKey))) return;
          await queryClient.invalidateQueries({ queryKey: ['bridge'] });
          onNotify('本地助手已配对。');
        } else if (result.status === 'rejected') {
          onNotify('终端已拒绝配对请求。');
        } else {
          onNotify('配对请求已超时，请重试。');
        }
      })();
    });
  }, [
    bridgeUrl,
    onNotify,
    onSavePairing,
    pairingPollQuery.data,
    pairingPollQuery.error,
    pairingPollQuery.isError,
    pendingPairing,
    queryClient,
  ]);

  const activateMutation = useMutation({
    mutationFn: (clientId: string) => activateChatGPTAccount(bridgeUrl, clientId, pairingKey),
    onSuccess: (nextStatus, clientId) => {
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], nextStatus);
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      const nextActive = nextStatus.accounts.find((item) => item.active);
      onNotify(`已切换 ChatGPT 账号：${nextActive?.email || nextActive?.label || clientId}`);
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '切换账号失败。');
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
      );
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '退出登录失败。');
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (account: ChatGPTAccountSummary) => deleteChatGPTAccount(bridgeUrl, account.clientId, pairingKey),
    onSuccess: (nextStatus) => {
      queryClient.setQueryData(['bridge', 'status', bridgeUrl], nextStatus);
      setSelectedSlugOverride(null);
      setContextLengthOverride(null);
      void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
      onNotify('已删除该 ChatGPT 账号记录。');
    },
    onError: (error) => {
      onNotify(error instanceof Error ? error.message : '删除账号失败。');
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
  const isUsingChatGPTPlan = activeProfile?.provider === BRIDGE_DEFAULTS.providerId;
  const showWelcomeBanner =
    online && Boolean(activeAccount?.signedIn && activeAccount?.planUsageEnabled) && !chatgptWelcomeSeen;
  const mutatingClient = activateMutation.isPending || signOutMutation.isPending || deleteMutation.isPending;

  const handleApplyModel = async () => {
    const slug = selectedSlug.trim();
    if (!slug) {
      onNotify('请先选择一个 ChatGPT 模型。');
      return;
    }
    if (!Number.isInteger(contextLength) || contextLength < LIMITS.contextLengthMin) {
      onNotify('请填写有效的上下文长度（至少 256 Token）。');
      return;
    }
    const saved = await onSaveProfile({
      id: BRIDGE_PROFILE_ID,
      name: 'ChatGPT 套餐',
      provider: BRIDGE_DEFAULTS.providerId,
      baseUrl: `${normalizeBaseUrl(bridgeUrl)}/v1`,
      apiKey: '',
      model: slug,
      contextLength,
      temperature: null,
      maxConcurrency: LIMITS.defaultMaxConcurrency,
      requestTimeout: LIMITS.defaultRequestTimeout,
    });
    if (saved) onNotify(`已将 ${slug}（通过 ChatGPT 套餐）设为当前翻译模型。`);
  };

  const handleCopyCommand = async () => {
    try {
      await navigator.clipboard.writeText('npx sparktrans-bridge');
      onNotify('已复制命令：npx sparktrans-bridge');
    } catch {
      onNotify('请手动在终端运行：npx sparktrans-bridge');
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
      onNotify('已更新本地助手地址。');
    } catch {
      onNotify('请输入有效的本地助手地址（如 http://127.0.0.1:17455）。');
    }
  };

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
            <SparkIcon className="h-3.5 w-3.5" />
          </div>
          <span className="text-sm font-semibold text-[var(--text)]">使用 ChatGPT 套餐（可选本地助手）</span>
          <Badge variant={online ? 'success' : 'neutral'}>
            <StatusDot color={online ? 'green' : 'gray'} />
            <span className="ml-1">{checking ? '检测中…' : online ? '本地助手已连接' : '未启动（可选）'}</span>
          </Badge>
        </div>
        <Button
          size="xs"
          variant="ghost"
          disabled={checking}
          onClick={() => void queryClient.invalidateQueries({ queryKey: ['bridge'] })}
        >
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
      ) : !pairingKey || statusQuery.error instanceof BridgePairingRequired ? (
        <div className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-xs">
          {healthQuery.data.interactivePairing !== false ? (
            <>
              {pendingPairing ? (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium text-[var(--text)]">等待终端确认配对</span>
                      <Badge variant="info">
                        <span className="font-mono text-sm tracking-wider">{pendingPairing.code}</span>
                      </Badge>
                    </div>
                    <p className="text-[11px] text-[var(--text-muted)]">
                      请切到运行助手的终端窗口，核对配对码后直接按回车键即可完成连接。
                    </p>
                  </div>
                  <Button size="xs" variant="ghost" onClick={() => setPendingPairing(null)}>
                    取消
                  </Button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="min-w-0 flex-1 leading-relaxed text-[var(--text-muted)]">
                    为防止其他浏览器扩展访问你的账号与额度，首次连接需在本机助手终端确认一次配对（无需复制粘贴密钥）。
                  </p>
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={requestPairingMutation.isPending}
                    onClick={() => requestPairingMutation.mutate()}
                  >
                    <ShieldIcon className="h-3.5 w-3.5" />
                    {requestPairingMutation.isPending ? '正在发起…' : '一键配对本地助手'}
                  </Button>
                </div>
              )}

              <details className="text-[11px] text-[var(--text-muted)]">
                <summary className="cursor-pointer select-none">或手动输入配对密钥（后台/无终端模式）</summary>
                <div className="mt-2.5 flex flex-wrap items-end gap-2">
                  <label className="grid min-w-[220px] flex-1 gap-1.5 text-xs text-[var(--text)]">
                    <span>
                      执行 <code className="font-mono">npx sparktrans-bridge --pairing-key</code> 获取密钥
                    </span>
                    <Input
                      type="password"
                      aria-label="本地助手配对密钥"
                      value={pairingDraft}
                      onChange={(event) => setPairingDraft(event.target.value)}
                    />
                  </label>
                  <Button
                    size="sm"
                    disabled={!pairingDraft.trim() || pairMutation.isPending}
                    onClick={() => pairMutation.mutate()}
                  >
                    配对本地助手
                  </Button>
                </div>
              </details>
            </>
          ) : (
            <div className="grid gap-2">
              <label className="grid gap-1.5 text-[var(--text)]">
                <span>
                  当前助手处于非交互模式，请执行 <code className="font-mono">npx sparktrans-bridge --pairing-key</code>{' '}
                  并将密钥粘贴到此处：
                </span>
                <Input
                  type="password"
                  aria-label="本地助手配对密钥"
                  value={pairingDraft}
                  onChange={(event) => setPairingDraft(event.target.value)}
                />
              </label>
              <div>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!pairingDraft.trim() || pairMutation.isPending}
                  onClick={() => pairMutation.mutate()}
                >
                  配对本地助手
                </Button>
              </div>
            </div>
          )}
        </div>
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
                <Button size="xs" variant="primary" onClick={() => void onDismissWelcome()}>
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

          {status && status.accounts.length > 0 && (
            <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
              {status.accounts.map((account) => (
                <div
                  key={account.clientId}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <StatusDot color={account.signedIn && account.planUsageEnabled ? 'green' : 'amber'} />
                    <span className="truncate font-medium text-[var(--text)]">{account.email || account.label}</span>
                    {account.active && <Badge variant="success">当前账号</Badge>}
                    {!account.signedIn ? (
                      <Badge>已退出</Badge>
                    ) : account.planUsageEnabled ? (
                      <Badge variant="success">套餐可用</Badge>
                    ) : (
                      <Badge variant="danger">未授权套餐额度</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {!account.active && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={mutatingClient}
                        onClick={() => activateMutation.mutate(account.clientId)}
                      >
                        切换
                      </Button>
                    )}
                    {(!account.signedIn || !account.planUsageEnabled) && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={mutatingClient || authPending}
                        onClick={() =>
                          startAuthMutation.mutate({
                            clientId: account.clientId,
                            forceConsent: !account.planUsageEnabled,
                          })
                        }
                      >
                        重新授权
                      </Button>
                    )}
                    {account.signedIn && (
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={mutatingClient}
                        onClick={() => {
                          if (
                            confirm(`确定退出 ChatGPT 账号“${account.email || account.label}”？将吊销本机刷新令牌。`)
                          ) {
                            signOutMutation.mutate(account);
                          }
                        }}
                      >
                        退出登录
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={mutatingClient}
                      className="hover:text-rose-600"
                      onClick={() => {
                        if (confirm(`确定删除已保存的账号“${account.email || account.label}”？`)) {
                          deleteMutation.mutate(account);
                        }
                      }}
                    >
                      删除
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}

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
