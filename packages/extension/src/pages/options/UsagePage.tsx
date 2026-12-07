import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { Card } from '@/src/components/ui/card';
import { ChartIcon } from '@/src/components/ui/icons';
import { localDay, type UsageRecord } from '@/src/services/usage';

export function UsagePage({ usage, hasChatGPTProfile = false }: { usage: UsageRecord[]; hasChatGPTProfile?: boolean }) {
  const today = localDay(new Date());
  const nonCache = usage.filter((item) => !item.cacheHit);
  const cacheHits = usage.filter((item) => item.cacheHit).length;
  const todayTokens = nonCache
    .filter((item) => item.day === today)
    .reduce((sum, item) => sum + item.input + item.output, 0);
  const totalTokens = nonCache.reduce((sum, item) => sum + item.input + item.output, 0);
  const chatTokens = nonCache
    .filter((item) => item.source === 'chat')
    .reduce((sum, item) => sum + item.input + item.output, 0);

  const totals = Object.values(
    nonCache.reduce<Record<string, { day: string; model: string; input: number; output: number; estimated: boolean }>>(
      (groups, item) => {
        const key = JSON.stringify([item.day, item.model]);
        const group = groups[key] ?? { day: item.day, model: item.model, input: 0, output: 0, estimated: false };
        group.input += item.input;
        group.output += item.output;
        group.estimated ||= item.estimated;
        groups[key] = group;
        return groups;
      },
      {},
    ),
  ).sort((a, b) => b.day.localeCompare(a.day));

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-[var(--text-muted)]">
          所有 Token 用量按本地日期与模型统计，未返回真实用量的兼容接口自动按字符估算并标记。
        </p>
        {hasChatGPTProfile && (
          <a
            href={BRIDGE_DEFAULTS.chatgptUsageUrl}
            target="_blank"
            rel="noreferrer"
            className="text-xs font-medium text-[var(--text)] underline underline-offset-2"
          >
            管理 ChatGPT 用量
          </a>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">今日用量</div>
          <div className="mt-1 text-xl font-semibold tracking-tight text-[var(--text)]">
            {todayTokens.toLocaleString()} <span className="text-xs font-normal text-[var(--text-muted)]">tokens</span>
          </div>
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">累计用量</div>
          <div className="mt-1 text-xl font-semibold tracking-tight text-[var(--text)]">
            {totalTokens.toLocaleString()} <span className="text-xs font-normal text-[var(--text-muted)]">tokens</span>
          </div>
          {chatTokens > 0 && (
            <div className="mt-1 text-[11px] text-[var(--text-muted)]">
              其中 AI 聊天 {chatTokens.toLocaleString()} tokens
            </div>
          )}
        </Card>
        <Card className="p-4">
          <div className="text-xs text-[var(--text-muted)]">缓存命中</div>
          <div className="mt-1 text-xl font-semibold tracking-tight text-[var(--text)]">
            {cacheHits.toLocaleString()} <span className="text-xs font-normal text-[var(--text-muted)]">次</span>
          </div>
        </Card>
      </div>

      {totals.length ? (
        <div className="overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)]">
          <table className="w-full border-collapse text-left text-[13px]">
            <thead>
              <tr className="border-b border-[var(--border)] bg-[var(--surface-muted)]/60 text-xs font-medium text-[var(--text-muted)]">
                <th className="px-4 py-2.5">日期</th>
                <th className="px-4 py-2.5">模型</th>
                <th className="px-4 py-2.5">输入 Token</th>
                <th className="px-4 py-2.5">输出 Token</th>
                <th className="px-4 py-2.5">来源</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[var(--border)]">
              {totals.map((item) => (
                <tr key={`${item.day}-${item.model}`} className="hover:bg-[var(--surface-hover)]/50">
                  <td className="px-4 py-2.5 text-[var(--text)]">{item.day}</td>
                  <td className="px-4 py-2.5 font-mono text-xs text-[var(--text)]">{item.model}</td>
                  <td className="px-4 py-2.5 text-[var(--text)]">{item.input.toLocaleString()}</td>
                  <td className="px-4 py-2.5 text-[var(--text)]">{item.output.toLocaleString()}</td>
                  <td className="px-4 py-2.5 text-xs text-[var(--text-muted)]">
                    {item.estimated ? '含估算值' : '接口返回'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <Card className="flex flex-col items-center justify-center py-10 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--text-muted)]">
            <ChartIcon className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text)]">暂无用量记录</p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">完成网页翻译或连接测试后，将在此按天汇总 Token 消耗。</p>
        </Card>
      )}
    </div>
  );
}
