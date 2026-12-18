import { Button } from '@/src/components/ui/button';
import { KeyIcon, SparkIcon } from '@/src/components/ui/icons';
import { changeSettings, type Settings } from '@/src/services/config';
import { messageErrorText } from '@/src/shared/messages';
import { pageAvailability } from '@/src/shared/urls';

export function PopupProviderPrompt({
  kind,
  canOpenHistory,
  onOpenProviders,
  onOpenHistory,
}: {
  kind: 'missing-provider' | 'missing-context';
  canOpenHistory: boolean;
  onOpenProviders: () => void;
  onOpenHistory: () => void;
}) {
  const isMissingProvider = kind === 'missing-provider';
  return (
    <div
      role="alert"
      className="flex flex-col gap-3.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center gap-1.5 text-[13px] font-medium">
          <KeyIcon className="h-3.5 w-3.5 shrink-0" />
          <span>{isMissingProvider ? '尚未配置模型供应商' : '当前模型缺少上下文长度'}</span>
        </div>
        <p className="text-[11px] leading-relaxed opacity-90">
          {isMissingProvider
            ? '请先在工作台添加 OpenAI、DeepSeek、OpenRouter 或本地模型，才能开始翻译与 AI 聊天。'
            : '必须填写有效的上下文长度（Token），才能计算整篇与分段切分预算。'}
        </p>
      </div>
      <Button
        variant="primary"
        size={isMissingProvider ? 'sm' : 'xs'}
        className="w-full justify-center"
        onClick={onOpenProviders}
      >
        {isMissingProvider ? '前往配置供应商' : '补充上下文长度'}
      </Button>
      {canOpenHistory && (
        <Button size="xs" variant="ghost" className="w-full justify-center" onClick={onOpenHistory}>
          打开 AI 聊天与历史记录
        </Button>
      )}
    </div>
  );
}

export async function triggerChatDrawerInActiveTab(): Promise<{ ok: boolean; info?: string; error?: string }> {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    const avail = pageAvailability(tab);
    if (avail === 'loading') return { ok: false, info: '页面仍在加载，请稍后再试。' };
    if (avail !== 'ready' || !tab?.id) return { ok: false, error: '当前页面不支持 AI 聊天。' };
    const res = (await browser.runtime.sendMessage({ type: 'chat-open-drawer', tabId: tab.id })) as {
      ok?: boolean;
      error?: string;
    };
    if (!res?.ok) return { ok: false, error: res?.error || '无法打开 AI 聊天抽屉。' };
    return { ok: true };
  } catch (error) {
    return { ok: false, error: messageErrorText(error, '无法打开 AI 聊天抽屉。') };
  }
}

interface PopupChatActionsProps {
  settings: Settings;
  currentHost: string;
  disabled: boolean;
  onOpenChat: () => void;
  onRestored: (next: Settings, message: string) => void;
  onError: (message: string) => void;
}

export function PopupChatActions({
  settings,
  currentHost,
  disabled,
  onOpenChat,
  onRestored,
  onError,
}: PopupChatActionsProps) {
  const isDomainHidden = Boolean(currentHost && settings.chatSettings.hiddenDomains.includes(currentHost));
  const isGloballyOff = !settings.chatSettings.fabEnabled;
  const canHideCurrentHost = Boolean(currentHost && !disabled && !isGloballyOff && !isDomainHidden);

  const restoreFab = () => {
    void changeSettings((curr) => ({
      ...curr,
      chatSettings: {
        ...curr.chatSettings,
        fabEnabled: true,
        hiddenDomains: currentHost
          ? curr.chatSettings.hiddenDomains.filter((d) => d !== currentHost)
          : curr.chatSettings.hiddenDomains,
      },
    }))
      .then((updated) =>
        onRestored(updated, isGloballyOff ? '已重新开启网页悬浮 AI 图标。' : `已恢复 ${currentHost} 的悬浮 AI 图标。`),
      )
      .catch(() => onError('恢复悬浮图标失败，请重试。'));
  };

  const hideCurrentHostFab = () => {
    if (!currentHost) return;
    void changeSettings((curr) => ({
      ...curr,
      chatSettings: {
        ...curr.chatSettings,
        hiddenDomains: [...new Set([...curr.chatSettings.hiddenDomains, currentHost])],
      },
    }))
      .then((updated) => onRestored(updated, `已在 ${currentHost} 隐藏悬浮 AI 图标，可随时在此恢复。`))
      .catch(() => onError('隐藏悬浮图标失败，请重试。'));
  };

  return (
    <>
      <Button className="w-full justify-center" disabled={disabled} onClick={onOpenChat}>
        <SparkIcon className="h-3.5 w-3.5" />
        AI 聊天
      </Button>
      {isDomainHidden || isGloballyOff ? (
        <button
          type="button"
          className="cursor-pointer self-center text-[11px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline"
          onClick={restoreFab}
        >
          {isGloballyOff ? '恢复显示网页悬浮 AI 图标' : '恢复此网站悬浮 AI 图标'}
        </button>
      ) : canHideCurrentHost ? (
        <button
          type="button"
          className="cursor-pointer self-center text-[11px] text-[var(--text-muted)] underline-offset-2 hover:text-[var(--text)] hover:underline"
          onClick={hideCurrentHostFab}
        >
          在此网站隐藏悬浮 AI 图标
        </button>
      ) : null}
    </>
  );
}
