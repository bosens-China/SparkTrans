import { useEffect, useRef, useState } from 'react';
import { clsx } from 'clsx';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { Button } from '@/src/components/ui/button';
import { Select } from '@/src/components/ui/select';
import { BookIcon, KeyIcon, SettingsIcon, TranslateIcon } from '@/src/components/ui/icons';
import logo from '@/assets/logo.svg';
import { StatusDot } from '@/src/components/ui/list';
import type { NoticeTone } from '@/src/components/ui/toast';
import { changeSettings, defaults, readSettings, settingsSchema, type Settings } from '@/src/services/config';
import { listUsage, localDay } from '@/src/services/usage';
import { LIMITS, TIMINGS } from '@/src/shared/constants';
import { messageErrorText } from '@/src/shared/messages';
import type { PageStatusCode } from '@/src/shared/types';
import { pageAvailability } from '@/src/shared/urls';
import './App.css';

type Response = { ok: boolean; error?: string; reason?: 'page-loading'; status?: PageStatusCode; watching?: boolean };
type PopupNotice = { text: string; tone: NoticeTone } | null;

function statusInfo(status: PageStatusCode, watching: boolean): { label: string; color: 'gray' | 'amber' | 'green' } {
  if (status === 'running') return { label: '翻译中', color: 'amber' };
  if (status === 'waiting') return { label: '等待内容', color: 'amber' };
  if (status === 'translated') return { label: watching ? '已翻译 · 自动补翻' : '已翻译', color: 'green' };
  if (status === 'partial') return { label: watching ? '部分翻译 · 自动补翻' : '部分翻译', color: 'amber' };
  if (status === 'restored') return { label: '已还原', color: 'gray' };
  return { label: '未翻译', color: 'gray' };
}

function openProvidersPage() {
  void browser.tabs.create({ url: browser.runtime.getURL('/options.html#/providers') });
}

function App() {
  const [notice, setNotice] = useState<PopupNotice>(null);
  const [busy, setBusy] = useState(false);
  const [availability, setAvailability] = useState<ReturnType<typeof pageAvailability>>('loading');
  const [loaded, setLoaded] = useState(false);
  const [settings, setSettings] = useState<Settings>(defaults);
  const [usage, setUsage] = useState(0);
  const [pageStatus, setPageStatus] = useState<PageStatusCode>('original');
  const [watching, setWatching] = useState(false);
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = (text: string, tone: NoticeTone = 'info', autoDismiss = tone === 'success') => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (!text) return setNotice(null);
    setNotice({ text, tone });
    if (autoDismiss) {
      noticeTimerRef.current = window.setTimeout(() => {
        noticeTimerRef.current = null;
        setNotice(null);
      }, TIMINGS.toastDurationMs);
    }
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void readSettings()
      .then((next) => setSettings(next))
      .catch(() => {})
      .finally(() => setLoaded(true));
    let revision = 0;
    const refreshTab = async () => {
      const current = ++revision;
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true }).catch(() => []);
      if (current !== revision) return;
      const availability = pageAvailability(tab);
      setAvailability(availability);
      setPageStatus('original');
      setWatching(false);
      if (availability !== 'ready' || !tab?.id) return;
      try {
        const response = (await browser.tabs.sendMessage(tab.id, { type: 'page-status' })) as Response;
        if (current === revision && response?.status) {
          setPageStatus(response.status);
          setWatching(Boolean(response.watching));
        }
      } catch {
        /* 页面尚未注入脚本。 */
      }
    };
    const onTabUpdated: Parameters<typeof browser.tabs.onUpdated.addListener>[0] = (_id, change, tab) => {
      if (tab.active && (change.status || change.url)) void refreshTab();
    };
    browser.tabs.onUpdated.addListener(onTabUpdated);
    browser.tabs.onActivated.addListener(refreshTab);
    void refreshTab();
    void listUsage()
      .then((records) =>
        setUsage(
          records
            .filter((record) => record.day === localDay(new Date()))
            .reduce((sum, record) => sum + record.input + record.output, 0),
        ),
      )
      .catch(() => {});
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !changes.settings) return;
      const parsed = settingsSchema.safeParse(changes.settings.newValue);
      if (parsed.success) setSettings(parsed.data);
    };
    browser.storage.onChanged.addListener(changed);
    return () => {
      revision++;
      browser.tabs.onUpdated.removeListener(onTabUpdated);
      browser.tabs.onActivated.removeListener(refreshTab);
      browser.storage.onChanged.removeListener(changed);
    };
  }, []);

  const updateSetting = async (change: Partial<Settings>) => {
    try {
      const updated = await changeSettings((current) => ({ ...current, ...change }));
      setSettings(updated);
      if ('activeProfileId' in change) {
        const picked = updated.profiles.find((p) => p.id === updated.activeProfileId);
        showNotice(picked ? `已切换当前模型：${picked.name}` : '已取消选择当前模型。', picked ? 'success' : 'info');
      }
    } catch {
      showNotice('操作失败，请检查浏览器存储权限。', 'error', false);
    }
  };

  const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);
  const missingProvider = loaded && !activeProfile;
  const missingContext =
    loaded &&
    Boolean(activeProfile && (!activeProfile.contextLength || activeProfile.contextLength < LIMITS.contextLengthMin));
  const blockedByProvider = missingProvider || missingContext;
  const actionsDisabled = busy || availability !== 'ready' || blockedByProvider;

  const execute = async (action: 'immersive-translate' | 'one-click-translate' | 'one-click-force') => {
    if (blockedByProvider) {
      openProvidersPage();
      return;
    }
    setBusy(true);
    showNotice('');
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      const availability = pageAvailability(tab);
      if (availability === 'loading') {
        showNotice('页面仍在加载，请稍后再试。', 'info', true);
        return;
      }
      if (availability !== 'ready' || !tab?.id) throw new Error('当前页面不支持翻译。');
      try {
        await browser.scripting.executeScript({ target: { tabId: tab.id }, files: ['/page.js'] });
      } catch (error) {
        const msg = messageErrorText(error, '');
        if (!msg || /cannot access|extensions gallery|chrome:\/\//i.test(msg)) {
          throw new Error('当前页面不支持翻译。');
        }
        throw new Error(`页面脚本注入失败：${msg}`);
      }
      const response = (await browser.tabs.sendMessage(tab.id, { type: action })) as Response;
      if (response?.reason === 'page-loading') {
        showNotice('页面仍在加载，请稍后再试。', 'info', true);
        return;
      }
      if (!response?.ok) throw new Error(response?.error || '无法处理页面内容。');
      window.close();
    } catch (error) {
      showNotice(messageErrorText(error, '操作失败，请检查页面权限。'), 'error', false);
    } finally {
      setBusy(false);
    }
  };

  const toggleFollowUp = async (action: 'stop-follow-up' | 'resume-follow-up') => {
    setBusy(true);
    try {
      const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
      if (pageAvailability(tab) !== 'ready' || !tab?.id) throw new Error('当前页面不支持翻译。');
      const response = (await browser.tabs.sendMessage(tab.id, { type: action })) as Response;
      if (!response?.ok) throw new Error(response?.error || '操作失败。');
      if (response.status) setPageStatus(response.status);
      setWatching(Boolean(response.watching));
      showNotice(
        action === 'stop-follow-up' ? '已停止补翻，后续新增内容不再自动翻译。' : '已继续补翻，正在检查新增内容。',
        'success',
      );
    } catch (error) {
      showNotice(messageErrorText(error, '操作失败，请刷新页面后重试。'), 'error', false);
    } finally {
      setBusy(false);
    }
  };

  const primaryButtonLabel =
    pageStatus === 'translated' || pageStatus === 'partial'
      ? '还原原文'
      : pageStatus === 'restored'
        ? '切换译文'
        : pageStatus === 'waiting'
          ? '等待页面内容…'
          : '一键翻译';
  const status = statusInfo(pageStatus, watching);
  const canToggleFollowUp = pageStatus === 'waiting' || pageStatus === 'translated' || pageStatus === 'partial';
  const canRetranslate = pageStatus === 'translated' || pageStatus === 'partial' || pageStatus === 'restored';

  return (
    <main className="flex w-[312px] flex-col gap-3.5 p-3.5">
      <header className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <img src={logo} alt="" className="h-6 w-6 shrink-0" />
          <h1 className="text-sm font-semibold tracking-tight text-[var(--text)]">SparkTrans</h1>
          {!missingProvider && availability !== 'loading' && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-muted)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
              <StatusDot color={status.color} />
              {availability === 'unsupported' ? '当前页面不支持翻译' : status.label}
            </span>
          )}
        </div>
        <div className="group relative">
          <Button size="xs" variant="ghost" aria-label="设置" onClick={() => void browser.runtime.openOptionsPage()}>
            <SettingsIcon className="h-3.5 w-3.5" />
          </Button>
          <span
            role="tooltip"
            className="pointer-events-none absolute top-full right-0 z-20 mt-1.5 whitespace-nowrap rounded-md bg-zinc-900 px-2 py-1 text-[11px] font-medium text-white opacity-0 shadow-md transition-opacity duration-100 delay-0 group-hover:opacity-100 group-hover:delay-100 group-focus-within:opacity-100 dark:bg-zinc-100 dark:text-zinc-900"
          >
            打开设置
          </span>
        </div>
      </header>

      {!loaded ? null : missingProvider ? (
        <div
          role="alert"
          className="flex flex-col gap-4 rounded-xl border border-amber-200 bg-amber-50/90 p-4 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-[13px] font-medium">
              <KeyIcon className="h-3.5 w-3.5 shrink-0" />
              <span>尚未配置模型供应商</span>
            </div>
            <p className="text-[11px] leading-relaxed opacity-90">
              请先在工作台添加 OpenAI、DeepSeek、OpenRouter 或本地模型，才能开始翻译网页。
            </p>
          </div>
          <Button variant="primary" size="sm" className="w-full justify-center" onClick={openProvidersPage}>
            前往配置供应商
          </Button>
        </div>
      ) : (
        <>
          {missingContext && (
            <div
              role="alert"
              className="flex flex-col gap-3.5 rounded-xl border border-amber-200 bg-amber-50/90 p-3.5 text-xs text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
            >
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center gap-1.5 font-medium">
                  <KeyIcon className="h-3.5 w-3.5 shrink-0" />
                  <span>当前模型缺少上下文长度</span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  必须填写有效的上下文长度（Token），才能计算整篇与分段切分预算。
                </p>
              </div>
              <Button variant="primary" size="xs" className="w-full justify-center" onClick={openProvidersPage}>
                补充上下文长度
              </Button>
            </div>
          )}

          {!missingContext && (
            <div className="flex flex-col gap-2">
              <Button
                variant="primary"
                className="w-full justify-center"
                disabled={actionsDisabled || pageStatus === 'running' || pageStatus === 'waiting'}
                onClick={() => void execute('one-click-translate')}
              >
                <TranslateIcon className="h-3.5 w-3.5" />
                {primaryButtonLabel}
              </Button>

              <Button
                className="w-full justify-center"
                disabled={actionsDisabled}
                onClick={() => void execute('immersive-translate')}
              >
                <BookIcon className="h-3.5 w-3.5" />
                沉浸阅读
              </Button>

              {(canToggleFollowUp || canRetranslate) && (
                <div className="flex gap-1.5">
                  {canToggleFollowUp && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="flex-1 justify-center"
                      disabled={actionsDisabled}
                      onClick={() => void toggleFollowUp(watching ? 'stop-follow-up' : 'resume-follow-up')}
                    >
                      {watching ? '停止补翻' : '继续补翻'}
                    </Button>
                  )}
                  {canRetranslate && (
                    <Button
                      variant="ghost"
                      size="xs"
                      className="flex-1 justify-center"
                      disabled={actionsDisabled}
                      onClick={() => void execute('one-click-force')}
                    >
                      重新翻译此页
                    </Button>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="border-t border-[var(--border)] pt-3 space-y-2">
            <div className="grid gap-1 text-[11px] font-medium text-[var(--text-muted)]">
              <span>当前模型</span>
              <Select
                ariaLabel="当前模型"
                placeholder="请选择供应商模型"
                value={settings.activeProfileId}
                onValueChange={(activeProfileId) => void updateSetting({ activeProfileId })}
                options={settings.profiles.map((profile) => ({
                  value: profile.id,
                  label: `${profile.name} · ${profile.model}${!profile.contextLength || profile.contextLength < LIMITS.contextLengthMin ? '（缺上下文）' : ''}`,
                }))}
              />
            </div>

            {activeProfile?.provider === BRIDGE_DEFAULTS.providerId && (
              <div className="flex items-center justify-between text-[11px] text-[var(--text-muted)]">
                <span>正在使用 ChatGPT 套餐</span>
                <a
                  href={BRIDGE_DEFAULTS.chatgptUsageUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-medium text-[var(--text)] underline underline-offset-2"
                >
                  管理用量
                </a>
              </div>
            )}

            <div className="flex items-center justify-between pt-0.5">
              <button
                type="button"
                className="cursor-pointer text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
                onClick={() => void browser.tabs.create({ url: browser.runtime.getURL('/options.html#/usage') })}
              >
                今日用量：{usage.toLocaleString()} tokens
              </button>
              <button
                type="button"
                className="cursor-pointer text-[11px] text-[var(--text-muted)] hover:text-[var(--text)]"
                onClick={() => void browser.runtime.openOptionsPage()}
              >
                工作台
              </button>
            </div>
          </div>

          {notice && (
            <div
              role={notice.tone === 'error' ? 'alert' : 'status'}
              className={clsx(
                'flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs',
                notice.tone === 'success'
                  ? 'border-emerald-200 bg-emerald-50/90 text-emerald-900 dark:border-emerald-900/60 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : notice.tone === 'error'
                    ? 'border-rose-200 bg-rose-50/90 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200'
                    : 'border-[var(--border)] bg-[var(--surface-muted)] text-[var(--text)]',
              )}
            >
              <span>{notice.text}</span>
              {notice.text.includes('设置') && (
                <Button size="xs" onClick={openProvidersPage}>
                  去设置
                </Button>
              )}
            </div>
          )}
        </>
      )}
    </main>
  );
}

export default App;
