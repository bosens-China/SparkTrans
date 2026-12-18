import type { ChatGPTAccountSummary } from '@sparktrans/shared';
import { ChatGPTAccountList } from './ChatGPTAccountList';
import {
  BRIDGE_SERVICE_INSTALL_COMMAND,
  BRIDGE_SERVICE_UNINSTALL_COMMAND,
  formatBridgeCommand,
} from './BridgeStatusHeader';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/fields';
import { PlusIcon, RefreshIcon } from '@/src/components/ui/icons';

export function BridgeManagePanel({
  bridgeUrl,
  connected,
  accounts,
  mutatingClient,
  authPending,
  startAuthPending,
  draftUrl,
  checking,
  onStartAuth,
  onActivate,
  onDelete,
  onDraftUrlChange,
  onRecheck,
  onSaveBridgeUrl,
  onCopyCommand,
}: {
  bridgeUrl: string;
  connected: boolean;
  accounts: ChatGPTAccountSummary[];
  mutatingClient: boolean;
  authPending: boolean;
  startAuthPending: boolean;
  draftUrl: string;
  checking: boolean;
  onStartAuth: (options: { clientId?: string; forceConsent?: boolean }) => void;
  onActivate: (id: string) => void;
  onDelete: (account: ChatGPTAccountSummary) => void;
  onDraftUrlChange: (url: string) => void;
  onRecheck: () => void;
  onSaveBridgeUrl: () => void;
  onCopyCommand: (command: string) => void;
}) {
  const installCommand = formatBridgeCommand(BRIDGE_SERVICE_INSTALL_COMMAND, bridgeUrl);
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/50 p-3 text-xs">
      {connected && (
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[var(--text)]">账号管理</span>
            <Button
              size="xs"
              variant="default"
              disabled={authPending || startAuthPending}
              onClick={() => onStartAuth({})}
            >
              <PlusIcon className="h-3 w-3" />
              添加其他账号
            </Button>
          </div>
          <ChatGPTAccountList
            accounts={accounts}
            busy={mutatingClient}
            authPending={authPending}
            onActivate={onActivate}
            onAuthorize={onStartAuth}
            onDelete={onDelete}
          />
        </div>
      )}

      <div className="flex flex-col gap-2">
        <span className="font-medium text-[var(--text)]">开机后台运行（可选）</span>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
          配对与登录凭证保存在本机，重启后会自动复用。如需开机自动后台启动，可在终端启用系统用户级服务（建议配合{' '}
          <code className="font-mono text-[var(--text)]">npm i -g sparktrans-bridge</code> 使用）：
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-[11px] text-[var(--text)]">
          <code>{installCommand}</code>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button size="xs" variant="default" onClick={() => onCopyCommand(installCommand)}>
            复制启用自启命令
          </Button>
          <Button size="xs" variant="ghost" onClick={() => onCopyCommand(BRIDGE_SERVICE_UNINSTALL_COMMAND)}>
            复制卸载自启命令
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-medium text-[var(--text)]">本地助手地址</span>
          <Button size="xs" variant="ghost" disabled={checking} onClick={onRecheck}>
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
            onChange={(event) => onDraftUrlChange(event.target.value)}
          />
          <Button size="xs" onClick={onSaveBridgeUrl}>
            保存地址
          </Button>
        </div>
      </div>
    </div>
  );
}
