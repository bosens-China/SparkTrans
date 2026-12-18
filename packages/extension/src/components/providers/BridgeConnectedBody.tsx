import {
  BRIDGE_DEFAULTS,
  type ChatGPTAccountSummary,
  type ChatGPTModelItem,
  type ChatGPTStatusData,
} from '@sparktrans/shared';
import { ChatGPTAccountList } from './ChatGPTAccountList';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { ShieldIcon } from '@/src/components/ui/icons';
import { StatusDot } from '@/src/components/ui/list';
import { Select } from '@/src/components/ui/select';
import { listChatGPTModels } from '@/src/services/bridge';
import type { Profile } from '@/src/services/config';
import { LIMITS } from '@/src/shared/constants';
import { normalizeBaseUrl } from '@/src/shared/urls';

export const DEFAULT_CHATGPT_CONTEXT_LENGTH = 128_000;

export function buildBridgeProfile(options: {
  existing?: Profile;
  baseUrl: string;
  model: string;
  contextLength?: number;
}): Profile {
  const { existing, baseUrl, model, contextLength } = options;
  return {
    id: existing?.id ?? `chatgpt-bridge:${baseUrl}`,
    name: 'ChatGPT 套餐',
    provider: BRIDGE_DEFAULTS.providerId,
    baseUrl,
    apiKey: '',
    model,
    contextLength: contextLength ?? DEFAULT_CHATGPT_CONTEXT_LENGTH,
    temperature: existing?.temperature ?? null,
    maxConcurrency: existing?.maxConcurrency ?? LIMITS.defaultMaxConcurrency,
    requestTimeout: existing?.requestTimeout ?? LIMITS.defaultRequestTimeout,
  };
}

export async function tryActivateBridgeProfile(options: {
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

  return onSaveProfile(
    buildBridgeProfile({
      existing,
      baseUrl: nextBaseUrl,
      model: firstModel.slug,
      contextLength: firstModel.contextLength,
    }),
  );
}

export function BridgeConnectedBody({
  showWelcomeBanner,
  accounts,
  activeAccount,
  activeReady,
  models,
  modelsFetching,
  modelsError,
  selectedSlug,
  isUsingChatGPTPlan,
  saving,
  authPending,
  startAuthPending,
  mutatingClient,
  manageOpen,
  onDismissWelcome,
  onStartAuth,
  onSelectModel,
  onApplyModel,
  onActivate,
  onDelete,
}: {
  showWelcomeBanner: boolean;
  accounts: ChatGPTAccountSummary[];
  activeAccount?: ChatGPTAccountSummary;
  activeReady: boolean;
  models: ChatGPTModelItem[];
  modelsFetching: boolean;
  modelsError: string | null;
  selectedSlug: string;
  isUsingChatGPTPlan: boolean;
  saving: boolean;
  authPending: boolean;
  startAuthPending: boolean;
  mutatingClient: boolean;
  manageOpen: boolean;
  onDismissWelcome: () => void;
  onStartAuth: (options: { clientId?: string; forceConsent?: boolean }) => void;
  onSelectModel: (slug: string) => void;
  onApplyModel: (slug: string) => void;
  onActivate: (id: string) => void;
  onDelete: (account: ChatGPTAccountSummary) => void;
}) {
  return (
    <div className="flex flex-col gap-3">
      {showWelcomeBanner && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-200/80 bg-emerald-50/70 px-3 py-2 text-xs text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/30 dark:text-emerald-200">
          <span>符合条件的翻译请求将计入你的 ChatGPT 套餐额度。</span>
          <Button size="xs" variant="ghost" disabled={saving} onClick={onDismissWelcome}>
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
            disabled={authPending || startAuthPending}
            onClick={() => onStartAuth({})}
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
                placeholder={modelsFetching ? '正在加载模型…' : modelsError ? '加载模型失败' : '暂无可用模型'}
                disabled={saving || modelsFetching || models.length === 0}
                onValueChange={onSelectModel}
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
                disabled={saving || modelsFetching || !selectedSlug}
                onClick={() => onApplyModel(selectedSlug)}
              >
                设为默认
              </Button>
            )}
          </div>

          {modelsError && <p className="text-xs text-rose-600">{modelsError}</p>}

          {accounts.length > 1 && !manageOpen && (
            <ChatGPTAccountList
              accounts={accounts}
              busy={mutatingClient}
              authPending={authPending}
              onActivate={onActivate}
              onAuthorize={onStartAuth}
              onDelete={onDelete}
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
                disabled={mutatingClient || authPending || startAuthPending}
                onClick={() =>
                  onStartAuth({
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
              onActivate={onActivate}
              onAuthorize={onStartAuth}
              onDelete={onDelete}
            />
          )}
        </div>
      )}
    </div>
  );
}
