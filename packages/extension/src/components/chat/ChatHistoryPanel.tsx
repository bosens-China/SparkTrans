import { useEffect, useMemo, useRef, useState } from 'react';
import type { ChatConversationSummary, ChatStorageStats } from '@/src/shared/chat-types';
import { BrandLogo, EditIcon, NewChatIcon, PinIcon, SearchIcon, SidebarIcon, TrashIcon } from './ChatIcons';

interface ChatHistoryPanelProps {
  conversations: ChatConversationSummary[];
  stats: ChatStorageStats | null;
  currentDomain: string;
  activeConversationId: string | null;
  onSelect: (id: string) => void;
  onCreateNew: () => void;
  onTogglePin: (id: string, pinned: boolean) => void;
  onRename: (id: string, title: string) => void;
  onRequestDelete: (id: string, title: string) => void;
  onOpenStorageManager: () => void;
  onCollapse: () => void;
}

function formatStorageSize(bytes: number): string {
  if (bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function dateGroupLabel(timestamp: number): string {
  const now = new Date();
  const target = new Date(timestamp);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (timestamp >= startOfToday) return '今天';
  if (timestamp >= startOfToday - 7 * 86_400_000) return '近 7 天';
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, '0')}`;
}

export function ChatHistoryPanel({
  conversations,
  stats,
  currentDomain,
  activeConversationId,
  onSelect,
  onCreateNew,
  onTogglePin,
  onRename,
  onRequestDelete,
  onOpenStorageManager,
  onCollapse,
}: ChatHistoryPanelProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) searchInputRef.current?.focus();
  }, [searchOpen]);

  // Only show current domain's conversations sorted strictly in reverse chronological order.
  const groups = useMemo(() => {
    const kw = query.trim().toLowerCase();
    const list = conversations
      .filter((item) => item.domain === currentDomain)
      .filter((item) => {
        if (!kw) return true;
        return (
          item.title.toLowerCase().includes(kw) ||
          item.url.toLowerCase().includes(kw) ||
          item.preview.toLowerCase().includes(kw)
        );
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const bucketMap = new Map<string, ChatConversationSummary[]>();
    for (const item of list) {
      const label = dateGroupLabel(item.updatedAt);
      const bucket = bucketMap.get(label) ?? [];
      bucket.push(item);
      bucketMap.set(label, bucket);
    }
    return [...bucketMap.entries()];
  }, [conversations, currentDomain, query]);

  const commitRename = (id: string) => {
    const trimmed = editTitle.trim();
    setEditingId(null);
    if (trimmed) onRename(id, trimmed);
  };

  return (
    <aside className="sidebar" aria-label="当前域名历史对话">
      <div className="sidebar-top">
        <div className="sidebar-brand-row">
          <div className="sidebar-brand">
            <BrandLogo size={20} />
            <span className="sidebar-brand-name">SparkTrans</span>
          </div>
          <div className="sidebar-top-actions">
            <button
              type="button"
              className="icon-btn sm"
              data-active={searchOpen}
              aria-label="搜索对话"
              data-tip="搜索当前网站对话"
              data-tip-pos="bottom"
              onClick={() => {
                setSearchOpen((v) => !v);
                if (searchOpen) setQuery('');
              }}
            >
              <SearchIcon size={15} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              className="icon-btn sm"
              aria-label="收起侧边栏"
              data-tip="收起侧边栏"
              data-tip-pos="bottom"
              onClick={onCollapse}
            >
              <SidebarIcon size={15} strokeWidth={1.85} />
            </button>
          </div>
        </div>

        <button type="button" className="new-chat-pill" onClick={onCreateNew}>
          <NewChatIcon size={15} strokeWidth={1.85} />
          <span>开启新对话</span>
        </button>

        <div className="search-slot" data-open={searchOpen} aria-hidden={!searchOpen}>
          <div className="search-slot-inner">
            <div className="search-wrap">
              <SearchIcon size={13} strokeWidth={1.85} className="search-icon" />
              <input
                ref={searchInputRef}
                type="search"
                className="search-input"
                tabIndex={searchOpen ? 0 : -1}
                placeholder="搜索历史对话…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
          </div>
        </div>
      </div>

      <div className="history-list">
        {groups.length === 0 ? (
          <div className="sidebar-empty">
            <div>{query ? '没有匹配的对话' : '当前网站暂无历史对话'}</div>
          </div>
        ) : (
          groups.map(([label, items]) => (
            <div key={label} className="time-group">
              <div className="time-heading">{label}</div>
              {items.map((item) => (
                <div
                  key={item.id}
                  className="conv-item"
                  data-active={item.id === activeConversationId}
                  data-editing={editingId === item.id}
                  onClick={() => {
                    if (editingId !== item.id) onSelect(item.id);
                  }}
                >
                  <div className="conv-main">
                    {editingId === item.id ? (
                      <input
                        type="text"
                        className="rename-input"
                        autoFocus
                        value={editTitle}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => setEditTitle(e.target.value)}
                        onBlur={() => commitRename(item.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') commitRename(item.id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                      />
                    ) : (
                      <div className="conv-title">
                        {item.pinned && <PinIcon size={11} className="pin-mark" />}
                        <span data-tip={item.title} data-tip-truncate="true">
                          {item.title}
                        </span>
                      </div>
                    )}
                  </div>
                  {editingId !== item.id && (
                    <div className="conv-ops" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="op-icon-btn"
                        data-pinned={item.pinned}
                        aria-label={item.pinned ? '取消置顶' : '置顶对话'}
                        data-tip={item.pinned ? '取消置顶' : '置顶对话（不受自动清理影响）'}
                        onClick={() => onTogglePin(item.id, !item.pinned)}
                      >
                        <PinIcon size={12} strokeWidth={1.9} />
                      </button>
                      <button
                        type="button"
                        className="op-icon-btn"
                        aria-label="重命名"
                        data-tip="重命名"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditTitle(item.title);
                        }}
                      >
                        <EditIcon size={12} strokeWidth={1.9} />
                      </button>
                      <button
                        type="button"
                        className="op-icon-btn danger"
                        aria-label="删除对话"
                        data-tip="删除对话"
                        onClick={() => onRequestDelete(item.id, item.title)}
                      >
                        <TrashIcon size={12} strokeWidth={1.9} />
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          ))
        )}
      </div>

      <div className="history-footer">
        <span
          className="footer-usage"
          data-tip={
            stats
              ? `全部网站共 ${stats.conversationCount} 条对话，已用 ${formatStorageSize(stats.totalBytes)} / 100 MB`
              : '本地对话存储占用'
          }
        >
          {stats ? `本地存储 ${formatStorageSize(stats.totalBytes)} / 100 MB` : '本地存储'}
        </span>
        <button
          type="button"
          className="footer-link"
          data-tip="在设置中管理全部聊天记录"
          onClick={onOpenStorageManager}
        >
          管理
        </button>
      </div>
    </aside>
  );
}
