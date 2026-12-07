import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card, CardDescription, CardTitle } from '@/src/components/ui/card';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { Input } from '@/src/components/ui/fields';
import { GlobeIcon, RefreshIcon, SparkIcon, TrashIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList } from '@/src/components/ui/list';
import { Switch } from '@/src/components/ui/switch';
import type { NotifyFn } from '@/src/components/ui/toast';
import {
  clearAllConversations,
  clearDomainConversations,
  deleteConversation,
  listConversations,
} from '@/src/services/chat-store';
import { defaultChatSettings, type ChatSettings, type Settings } from '@/src/services/config';
import type { ChatConversationSummary } from '@/src/shared/chat-types';

interface ChatPageProps {
  settings: Settings;
  saving: boolean;
  onUpdateChat: (patch: Partial<ChatSettings>) => Promise<boolean>;
  onNotify: NotifyFn;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function ChatPage({ settings, saving, onUpdateChat, onNotify }: ChatPageProps) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [confirmState, setConfirmState] = useState<
    | { kind: 'all' }
    | { kind: 'domain'; domain: string; count: number }
    | { kind: 'single'; id: string; title: string }
    | null
  >(null);

  const chat = settings.chatSettings;
  const listQuery = useQuery({
    queryKey: ['chat-conversations'],
    queryFn: () => listConversations(),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => deleteConversation(id),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['chat-conversations'] });
      onNotify('已删除该条对话。', 'success');
    },
    onError: () => onNotify('删除对话失败。', 'error'),
  });

  const clearDomainMutation = useMutation({
    mutationFn: (domain: string) => clearDomainConversations(domain),
    onSuccess: async (removed, domain) => {
      await queryClient.invalidateQueries({ queryKey: ['chat-conversations'] });
      onNotify(`已清理「${domain}」下的 ${removed} 条对话。`, 'success');
    },
    onError: () => onNotify('清理域名对话失败。', 'error'),
  });

  const clearAllMutation = useMutation({
    mutationFn: clearAllConversations,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['chat-conversations'] });
      onNotify('已清空全部本地 AI 聊天记录。', 'success');
    },
    onError: () => onNotify('清空对话记录失败。', 'error'),
  });

  const conversations = useMemo(() => listQuery.data?.conversations ?? [], [listQuery.data]);
  const stats = listQuery.data?.stats;

  const grouped = useMemo(() => {
    const kw = query.trim().toLowerCase();
    const filtered = conversations.filter((c) => {
      if (!kw) return true;
      return (
        c.domain.toLowerCase().includes(kw) ||
        c.url.toLowerCase().includes(kw) ||
        c.title.toLowerCase().includes(kw) ||
        c.preview.toLowerCase().includes(kw)
      );
    });
    const map = new Map<string, { domain: string; totalBytes: number; items: ChatConversationSummary[] }>();
    for (const item of filtered) {
      const group = map.get(item.domain) ?? { domain: item.domain, totalBytes: 0, items: [] };
      group.totalBytes += item.size;
      group.items.push(item);
      map.set(item.domain, group);
    }
    return [...map.values()].sort((a, b) => b.totalBytes - a.totalBytes);
  }, [conversations, query]);

  const usageRatio = stats ? Math.min(100, Math.round((stats.totalBytes / stats.limitBytes) * 100)) : 0;

  return (
    <div className="flex flex-col gap-5">
      <p className="text-xs leading-relaxed text-[var(--text-muted)]">
        配置网页内悬浮 AI 图标、默认页面正文注入，以及管理保存在本地 IndexedDB（独立 100 MB 上限）的 URL 层级对话历史。
      </p>

      <Card className="flex flex-col gap-4">
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]">
            <SparkIcon className="h-4 w-4" />
          </div>
          <div>
            <CardTitle>网页入口与上下文设置</CardTitle>
            <CardDescription>仅在已配置有效模型供应商的普通网页上显示悬浮图标。</CardDescription>
          </div>
        </div>

        <SectionList>
          <ListRow
            title="显示网页悬浮 AI 图标"
            description="关闭后仍可从扩展弹窗或网页右键菜单随时打开 AI 聊天分栏。"
            right={
              <Switch
                checked={chat.fabEnabled}
                disabled={saving}
                aria-label="显示网页悬浮 AI 图标"
                onCheckedChange={(checked) => {
                  void onUpdateChat({ fabEnabled: checked }).then((ok) => {
                    if (ok) onNotify(checked ? '已开启网页悬浮 AI 图标。' : '已全局关闭网页悬浮 AI 图标。', 'success');
                  });
                }}
              />
            }
          />
          <ListRow
            title="重置悬浮图标停靠位置"
            description={`当前全局停靠：${chat.fabPosition.side === 'left' ? '左侧' : '右侧'} · 距顶 ${chat.fabPosition.topPercent}%`}
            right={
              <Button
                size="xs"
                disabled={saving}
                onClick={() => {
                  void onUpdateChat({ fabPosition: defaultChatSettings.fabPosition }).then((ok) => {
                    if (ok) onNotify('已重置悬浮图标到默认位置。', 'success');
                  });
                }}
              >
                恢复默认位置
              </Button>
            }
          />
        </SectionList>

        {chat.hiddenDomains.length > 0 && (
          <div className="flex flex-col gap-2 pt-1">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[var(--text)]">
                已隐藏悬浮图标的网站（{chat.hiddenDomains.length}）
              </span>
              <Button
                size="xs"
                variant="ghost"
                disabled={saving}
                onClick={() => {
                  void onUpdateChat({ hiddenDomains: [] }).then((ok) => {
                    if (ok) onNotify('已恢复全部网站的悬浮图标显示。', 'success');
                  });
                }}
              >
                全部恢复
              </Button>
            </div>
            <div className="flex flex-wrap gap-2">
              {chat.hiddenDomains.map((domain) => (
                <span
                  key={domain}
                  className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border)] bg-[var(--surface-muted)] px-2.5 py-1 text-xs text-[var(--text)]"
                >
                  {domain}
                  <button
                    type="button"
                    className="cursor-pointer text-[var(--text-muted)] hover:text-[var(--text)]"
                    aria-label={`恢复 ${domain}`}
                    onClick={() => {
                      const next = chat.hiddenDomains.filter((d) => d !== domain);
                      void onUpdateChat({ hiddenDomains: next }).then((ok) => {
                        if (ok) onNotify(`已恢复 ${domain} 的悬浮图标。`, 'success');
                      });
                    }}
                  >
                    ✕
                  </button>
                </span>
              ))}
            </div>
          </div>
        )}
      </Card>

      <Card className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle>本地对话存储（IndexedDB · 100 MB 上限）</CardTitle>
            <CardDescription>
              已用 {formatBytes(stats?.totalBytes ?? 0)} / {formatBytes(stats?.limitBytes ?? 100 * 1024 * 1024)} · 共{' '}
              {stats?.conversationCount ?? 0} 条对话
              {stats?.nearLimit ? '（已超过 90%，建议及时清理）' : ''}
            </CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <Button size="xs" onClick={() => void listQuery.refetch()}>
              <RefreshIcon className="h-3.5 w-3.5" />
              刷新
            </Button>
            <Button
              size="xs"
              variant="destructive"
              disabled={conversations.length === 0 || clearAllMutation.isPending}
              onClick={() => setConfirmState({ kind: 'all' })}
            >
              <TrashIcon className="h-3.5 w-3.5" />
              清空全部
            </Button>
          </div>
        </div>

        <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-muted)]">
          <div
            className="h-full rounded-full bg-[var(--text)] transition-all"
            style={{ width: `${Math.max(usageRatio, conversations.length ? 2 : 0)}%` }}
          />
        </div>

        <Input
          type="search"
          aria-label="搜索对话"
          placeholder="按域名、网址或对话标题筛选…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />

        {grouped.length === 0 ? (
          <div className="py-6 text-center text-xs text-[var(--text-muted)]">
            {conversations.length === 0 ? '暂无本地 AI 聊天记录。' : '没有匹配的对话记录。'}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            {grouped.map((group) => (
              <div key={group.domain} className="rounded-xl border border-[var(--border)] bg-[var(--surface)]">
                <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] bg-[var(--surface-muted)]/50 px-3.5 py-2">
                  <div className="flex items-center gap-2 text-xs font-medium text-[var(--text)]">
                    <GlobeIcon className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                    <span>{group.domain}</span>
                    <Badge>{group.items.length} 条</Badge>
                    <span className="text-[11px] font-normal text-[var(--text-muted)]">
                      {formatBytes(group.totalBytes)}
                    </span>
                  </div>
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => setConfirmState({ kind: 'domain', domain: group.domain, count: group.items.length })}
                  >
                    清理此域名
                  </Button>
                </div>
                <div className="divide-y divide-[var(--border)]">
                  {group.items.map((item) => (
                    <div key={item.id} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium text-[var(--text)]">
                          {item.pinned ? '📌 ' : ''}
                          {item.title}
                        </div>
                        <div className="truncate text-[11px] text-[var(--text-muted)]" title={item.url}>
                          {item.url} · {item.messageCount} 条消息 · {formatTime(item.updatedAt)} ·{' '}
                          {formatBytes(item.size)}
                        </div>
                      </div>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={deleteMutation.isPending}
                        onClick={() => setConfirmState({ kind: 'single', id: item.id, title: item.title })}
                      >
                        删除
                      </Button>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      <ConfirmDialog
        open={confirmState !== null}
        onOpenChange={(open) => {
          if (!open) setConfirmState(null);
        }}
        title={
          confirmState?.kind === 'all'
            ? '清空全部 AI 聊天记录？'
            : confirmState?.kind === 'single'
              ? '删除这条对话？'
              : `清理「${confirmState?.domain}」的对话？`
        }
        description={
          confirmState?.kind === 'all'
            ? '此操作将删除本地 IndexedDB 中所有网站的对话（包括已置顶对话），且不可恢复。'
            : confirmState?.kind === 'single'
              ? `将永久删除「${confirmState.title}」，删除后无法恢复。`
              : `将删除该域名下的 ${confirmState?.count ?? 0} 条对话记录，且不可恢复。`
        }
        confirmLabel="确认删除"
        destructive
        onConfirm={() => {
          if (!confirmState) return;
          if (confirmState.kind === 'all') clearAllMutation.mutate();
          else if (confirmState.kind === 'single') deleteMutation.mutate(confirmState.id);
          else clearDomainMutation.mutate(confirmState.domain);
          setConfirmState(null);
        }}
      />
    </div>
  );
}
