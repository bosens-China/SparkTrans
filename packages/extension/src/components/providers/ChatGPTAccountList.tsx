import type { ChatGPTAccountSummary } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { StatusDot } from '@/src/components/ui/list';

export function ChatGPTAccountList({
  accounts,
  busy,
  authPending,
  onActivate,
  onAuthorize,
  onSignOut,
  onDelete,
}: {
  accounts: ChatGPTAccountSummary[];
  busy: boolean;
  authPending: boolean;
  onActivate: (clientId: string) => void;
  onAuthorize: (options: { clientId: string; forceConsent: boolean }) => void;
  onSignOut: (account: ChatGPTAccountSummary) => void;
  onDelete: (account: ChatGPTAccountSummary) => void;
}) {
  if (!accounts.length) return null;
  return (
    <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">
      {accounts.map((account) => (
        <div key={account.clientId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs">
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
              <Button size="xs" variant="ghost" disabled={busy} onClick={() => onActivate(account.clientId)}>
                切换
              </Button>
            )}
            {(!account.signedIn || !account.planUsageEnabled) && (
              <Button
                size="xs"
                variant="ghost"
                disabled={busy || authPending}
                onClick={() =>
                  onAuthorize({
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
                disabled={busy}
                onClick={() => {
                  if (confirm(`确定退出 ChatGPT 账号“${account.email || account.label}”？将吊销本机刷新令牌。`)) {
                    onSignOut(account);
                  }
                }}
              >
                退出登录
              </Button>
            )}
            <Button
              size="xs"
              variant="ghost"
              disabled={busy}
              className="hover:text-rose-600"
              onClick={() => {
                if (confirm(`确定删除已保存的账号“${account.email || account.label}”？`)) {
                  onDelete(account);
                }
              }}
            >
              删除
            </Button>
          </div>
        </div>
      ))}
    </div>
  );
}
