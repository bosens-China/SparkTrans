import { useState } from 'react';
import type { ChatGPTAccountSummary } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { StatusDot } from '@/src/components/ui/list';

export function ChatGPTAccountList({
  accounts,
  busy,
  authPending,
  onActivate,
  onAuthorize,
  onDelete,
}: {
  accounts: ChatGPTAccountSummary[];
  busy: boolean;
  authPending: boolean;
  onActivate: (clientId: string) => void;
  onAuthorize: (options: { clientId: string; forceConsent: boolean }) => void;
  onDelete: (account: ChatGPTAccountSummary) => void;
}) {
  const [pendingAccount, setPendingAccount] = useState<ChatGPTAccountSummary | null>(null);

  if (!accounts.length) return null;
  const pendingDisplayName = pendingAccount ? pendingAccount.email || pendingAccount.label : '';

  return (
    <>
      <div className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)] bg-[var(--surface)]">
        {accounts.map((account) => {
          const displayName = account.email || account.label;
          return (
            <div key={account.clientId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <StatusDot color={account.signedIn && account.planUsageEnabled ? 'green' : 'amber'} />
                <span className="truncate font-medium text-[var(--text)]">{displayName}</span>
                {account.active && accounts.length > 1 && <Badge variant="success">当前</Badge>}
                {!account.signedIn ? (
                  <Badge variant="warning">已退出</Badge>
                ) : (
                  !account.planUsageEnabled && <Badge variant="danger">未授权套餐</Badge>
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
                <Button
                  size="xs"
                  variant="ghost"
                  disabled={busy}
                  className="hover:text-rose-600"
                  onClick={() => setPendingAccount(account)}
                >
                  {account.signedIn ? '退出并移除' : '删除'}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      <ConfirmDialog
        open={Boolean(pendingAccount)}
        onOpenChange={(open) => {
          if (!open) setPendingAccount(null);
        }}
        title={pendingAccount?.signedIn ? '退出并移除 ChatGPT 账号' : '删除账号记录'}
        description={
          pendingAccount?.signedIn
            ? `确定退出并移除 ChatGPT 账号“${pendingDisplayName}”？将删除本地记录，并尝试吊销远端刷新令牌。`
            : `确定删除账号记录“${pendingDisplayName}”？`
        }
        confirmLabel={pendingAccount?.signedIn ? '退出并移除' : '删除'}
        onConfirm={() => {
          if (pendingAccount) {
            onDelete(pendingAccount);
            setPendingAccount(null);
          }
        }}
      />
    </>
  );
}
