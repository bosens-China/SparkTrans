import { bridgePairingExchangeInputSchema } from '@sparktrans/shared';
import { Button } from '@/src/components/ui/button';
import { Input } from '@/src/components/ui/fields';
import { ShieldIcon } from '@/src/components/ui/icons';

export function BridgePairingForm({
  value,
  onChange,
  pending,
  onPair,
}: {
  value: string;
  onChange: (value: string) => void;
  pending: boolean;
  onPair: () => void;
}) {
  const canPair = !pending && bridgePairingExchangeInputSchema.safeParse({ code: value }).success;
  return (
    <form
      className="flex flex-col gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface-muted)]/60 p-3.5 text-xs"
      onSubmit={(event) => {
        event.preventDefault();
        if (canPair) {
          onPair();
        }
      }}
    >
      <div className="space-y-1">
        <p className="leading-relaxed text-[var(--text-muted)]">输入本地助手终端显示的 8 位数字配对码。</p>
        <p className="text-[11px] leading-relaxed text-[var(--text-muted)]/90">
          仅首次连接需要填写；配对成功后凭证会保存在本机，关机重启只需启动助手即可自动重连。
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          type="text"
          inputMode="numeric"
          autoComplete="off"
          className="min-w-[200px] flex-1 font-mono"
          placeholder="粘贴终端显示的 8 位数字"
          aria-label="本地助手配对码"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
        <Button type="submit" size="sm" variant="primary" disabled={!canPair}>
          <ShieldIcon className="h-3.5 w-3.5" />
          {pending ? '连接中…' : '配对并连接'}
        </Button>
      </div>
    </form>
  );
}
