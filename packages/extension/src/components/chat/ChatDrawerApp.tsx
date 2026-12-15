import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { collectChatPageContext } from '@/src/dom/dom-tools';
import {
  savePageChatPreference,
  defaults,
  readSettings,
  resolveReadyProfile,
  settingsSchema,
  type Settings,
} from '@/src/services/config';
import {
  cancelChatMessage,
  deleteChatConversation,
  fetchActiveChatRun,
  fetchChatConversation,
  fetchChatList,
  startChatMessage,
  subscribeChatRun,
  updateChatConversationMeta,
} from '@/src/shared/chat-messages';
import type {
  ChatConversation,
  ChatConversationSummary,
  ChatMessage,
  ChatRunSnapshot,
  ChatStorageStats,
} from '@/src/shared/chat-types';
import { LIMITS, TIMINGS } from '@/src/shared/constants';
import { pageRouteKey } from '@/src/shared/urls';
import { ChatComposer } from './ChatComposer';
import { ChatConfirmDialog } from './ChatConfirmDialog';
import { ChatDrawerHeader } from './ChatDrawerHeader';
import { ChatHistoryPanel } from './ChatHistoryPanel';
import { ChatMessageList } from './ChatMessageList';
import { ChatTooltipHost } from './ChatTooltip';

interface ChatDrawerAppProps {
  open: boolean;
  openSession?: number;
  theme: 'light' | 'dark';
  pageUrl: string;
  onClose: () => void;
  onLayoutChange: (width: number, dragging: boolean) => void;
}

export function ChatDrawerApp({ open, openSession = 0, theme, pageUrl, onClose, onLayoutChange }: ChatDrawerAppProps) {
  const [settings, setSettings] = useState<Settings>(defaults);
  const [conversations, setConversations] = useState<ChatConversationSummary[]>([]);
  const [stats, setStats] = useState<ChatStorageStats | null>(null);
  const [activeConv, setActiveConv] = useState<ChatConversation | null>(null);
  const [activeRun, setActiveRun] = useState<ChatRunSnapshot | null>(null);
  const [expandedSession, setExpandedSession] = useState<number | null>(null);
  const sidebarOpen = expandedSession === openSession;
  const [drawerWidth, setDrawerWidth] = useState<number>(LIMITS.chatDrawerDefaultWidth);
  const [dragging, setDragging] = useState(false);
  const [viewportWidth, setViewportWidth] = useState<number>(() => window.innerWidth);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' | 'info' } | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; title: string } | null>(null);

  const rootRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unsubRef = useRef<(() => void) | null>(null);

  const normalizedUrl = pageRouteKey(pageUrl);
  const currentDomain = (URL.canParse(pageUrl) ? new URL(pageUrl).hostname : window.location.hostname).toLowerCase();

  const effectiveWidth = useMemo(() => {
    const desired = sidebarOpen
      ? drawerWidth
      : Math.max(LIMITS.chatDrawerMinWidth, drawerWidth - LIMITS.chatSidebarWidth);
    const maxAllowed = Math.max(360, Math.floor(viewportWidth * 0.6));
    return Math.min(desired, maxAllowed);
  }, [drawerWidth, sidebarOpen, viewportWidth]);

  useEffect(() => {
    onLayoutChange(open ? effectiveWidth : 0, dragging);
  }, [open, effectiveWidth, dragging, onLayoutChange]);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const notify = useCallback((text: string, tone: 'success' | 'error' | 'info' = 'info') => {
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ text, tone });
    toastTimerRef.current = setTimeout(() => {
      toastTimerRef.current = null;
      setToast(null);
    }, TIMINGS.toastDurationMs);
  }, []);

  const refreshList = useCallback(() => {
    void fetchChatList()
      .then((data) => {
        setConversations(data.conversations);
        setStats(data.stats);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    void readSettings().then((next) => {
      setSettings(next);
      setDrawerWidth(next.chatSettings.drawerWidth);
    });
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !changes.settings) return;
      const parsed = settingsSchema.safeParse(changes.settings.newValue);
      if (parsed.success) {
        setSettings(parsed.data);
        setDrawerWidth(parsed.data.chatSettings.drawerWidth);
      }
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      browser.storage.onChanged.removeListener(onChanged);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      unsubRef.current?.();
    };
  }, []);

  const attachRun = useCallback(
    (runId: string, convId: string, assistantMessageId?: string) => {
      unsubRef.current?.();
      unsubRef.current = subscribeChatRun(
        runId,
        {
          onSnapshot: (snapshot) => {
            setActiveRun(snapshot);
            if (snapshot.status !== 'running') {
              if (snapshot.storageWarning) {
                notify('本地聊天存储占用已超过 90%，建议前往工作台清理旧对话。', 'info');
              }
              void fetchChatConversation(convId).then((full) => {
                if (full) setActiveConv((prev) => (prev?.id === convId ? full : prev));
              });
              refreshList();
            }
          },
          onError: (err) => notify(err.message, 'error'),
        },
        assistantMessageId ? { conversationId: convId, assistantMessageId } : undefined,
      );
    },
    [notify, refreshList],
  );

  const clearActiveRun = useCallback(() => {
    unsubRef.current?.();
    unsubRef.current = null;
    setActiveRun(null);
  }, []);

  const openConversation = useCallback(
    async (id: string) => {
      clearActiveRun();
      const conv = await fetchChatConversation(id);
      if (!conv) return;
      setActiveConv(conv);
      const running = await fetchActiveChatRun(conv.id).catch(() => null);
      if (running && running.status === 'running') {
        setActiveRun(running);
        attachRun(running.runId, conv.id, running.assistantMessageId);
      }
    },
    [attachRun, clearActiveRun],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void fetchChatList()
      .then(async (data) => {
        if (cancelled) return;
        setConversations(data.conversations);
        setStats(data.stats);
        const latestForPage = data.conversations
          .filter((c) => c.url === normalizedUrl)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0];
        if (latestForPage) {
          await openConversation(latestForPage.id);
        } else {
          clearActiveRun();
          setActiveConv(null);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [open, normalizedUrl, openConversation, clearActiveRun]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const effectiveProfile = useMemo(() => resolveReadyProfile(settings), [settings]);

  const renderedMessages: ChatMessage[] = useMemo(() => {
    const base = activeConv?.messages ?? [];
    if (!activeRun || activeRun.conversationId !== activeConv?.id) return base;
    return base.map((msg) =>
      msg.id === activeRun.assistantMessageId
        ? {
            ...msg,
            content: activeRun.content,
            parts: activeRun.parts,
            toolCalls: activeRun.toolCalls,
            error: activeRun.error,
            degradedNoTools: activeRun.degradedNoTools,
          }
        : msg,
    );
  }, [activeConv, activeRun]);

  const isRunning = Boolean(activeRun && activeRun.status === 'running' && activeRun.conversationId === activeConv?.id);

  const handleSend = async (text: string): Promise<boolean> => {
    if (!text.trim() || isRunning) return false;
    if (!effectiveProfile) {
      notify('请先配置有效的模型供应商。', 'error');
      return false;
    }
    try {
      const pageContext = collectChatPageContext(document);
      const started = await startChatMessage({
        conversationId: activeConv?.id,
        pageContext,
        userText: text,
      });
      const assistantId = started.conversation.messages.at(-1)?.id;
      setActiveConv(started.conversation);
      attachRun(started.runId, started.conversationId, assistantId);
      refreshList();
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : '发送失败，请重试。', 'error');
      return false;
    }
  };

  const handleStop = () => {
    if (!activeRun || activeRun.status !== 'running') return;
    void cancelChatMessage(activeRun.runId)
      .then(() => notify('已停止生成', 'info'))
      .catch(() => notify('停止失败，请重试', 'error'));
  };

  const handleNewConversation = () => {
    clearActiveRun();
    setActiveConv(null);
    notify('已开启新对话', 'info');
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(true);
    const startX = e.clientX;
    const startWidth = effectiveWidth;
    let latestSaved = drawerWidth;
    const onMove = (ev: PointerEvent) => {
      const nextEffective = Math.min(
        Math.min(LIMITS.chatDrawerMaxWidth, Math.floor(window.innerWidth * 0.6)),
        Math.max(LIMITS.chatDrawerMinWidth, Math.round(startWidth + (startX - ev.clientX))),
      );
      latestSaved = sidebarOpen
        ? nextEffective
        : Math.min(LIMITS.chatDrawerMaxWidth, nextEffective + LIMITS.chatSidebarWidth);
      setDrawerWidth(latestSaved);
    };
    const onUp = () => {
      setDragging(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      void savePageChatPreference({ drawerWidth: latestSaved }).catch(() =>
        notify('保存聊天分栏宽度失败，请重试。', 'error'),
      );
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const updateHistory = async (id: string, patch: { pinned?: boolean; title?: string }, success: string) => {
    try {
      const updated = await updateChatConversationMeta(id, patch);
      setActiveConv((current) => (current?.id === id ? updated : current));
      notify(updated ? success : '这条对话已被删除。', updated ? 'success' : 'info');
    } catch {
      notify('更新对话失败，请重试。', 'error');
    } finally {
      refreshList();
    }
  };

  const openOptionsHash = (hash: string) => {
    void browser.runtime.sendMessage({ type: 'chat-open-options', hash }).catch(() => {});
  };

  return (
    <div ref={rootRef} className="chat-root" data-theme={theme}>
      <aside
        className="drawer"
        data-open={open}
        inert={!open}
        data-dragging={dragging}
        style={{ width: `${effectiveWidth}px` }}
        aria-label="SparkTrans AI 聊天工作区"
      >
        <div className="resize-handle" onPointerDown={handleResizePointerDown} data-tip="拖拽调整分栏宽度" />

        <div className="split-shell">
          <div className="sidebar-slot" data-open={sidebarOpen} aria-hidden={!sidebarOpen} inert={!sidebarOpen}>
            <ChatHistoryPanel
              conversations={conversations}
              stats={stats}
              currentDomain={currentDomain}
              activeConversationId={activeConv?.id ?? null}
              onSelect={(id) => void openConversation(id)}
              onCreateNew={handleNewConversation}
              onTogglePin={(id, pinned) =>
                void updateHistory(id, { pinned }, pinned ? '已置顶该对话（不受自动淘汰影响）' : '已取消置顶')
              }
              onRename={(id, title) => void updateHistory(id, { title }, '已重命名对话')}
              onRequestDelete={(id, title) => setPendingDelete({ id, title })}
              onOpenStorageManager={() => openOptionsHash('/chat')}
              onCollapse={() => setExpandedSession(null)}
            />
          </div>

          <section className="chat-main">
            <ChatDrawerHeader
              title={activeConv?.title || '新对话'}
              sidebarOpen={sidebarOpen}
              nearLimit={Boolean(stats?.nearLimit)}
              onExpandSidebar={() => setExpandedSession(openSession)}
              onNewConversation={handleNewConversation}
              onClose={onClose}
              onOpenStorageManager={() => openOptionsHash('/chat')}
            />

            <div className="body-wrap">
              <ChatMessageList
                messages={renderedMessages}
                streamingMessageId={isRunning ? activeRun?.assistantMessageId : undefined}
                canSend={Boolean(effectiveProfile) && !isRunning}
                onQuickPrompt={(text) => void handleSend(text)}
                onNotify={notify}
              />

              {toast && (
                <div className="toast" data-tone={toast.tone} role="status">
                  {toast.text}
                </div>
              )}
            </div>

            <ChatComposer
              effectiveProfile={effectiveProfile}
              isRunning={isRunning}
              onSend={handleSend}
              onStop={handleStop}
              onOpenProviders={() => openOptionsHash('/providers')}
            />
          </section>
        </div>

        <ChatConfirmDialog
          open={pendingDelete !== null}
          title="删除这条对话？"
          description={pendingDelete ? `将永久删除「${pendingDelete.title}」，删除后无法恢复。` : ''}
          onCancel={() => setPendingDelete(null)}
          onConfirm={() => {
            const target = pendingDelete;
            setPendingDelete(null);
            if (!target) return;
            void deleteChatConversation(target.id)
              .then(() => {
                if (activeConv?.id === target.id) setActiveConv(null);
                refreshList();
                notify('已删除对话', 'success');
              })
              .catch(() => notify('删除对话失败，请重试。', 'error'));
          }}
        />
      </aside>
      {open && <ChatTooltipHost containerRef={rootRef} />}
    </div>
  );
}
