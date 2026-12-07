import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/src/components/ui/badge';
import { Button } from '@/src/components/ui/button';
import { Card } from '@/src/components/ui/card';
import { ConfirmDialog } from '@/src/components/ui/confirm-dialog';
import { Input } from '@/src/components/ui/fields';
import { Select } from '@/src/components/ui/select';
import { DatabaseIcon, GlobeIcon, RefreshIcon } from '@/src/components/ui/icons';
import { ListRow, SectionList } from '@/src/components/ui/list';
import type { NotifyFn } from '@/src/components/ui/toast';
import {
  clearCache,
  clearDomainCache,
  deleteCache,
  listCaches,
  UNKNOWN_CACHE_DOMAIN,
  type CacheEntry,
} from '@/src/services/cache';
import { LIMITS } from '@/src/shared/constants';
import type { TranslationMode } from '@/src/shared/types';

interface CachePageProps {
  onNotify: NotifyFn;
}

interface DomainGroup {
  domain: string;
  label: string;
  entries: CacheEntry[];
  oneClickCount: number;
  immersiveCount: number;
  totalBytes: number;
  lastAccessedAt: number;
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

export function CachePage({ onNotify }: CachePageProps) {
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | TranslationMode>('all');
  const [expandedDomains, setExpandedDomains] = useState<Record<string, boolean>>({});
  const [confirmState, setConfirmState] = useState<
    | { kind: 'all' }
    | { kind: 'domain'; domain: string; label: string; mode?: TranslationMode; description: string }
    | null
  >(null);

  const cachesQuery = useQuery({
    queryKey: ['caches'],
    queryFn: listCaches,
  });

  const entries = useMemo(() => cachesQuery.data ?? [], [cachesQuery.data]);
  const loading = cachesQuery.isPending;

  const clearDomainMutation = useMutation({
    mutationFn: ({ domain, mode }: { domain: string; label: string; mode?: TranslationMode }) =>
      clearDomainCache(domain, mode),
    onSuccess: async (removed, variables) => {
      await queryClient.invalidateQueries({ queryKey: ['caches'] });
      onNotify(`已清理「${variables.label}」的 ${removed} 条缓存。`, 'success');
    },
    onError: () => onNotify('清理域名缓存失败。', 'error'),
  });

  const deleteEntryMutation = useMutation({
    mutationFn: (key: string) => deleteCache(key),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['caches'] });
      onNotify('已删除该条缓存。', 'success');
    },
    onError: () => onNotify('删除缓存失败。', 'error'),
  });

  const clearAllMutation = useMutation({
    mutationFn: clearCache,
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['caches'] });
      onNotify('已清空全部翻译缓存。', 'success');
    },
    onError: () => onNotify('清空缓存失败。', 'error'),
  });

  const busy =
    cachesQuery.isFetching ||
    clearDomainMutation.isPending ||
    deleteEntryMutation.isPending ||
    clearAllMutation.isPending;

  const filteredEntries = useMemo(() => {
    const keyword = query.trim().toLowerCase();
    return entries.filter((entry) => {
      if (modeFilter !== 'all' && entry.mode !== modeFilter) return false;
      if (!keyword) return true;
      const domain = (entry.domain || '').toLowerCase();
      const title = (entry.title || '').toLowerCase();
      const url = (entry.url || '').toLowerCase();
      return domain.includes(keyword) || title.includes(keyword) || url.includes(keyword);
    });
  }, [entries, modeFilter, query]);

  const domainGroups = useMemo<DomainGroup[]>(() => {
    const map = new Map<string, CacheEntry[]>();
    for (const entry of filteredEntries) {
      const key = entry.domain || UNKNOWN_CACHE_DOMAIN;
      const list = map.get(key) ?? [];
      list.push(entry);
      map.set(key, list);
    }
    return [...map.entries()]
      .map(([domain, list]) => {
        const sorted = [...list].sort((a, b) => b.accessedAt - a.accessedAt);
        return {
          domain,
          label: domain === UNKNOWN_CACHE_DOMAIN ? '未记录域名（历史缓存）' : domain,
          entries: sorted,
          oneClickCount: sorted.filter((item) => item.mode === 'one_click').length,
          immersiveCount: sorted.filter((item) => item.mode === 'immersive').length,
          totalBytes: sorted.reduce((sum, item) => sum + item.size, 0),
          lastAccessedAt: sorted[0]?.accessedAt ?? 0,
        };
      })
      .sort((a, b) => b.lastAccessedAt - a.lastAccessedAt);
  }, [filteredEntries]);

  const totalBytes = entries.reduce((sum, item) => sum + item.size, 0);
  const totalDomains = new Set(entries.map((item) => item.domain || UNKNOWN_CACHE_DOMAIN)).size;

  const handleClearDomain = (group: DomainGroup) => {
    const modeText = modeFilter === 'one_click' ? '一键翻译' : modeFilter === 'immersive' ? '沉浸阅读' : '';
    const mode = modeFilter === 'all' ? undefined : modeFilter;
    const total = entries.filter(
      (entry) => (entry.domain || UNKNOWN_CACHE_DOMAIN) === group.domain && (!mode || entry.mode === mode),
    ).length;
    const hidden = total - group.entries.length;
    const description = `将清空「${group.label}」的 ${total} 条${modeText}缓存。${hidden ? `其中 ${hidden} 条未显示在当前搜索结果中。` : ''}`;
    setConfirmState({ kind: 'domain', domain: group.domain, label: group.label, mode, description });
  };

  const handleClearAll = () => {
    if (!entries.length) return;
    setConfirmState({ kind: 'all' });
  };

  const executeConfirm = () => {
    const current = confirmState;
    setConfirmState(null);
    if (!current) return;
    if (current.kind === 'all') {
      clearAllMutation.mutate();
    } else {
      clearDomainMutation.mutate({
        domain: current.domain,
        label: current.label,
        mode: current.mode,
      });
    }
  };

  const handleRefresh = async () => {
    const result = await cachesQuery.refetch();
    if (result.isError) onNotify('刷新缓存列表失败。', 'error');
    else onNotify(`已刷新缓存列表（共 ${result.data?.length ?? 0} 条）。`, 'success');
  };

  const toggleExpand = (domain: string) => {
    setExpandedDomains((prev) => ({ ...prev, [domain]: !prev[domain] }));
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-[var(--text-muted)]">
          按网站域名管理本地 IndexedDB 翻译缓存；超出 {LIMITS.defaultCacheEntries} 条或 {LIMITS.defaultCacheMegabytes}{' '}
          MB 时按最近访问时间自动淘汰。
        </p>
        <div className="flex shrink-0 items-center gap-2">
          <Button size="sm" disabled={busy} onClick={() => void handleRefresh()}>
            <RefreshIcon className="h-3.5 w-3.5" />
            {cachesQuery.isFetching ? '刷新中…' : '刷新'}
          </Button>
          <Button variant="destructive" size="sm" disabled={busy || entries.length === 0} onClick={handleClearAll}>
            清空全部
          </Button>
        </div>
      </div>

      {/* 概览指标 */}
      <div className="grid grid-cols-3 gap-4">
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">缓存条目</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--text)]">
            {entries.length}
            <span className="ml-1 text-xs font-normal text-[var(--text-muted)]">/ {LIMITS.defaultCacheEntries}</span>
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">占用空间</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--text)]">
            {formatBytes(totalBytes)}
            <span className="ml-1 text-xs font-normal text-[var(--text-muted)]">
              / {LIMITS.defaultCacheMegabytes} MB
            </span>
          </div>
        </Card>
        <Card className="px-4 py-3">
          <div className="text-[11px] text-[var(--text-muted)]">覆盖域名</div>
          <div className="mt-1 text-lg font-semibold tabular-nums text-[var(--text)]">{totalDomains}</div>
        </Card>
      </div>

      {/* 筛选栏 */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="min-w-[200px] flex-1">
          <Input
            aria-label="搜索域名或页面标题"
            placeholder="搜索域名、页面标题或 URL…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </div>
        <div className="w-36 shrink-0">
          <Select
            ariaLabel="筛选翻译模式"
            value={modeFilter}
            onValueChange={(value) => setModeFilter(value as 'all' | TranslationMode)}
            options={[
              { value: 'all', label: '全部模式' },
              { value: 'one_click', label: '一键翻译' },
              { value: 'immersive', label: '沉浸阅读' },
            ]}
          />
        </div>
      </div>

      {/* 按域名分组列表 */}
      {loading ? (
        <Card className="py-10 text-center text-xs text-[var(--text-muted)]">正在加载缓存索引…</Card>
      ) : cachesQuery.isError ? (
        <Card className="flex flex-col items-center justify-center gap-3 py-10 text-center">
          <p className="text-xs text-rose-600">无法读取本地缓存记录。</p>
          <Button size="xs" onClick={() => void handleRefresh()}>
            重试
          </Button>
        </Card>
      ) : domainGroups.length === 0 ? (
        <Card className="flex flex-col items-center justify-center py-10 text-center">
          <div className="mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-[var(--surface-muted)] text-[var(--text-muted)]">
            <DatabaseIcon className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-[var(--text)]">
            {entries.length === 0 ? '暂无任何翻译缓存' : '没有匹配的缓存记录'}
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)]">
            {entries.length === 0
              ? '翻译网页后，译文结果会按域名自动保存在这里供秒开复用。'
              : '请尝试调整域名搜索关键词或模式筛选条件。'}
          </p>
        </Card>
      ) : (
        <SectionList>
          {domainGroups.map((group) => {
            const expanded = Boolean(expandedDomains[group.domain]);
            return (
              <div key={group.domain}>
                <ListRow
                  icon={<GlobeIcon className="h-4 w-4" />}
                  title={
                    <>
                      <span>{group.label}</span>
                      <Badge>{group.entries.length} 条</Badge>
                    </>
                  }
                  description={
                    <span className="truncate">
                      一键 {group.oneClickCount} 条 · 沉浸 {group.immersiveCount} 条 · {formatBytes(group.totalBytes)} ·
                      最近访问 {formatTime(group.lastAccessedAt)}
                    </span>
                  }
                  right={
                    <>
                      <Button size="xs" variant="ghost" onClick={() => toggleExpand(group.domain)}>
                        {expanded ? '收起明细' : '查看明细'}
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        disabled={busy}
                        className="hover:text-rose-600"
                        onClick={() => handleClearDomain(group)}
                      >
                        清空
                      </Button>
                    </>
                  }
                />
                {expanded && (
                  <div className="border-t border-[var(--border)] bg-[var(--surface-muted)]/35 px-4 py-2.5 space-y-2">
                    {group.entries.map((entry) => {
                      const itemCount = Object.keys(entry.results).length;
                      return (
                        <div
                          key={entry.key}
                          className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-xs"
                        >
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-2">
                              <Badge variant={entry.mode === 'immersive' ? 'success' : 'neutral'}>
                                {entry.mode === 'immersive' ? '沉浸' : '一键'}
                              </Badge>
                              <span className="truncate font-medium text-[var(--text)]">
                                {entry.title || entry.url || `缓存键 ${entry.key.slice(0, 12)}…`}
                              </span>
                            </div>
                            <div className="truncate text-[11px] text-[var(--text-muted)]">
                              {entry.url ? `${entry.url} · ` : ''}
                              {itemCount} 项译文 · {formatBytes(entry.size)} · {formatTime(entry.accessedAt)}
                            </div>
                          </div>
                          <Button
                            size="xs"
                            variant="ghost"
                            disabled={busy}
                            className="shrink-0 hover:text-rose-600"
                            onClick={() => deleteEntryMutation.mutate(entry.key)}
                          >
                            删除
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </SectionList>
      )}

      <ConfirmDialog
        open={Boolean(confirmState)}
        onOpenChange={(open) => {
          if (!open) setConfirmState(null);
        }}
        title={confirmState?.kind === 'all' ? '清空全部翻译缓存' : '清空域名缓存'}
        description={
          confirmState?.kind === 'all'
            ? `确定清空本地全部 ${entries.length} 条翻译缓存？`
            : confirmState?.kind === 'domain'
              ? confirmState.description
              : ''
        }
        confirmLabel="清空"
        onConfirm={executeConfirm}
      />
    </div>
  );
}
