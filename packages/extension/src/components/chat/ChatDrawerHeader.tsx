import { CloseIcon, NewChatIcon, SidebarIcon } from './ChatIcons';

interface ChatDrawerHeaderProps {
  title: string;
  sidebarOpen: boolean;
  nearLimit: boolean;
  onExpandSidebar: () => void;
  onNewConversation: () => void;
  onClose: () => void;
  onOpenStorageManager: () => void;
}

export function ChatDrawerHeader({
  title,
  sidebarOpen,
  nearLimit,
  onExpandSidebar,
  onNewConversation,
  onClose,
  onOpenStorageManager,
}: ChatDrawerHeaderProps) {
  return (
    <>
      <header className="header">
        <div className="header-left">
          <div className="header-collapse-actions" data-visible={!sidebarOpen} aria-hidden={sidebarOpen}>
            <button
              type="button"
              className="icon-btn"
              tabIndex={sidebarOpen ? -1 : 0}
              onClick={onExpandSidebar}
              aria-label="展开侧边栏"
              data-tip="展开侧边栏"
              data-tip-pos="bottom"
            >
              <SidebarIcon size={16} strokeWidth={1.85} />
            </button>
            <button
              type="button"
              className="icon-btn"
              tabIndex={sidebarOpen ? -1 : 0}
              onClick={onNewConversation}
              aria-label="开启新对话"
              data-tip="开启新对话"
              data-tip-pos="bottom"
            >
              <NewChatIcon size={16} strokeWidth={1.85} />
            </button>
          </div>
          <div className="header-title" data-tip={title} data-tip-pos="bottom" data-tip-truncate="true">
            {title}
          </div>
        </div>
        <div className="header-actions">
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="关闭侧栏"
            data-tip="关闭分栏 (Esc)"
            data-tip-pos="bottom"
          >
            <CloseIcon size={16} strokeWidth={1.85} />
          </button>
        </div>
      </header>

      {nearLimit && (
        <div className="banner">
          <span>本地对话存储已接近 100 MB 上限</span>
          <button type="button" className="banner-link" onClick={onOpenStorageManager}>
            去清理
          </button>
        </div>
      )}
    </>
  );
}
