import { clsx } from 'clsx';
import { StatusDot } from '@/src/components/ui/list';

export type NoticeTone = 'success' | 'error' | 'info';

export interface Notice {
  id: number;
  text: string;
  tone: NoticeTone;
}

export type NotifyFn = (text: string, tone?: NoticeTone) => void;

const ERROR_PATTERN = /失败|无法|错误|超时|请先|必须|不能超过|请输入|缺少|须为|未勾选|中断|无效|旧版/;

export function inferNoticeTone(text: string): NoticeTone {
  return ERROR_PATTERN.test(text) ? 'error' : 'info';
}

const TONE_STYLES: Record<NoticeTone, { container: string; dot: 'green' | 'red' | 'amber' }> = {
  success: {
    container:
      'border-emerald-200 bg-emerald-50 text-emerald-950 dark:border-emerald-900/60 dark:bg-emerald-950/90 dark:text-emerald-100',
    dot: 'green',
  },
  error: {
    container:
      'border-rose-200 bg-rose-50 text-rose-950 dark:border-rose-900/60 dark:bg-rose-950/90 dark:text-rose-100',
    dot: 'red',
  },
  info: {
    container: 'border-[var(--border)] bg-[var(--surface)] text-[var(--text)]',
    dot: 'amber',
  },
};

export function Toast({ notice, onDismiss }: { notice: Notice | null; onDismiss: () => void }) {
  if (!notice) return null;
  const style = TONE_STYLES[notice.tone];

  return (
    <div
      key={notice.id}
      role={notice.tone === 'error' ? 'alert' : 'status'}
      aria-live="polite"
      className={clsx(
        'fixed right-5 bottom-5 z-50 flex max-w-sm items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] shadow-lg backdrop-blur-sm',
        style.container,
      )}
    >
      <span className="mt-1.5 flex shrink-0">
        <StatusDot color={style.dot} />
      </span>
      <span className="min-w-0 flex-1 leading-snug">{notice.text}</span>
      <button
        type="button"
        aria-label="关闭提示"
        onClick={onDismiss}
        className="ml-1 shrink-0 cursor-pointer rounded px-1 text-sm leading-none opacity-60 transition-opacity hover:opacity-100"
      >
        ×
      </button>
    </div>
  );
}
