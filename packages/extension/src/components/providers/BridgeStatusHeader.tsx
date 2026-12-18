import { BRIDGE_DEFAULTS, type ChatGPTAccountSummary } from '@sparktrans/shared';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { RefreshIcon, SettingsIcon, SparkIcon } from '@/src/components/ui/icons';
import { StatusDot } from '@/src/components/ui/list';

export const BRIDGE_START_COMMAND = 'npx sparktrans-bridge';
export const BRIDGE_SERVICE_INSTALL_COMMAND = 'npx sparktrans-bridge service install';
export const BRIDGE_SERVICE_UNINSTALL_COMMAND = 'npx sparktrans-bridge service uninstall';

export function formatBridgeCommand(baseCommand: string, bridgeUrl: string): string {
  try {
    const parsed = new URL(bridgeUrl.trim());
    if (!['http:', 'https:'].includes(parsed.protocol)) return baseCommand;
    const rawPort = parsed.port || (parsed.protocol === 'https:' ? '443' : '80');
    const port = Number(rawPort);
    if (!Number.isInteger(port) || port < 1 || port > 65535 || port === BRIDGE_DEFAULTS.port) {
      return baseCommand;
    }
    return `${baseCommand} --port ${port}`;
  } catch {
    return baseCommand;
  }
}

export function BridgeStatusBadge({
  checking,
  online,
  pairingRequired,
  needsPairing,
  statusError,
  activeAccount,
}: {
  checking: boolean;
  online: boolean;
  pairingRequired: boolean;
  needsPairing: boolean;
  statusError: boolean;
  activeAccount?: ChatGPTAccountSummary;
}) {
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
  if (!pairingRequired) {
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
  if (statusError) {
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
}

export function BridgeCardHeader({
  checking,
  online,
  pairingRequired,
  needsPairing,
  statusError,
  activeAccount,
  connected,
  activeReady,
  manageOpen,
  onRecheck,
  onToggleManage,
}: {
  checking: boolean;
  online: boolean;
  pairingRequired: boolean;
  needsPairing: boolean;
  statusError: boolean;
  activeAccount?: ChatGPTAccountSummary;
  connected: boolean;
  activeReady: boolean;
  manageOpen: boolean;
  onRecheck: () => void;
  onToggleManage: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-zinc-900 text-white dark:bg-zinc-100 dark:text-zinc-900">
          <SparkIcon className="h-3.5 w-3.5" />
        </div>
        <span className="text-sm font-semibold text-[var(--text)]">ChatGPT 套餐</span>
        <BridgeStatusBadge
          checking={checking}
          online={online}
          pairingRequired={pairingRequired}
          needsPairing={needsPairing}
          statusError={statusError}
          activeAccount={activeAccount}
        />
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
        {(!online || needsPairing || statusError) && (
          <Button size="xs" variant="ghost" disabled={checking} onClick={onRecheck}>
            <RefreshIcon className="h-3 w-3" />
            重新检测
          </Button>
        )}
        <Button
          size="xs"
          variant={manageOpen ? 'secondary' : 'ghost'}
          aria-expanded={manageOpen}
          onClick={onToggleManage}
        >
          <SettingsIcon className="h-3 w-3" />
          {online ? '管理' : '设置'}
        </Button>
      </div>
    </div>
  );
}

export function BridgeOfflineGuide({
  bridgeUrl,
  hasSavedPairing,
  onCopyCommand,
}: {
  bridgeUrl: string;
  hasSavedPairing: boolean;
  onCopyCommand: (command: string) => void;
}) {
  const startCommand = formatBridgeCommand(BRIDGE_START_COMMAND, bridgeUrl);
  const installCommand = formatBridgeCommand(BRIDGE_SERVICE_INSTALL_COMMAND, bridgeUrl);
  return (
    <div className="space-y-2.5 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3 text-xs text-[var(--text-muted)]">
      <p className="leading-relaxed">
        {hasSavedPairing
          ? '本地助手当前未运行。重新启动后会自动恢复上次的配对与登录状态，无需重新填写配对码：'
          : '可选功能：不启动也可在下方直接配置 API Key。如需使用 ChatGPT 订阅额度，在终端运行后点击“重新检测”：'}
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-2 font-mono text-[12px] text-[var(--text)]">
        <code>{startCommand}</code>
        <Button size="xs" variant="ghost" onClick={() => onCopyCommand(startCommand)}>
          复制命令
        </Button>
      </div>
      <div className="space-y-1.5 border-t border-[var(--border)]/70 pt-2">
        <p className="text-[11px] leading-relaxed">
          {hasSavedPairing
            ? '不想每次关机重启后手动启动？可在终端执行一次下方命令启用开机后台运行（随时可卸载）：'
            : '配对一次后凭证会保存在本机，重启自动复用。如需开机自动在后台运行，可执行：'}
        </p>
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 py-1.5 font-mono text-[11px] text-[var(--text)]">
          <code>{installCommand}</code>
          <Button size="xs" variant="ghost" onClick={() => onCopyCommand(installCommand)}>
            复制常驻命令
          </Button>
        </div>
      </div>
    </div>
  );
}
