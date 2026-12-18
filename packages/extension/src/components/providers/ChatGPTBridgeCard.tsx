import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BRIDGE_DEFAULTS, type ChatGPTAccountSummary } from '@sparktrans/shared';
import { BridgeConnectedBody, buildBridgeProfile, tryActivateBridgeProfile } from './BridgeConnectedBody';
import { BridgeManagePanel } from './BridgeManagePanel';
import { BridgePairingForm } from './BridgePairingForm';
import { BridgeCardHeader, BridgeOfflineGuide } from './BridgeStatusHeader';
import { Card } from '@/src/components/ui/card';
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
import { isLocalBridgeUrl, normalizeBaseUrl } from '@/src/shared/urls';

const AUTH_POLL_INTERVAL_MS = 1500;
const AUTH_POLL_TIMEOUT_MS = 180_000;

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
    if (authTimeoutRef.current !== null) window.clearTimeout(authTimeoutRef.current);
    authTimeoutRef.current = null;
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
          .catch(() => onNotify(`ChatGPT 登录成功：${label}`, 'success'));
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
      const { pairingKey: key } = await exchangeBridgePairingCode(bridgeUrl, pairingDraft.trim());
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
    onError: (error) => onNotify(error instanceof Error ? error.message : '切换账号失败。', 'error'),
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
    onError: (error) => onNotify(error instanceof Error ? error.message : '删除账号失败。', 'error'),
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
    if (!slug) return onNotify('请先选择一个 ChatGPT 模型。', 'error');
    const matched = models.find((item) => item.slug === slug);
    const wasUsingChatGPTPlan = isUsingChatGPTPlan;
    const saved = await onSaveProfile(
      buildBridgeProfile({
        existing: bridgeProfile,
        baseUrl: nextBaseUrl,
        model: slug,
        contextLength: matched?.contextLength,
      }),
    );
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
    if (isUsingChatGPTPlan && slug && slug !== activeBridgeModel) void applyModel(slug);
  };

  const handleCopyCommand = async (command: string) => {
    try {
      await navigator.clipboard.writeText(command);
      onNotify(`已复制命令：${command}`, 'success');
    } catch {
      onNotify(`请手动在终端运行：${command}`, 'info');
    }
  };

  const handleSaveBridgeUrl = async () => {
    try {
      const normalized = normalizeBaseUrl(draftUrl);
      if (!isLocalBridgeUrl(normalized)) throw new Error('无效协议');
      if (!(await onUpdateBridgeUrl(normalized))) return;
      setEditedUrl(null);
      onNotify('已更新本地助手地址。', 'success');
    } catch {
      onNotify('请输入有效的本地助手地址（如 http://127.0.0.1:17455）。', 'error');
    }
  };

  const handleRecheck = async () => {
    const healthResult = await healthQuery.refetch();
    if (!healthResult.isSuccess)
      return onNotify('未检测到本地助手，请确认已在终端运行 npx sparktrans-bridge。', 'error');
    if (!healthResult.data?.pairingRequired) return onNotify('检测到旧版助手，请升级本地助手以启用安全配对。', 'error');
    if (!pairingKey) return onNotify('已检测到本地助手，请输入 8 位配对码完成连接。', 'info');
    const statusResult = await statusQuery.refetch();
    if (statusResult.error instanceof BridgePairingRequired)
      return onNotify('已检测到本地助手，请输入 8 位配对码完成连接。', 'info');
    if (statusResult.isError) {
      return onNotify(
        statusResult.error instanceof Error ? statusResult.error.message : '读取本地助手状态失败。',
        'error',
      );
    }
    void queryClient.invalidateQueries({ queryKey: ['bridge', 'models', bridgeUrl] });
    onNotify('本地助手连接正常，状态已刷新。', 'success');
  };

  const accounts = status?.accounts ?? [];
  const connected = online && Boolean(healthQuery.data?.pairingRequired) && !needsPairing && !statusQuery.isError;
  const activeReady = Boolean(activeAccount?.signedIn && activeAccount?.planUsageEnabled);
  const modelsError = modelsQuery.isError
    ? modelsQuery.error instanceof Error
      ? modelsQuery.error.message
      : '获取 ChatGPT 模型列表失败。'
    : null;

  return (
    <Card className="flex flex-col gap-3.5">
      <BridgeCardHeader
        checking={checking}
        online={online}
        pairingRequired={Boolean(healthQuery.data?.pairingRequired)}
        needsPairing={needsPairing}
        statusError={statusQuery.isError}
        activeAccount={activeAccount}
        connected={connected}
        activeReady={activeReady}
        manageOpen={manageOpen}
        onRecheck={() => void handleRecheck()}
        onToggleManage={() => setManageOpen((v) => !v)}
      />

      {!online ? (
        <BridgeOfflineGuide
          bridgeUrl={bridgeUrl}
          hasSavedPairing={Boolean(pairingKey)}
          onCopyCommand={(cmd) => void handleCopyCommand(cmd)}
        />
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
        <BridgeConnectedBody
          showWelcomeBanner={showWelcomeBanner}
          accounts={accounts}
          activeAccount={activeAccount}
          activeReady={activeReady}
          models={models}
          modelsFetching={modelsQuery.isFetching}
          modelsError={modelsError}
          selectedSlug={selectedSlug}
          isUsingChatGPTPlan={isUsingChatGPTPlan}
          saving={saving}
          authPending={authPending}
          startAuthPending={startAuthMutation.isPending}
          mutatingClient={mutatingClient}
          manageOpen={manageOpen}
          onDismissWelcome={() =>
            void onDismissWelcome().then((ok) => {
              if (ok) onNotify('已确认套餐使用提示。', 'success');
            })
          }
          onStartAuth={(options) => startAuthMutation.mutate(options)}
          onSelectModel={handleSelectModel}
          onApplyModel={(slug) => void applyModel(slug)}
          onActivate={(id) => activateMutation.mutate(id)}
          onDelete={(account) => deleteMutation.mutate(account)}
        />
      )}

      {manageOpen && (
        <BridgeManagePanel
          bridgeUrl={bridgeUrl}
          connected={connected && Boolean(status)}
          accounts={accounts}
          mutatingClient={mutatingClient}
          authPending={authPending}
          startAuthPending={startAuthMutation.isPending}
          draftUrl={draftUrl}
          checking={checking}
          onStartAuth={(options) => startAuthMutation.mutate(options)}
          onActivate={(id) => activateMutation.mutate(id)}
          onDelete={(account) => deleteMutation.mutate(account)}
          onDraftUrlChange={setEditedUrl}
          onRecheck={() => void handleRecheck()}
          onSaveBridgeUrl={() => void handleSaveBridgeUrl()}
          onCopyCommand={(cmd) => void handleCopyCommand(cmd)}
        />
      )}
    </Card>
  );
}
