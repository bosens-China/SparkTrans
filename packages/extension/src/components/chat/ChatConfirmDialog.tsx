import { useEffect } from 'react';

interface ChatConfirmDialogProps {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ChatConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认删除',
  onCancel,
  onConfirm,
}: ChatConfirmDialogProps) {
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, onCancel]);

  return (
    <div
      className="confirm-backdrop"
      data-open={open}
      aria-hidden={!open}
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-label={title}>
        <div className="confirm-title">{title}</div>
        <div className="confirm-desc">{description}</div>
        <div className="confirm-actions">
          <button type="button" className="confirm-btn" tabIndex={open ? 0 : -1} onClick={onCancel}>
            取消
          </button>
          <button type="button" className="confirm-btn danger" tabIndex={open ? 0 : -1} onClick={onConfirm}>
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
