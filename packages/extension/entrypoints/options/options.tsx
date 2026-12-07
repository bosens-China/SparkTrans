import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Outlet, useNavigate, useRouterState } from '@tanstack/react-router';
import { WorkspaceLayout, type NavItem } from '@/src/components/layout/WorkspaceLayout';
import { Button } from '@/src/components/ui/button';
import { inferNoticeTone, type Notice, type NotifyFn } from '@/src/components/ui/toast';
import {
  BookIcon,
  ChartIcon,
  DatabaseIcon,
  InfoIcon,
  KeyIcon,
  PromptIcon,
  SparkIcon,
  TranslateIcon,
} from '@/src/components/ui/icons';
import { AboutPage } from '@/src/pages/options/AboutPage';
import { CachePage } from '@/src/pages/options/CachePage';
import { ChatPage } from '@/src/pages/options/ChatPage';
import { ImmersivePage } from '@/src/pages/options/ImmersivePage';
import { PromptPage } from '@/src/pages/options/PromptPage';
import { ProvidersPage } from '@/src/pages/options/ProvidersPage';
import { TranslatePage } from '@/src/pages/options/TranslatePage';
import { UsagePage } from '@/src/pages/options/UsagePage';
import {
  changeSettings,
  defaults,
  readSettings,
  settingsSchema,
  type ChatSettings,
  type Profile,
  type ReaderSettings,
  type Settings,
} from '@/src/services/config';
import { bundledCatalogState, loadCatalog, syncCatalog, type CatalogState } from '@/src/services/providers';
import { listUsage, type UsageRecord } from '@/src/services/usage';
import { LIMITS, TIMINGS } from '@/src/shared/constants';

type PageId = 'providers' | 'usage' | 'prompt' | 'translate' | 'immersive' | 'chat' | 'cache' | 'about';

const navItems: (NavItem & { id: PageId })[] = [
  { id: 'prompt', label: '提示词', group: '翻译', icon: <PromptIcon className="h-4 w-4" /> },
  { id: 'translate', label: '翻译', group: '翻译', icon: <TranslateIcon className="h-4 w-4" /> },
  { id: 'immersive', label: '沉浸阅读', group: '翻译', icon: <BookIcon className="h-4 w-4" /> },
  { id: 'chat', label: 'AI 聊天', group: '对话', icon: <SparkIcon className="h-4 w-4" /> },
  { id: 'cache', label: '缓存', group: '翻译', icon: <DatabaseIcon className="h-4 w-4" /> },
  { id: 'providers', label: '供应商', group: '模型', icon: <KeyIcon className="h-4 w-4" /> },
  { id: 'usage', label: '用量', group: '观测', icon: <ChartIcon className="h-4 w-4" /> },
  { id: 'about', label: '关于', group: '其他', icon: <InfoIcon className="h-4 w-4" /> },
];

const PageContext = createContext<Partial<Record<PageId, ReactNode>>>({});

export function OptionsRoute({ page }: { page: PageId }) {
  return useContext(PageContext)[page] ?? null;
}

export function Options() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const navigate = useNavigate();
  const activePage = navItems.find((item) => `/${item.id}` === pathname)?.id ?? 'providers';
  const [settings, setSettings] = useState<Settings>(defaults);
  const [loaded, setLoaded] = useState(false);
  const [catalog, setCatalog] = useState<CatalogState>(bundledCatalogState);
  const [syncingCatalog, setSyncingCatalog] = useState(false);
  const [usage, setUsage] = useState<UsageRecord[]>([]);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [saving, setSaving] = useState(false);
  const pendingActions = useRef<Promise<void>>(Promise.resolve());
  const pendingCount = useRef(0);
  const noticeIdRef = useRef(0);
  const noticeTimerRef = useRef<number | null>(null);

  const notify: NotifyFn = (text, tone) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    if (!text) {
      setNotice(null);
      return;
    }
    const resolvedTone = tone ?? inferNoticeTone(text);
    setNotice({ id: ++noticeIdRef.current, text, tone: resolvedTone });
    noticeTimerRef.current = window.setTimeout(
      () => {
        noticeTimerRef.current = null;
        setNotice(null);
      },
      resolvedTone === 'error' ? TIMINGS.statusDismissMs : TIMINGS.toastDurationMs,
    );
  };

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) window.clearTimeout(noticeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    void readSettings()
      .then((next) => {
        setSettings(next);
        setLoaded(true);
        return syncCatalog(false, undefined, next.bridgeUrl).then((res) => {
          setCatalog(res.catalog);
        });
      })
      .catch(() => {
        setLoaded(true);
        notify('无法读取设置。', 'error');
      });
    void loadCatalog().then(setCatalog);
    const changed = (changes: Record<string, { newValue?: unknown }>, area: string) => {
      if (area !== 'local' || !changes.settings) return;
      const parsed = settingsSchema.safeParse(changes.settings.newValue);
      if (parsed.success) setSettings(parsed.data);
    };
    browser.storage.onChanged.addListener(changed);
    return () => browser.storage.onChanged.removeListener(changed);
  }, []);

  useEffect(() => {
    const refresh = () => {
      void listUsage()
        .then(setUsage)
        .catch(() => notify('无法读取用量记录。', 'error'));
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);

  const handleSyncCatalog = async () => {
    setSyncingCatalog(true);
    try {
      const result = await syncCatalog(true, undefined, settings.bridgeUrl);
      setCatalog(result.catalog);
      if (result.error) notify(`模型目录同步失败：${result.error}`, 'error');
      else notify('模型目录已同步至最新版本。', 'success');
    } finally {
      setSyncingCatalog(false);
    }
  };

  const run = async (action: () => Promise<void>) => {
    pendingCount.current++;
    setSaving(true);
    const next = pendingActions.current.then(action);
    pendingActions.current = next.catch(() => {});
    try {
      await next;
      return true;
    } catch {
      notify('操作失败，请检查浏览器存储权限。', 'error');
      return false;
    } finally {
      if (--pendingCount.current === 0) setSaving(false);
    }
  };

  const selectPage = (id: string) => {
    notify('');
    void navigate({ to: `/${id}` });
  };

  const saveProfile = async (profile: Profile) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({
        ...current,
        profiles: [...current.profiles.filter((p) => p.id !== profile.id), profile],
        activeProfileId: profile.id,
      }));
      setSettings(updated);
    });
  };

  const activateProfile = async (id: string) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({ ...current, activeProfileId: id }));
      setSettings(updated);
    });
  };

  const removeProfile = async (id: string) => {
    return run(async () => {
      const updated = await changeSettings((current) => {
        const profiles = current.profiles.filter((p) => p.id !== id);
        return {
          ...current,
          profiles,
          activeProfileId: current.activeProfileId === id ? (profiles[0]?.id ?? '') : current.activeProfileId,
        };
      });
      setSettings(updated);
    });
  };

  const savePrompt = async (value: string) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({ ...current, translationPreference: value }));
      setSettings(updated);
    });
  };

  const updateChat = async (patch: Partial<ChatSettings>) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({
        ...current,
        chatSettings: { ...current.chatSettings, ...patch },
      }));
      setSettings(updated);
    });
  };

  const updateCodeBlocks = async (enabled: boolean) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({ ...current, translateCodeBlocks: enabled }));
      setSettings(updated);
    });
  };

  const updateReader = async (patch: Partial<ReaderSettings>) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({
        ...current,
        readerSettings: { ...current.readerSettings, ...patch },
      }));
      setSettings(updated);
    });
  };

  const updateBridgeUrl = async (bridgeUrl: string) => {
    return run(async () => {
      const updated = await changeSettings((current) => ({ ...current, bridgeUrl }));
      setSettings(updated);
    });
  };

  const saveBridgePairing = (url: string, key: string) =>
    run(async () => {
      const updated = await changeSettings((current) => ({ ...current, bridgePairing: { url, key } }));
      setSettings(updated);
    });

  const dismissChatGPTWelcome = async () => {
    return run(async () => {
      const updated = await changeSettings((current) => ({ ...current, chatgptWelcomeSeen: true }));
      setSettings(updated);
    });
  };

  const activeNav = navItems.find((item) => item.id === activePage)!;
  const activeProfile = settings.profiles.find((p) => p.id === settings.activeProfileId);
  const missingProvider = loaded && !activeProfile;
  const missingContext =
    loaded &&
    Boolean(activeProfile && (!activeProfile.contextLength || activeProfile.contextLength < LIMITS.contextLengthMin));

  const modelStatusColor = !activeProfile ? 'amber' : missingContext ? 'red' : 'green';

  const setupBanner =
    activePage !== 'providers' && (missingProvider || missingContext) ? (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
        <div className="space-y-0.5">
          <div className="font-medium">
            {missingProvider ? '尚未配置模型供应商，翻译功能暂不可用' : '当前模型尚未设置上下文长度，翻译功能暂不可用'}
          </div>
          <div className="text-[11px] opacity-85">
            {missingProvider
              ? '请先前往「供应商」页面添加 OpenAI、DeepSeek、OpenRouter 或本地模型配置。'
              : '请编辑当前供应商并填写有效的上下文长度（Token），以便正确估算上下文切分预算。'}
          </div>
        </div>
        <Button
          size="xs"
          variant="primary"
          className="shrink-0 whitespace-nowrap"
          onClick={() => selectPage('providers')}
        >
          前往供应商配置
        </Button>
      </div>
    ) : undefined;

  return (
    <WorkspaceLayout
      navItems={navItems}
      activeId={activePage}
      onSelect={selectPage}
      breadcrumb={activeNav.group}
      activeModelLabel={
        activeProfile
          ? missingContext
            ? `${activeProfile.name}（缺少上下文）`
            : `${activeProfile.name} · ${activeProfile.model}`
          : undefined
      }
      modelStatusColor={modelStatusColor}
      onOpenProviders={() => selectPage('providers')}
      topBanner={setupBanner}
      notice={notice}
      onDismissNotice={() => notify('')}
    >
      <PageContext.Provider
        value={{
          providers: (
            <ProvidersPage
              settings={settings}
              catalog={catalog}
              syncingCatalog={syncingCatalog}
              saving={saving}
              onSyncCatalog={handleSyncCatalog}
              onSaveProfile={saveProfile}
              onActivate={activateProfile}
              onRemove={removeProfile}
              onSavePairing={saveBridgePairing}
              onUpdateBridgeUrl={updateBridgeUrl}
              onDismissChatGPTWelcome={dismissChatGPTWelcome}
              onNotify={notify}
            />
          ),
          usage: (
            <UsagePage
              usage={usage}
              hasChatGPTProfile={settings.profiles.some((p) => p.provider === 'chatgpt-bridge')}
            />
          ),
          prompt: (
            <PromptPage
              value={settings.translationPreference}
              chatValue={settings.chatSettings.prompt}
              saving={saving}
              onSave={savePrompt}
              onSaveChat={(prompt) => updateChat({ prompt })}
              onNotify={notify}
            />
          ),
          translate: (
            <TranslatePage
              settings={settings}
              saving={saving}
              onUpdateCodeBlocks={updateCodeBlocks}
              onNotify={notify}
            />
          ),
          immersive: (
            <ImmersivePage settings={settings} saving={saving} onUpdateReader={updateReader} onNotify={notify} />
          ),
          chat: <ChatPage settings={settings} saving={saving} onUpdateChat={updateChat} onNotify={notify} />,
          cache: <CachePage onNotify={notify} />,
          about: <AboutPage />,
        }}
      >
        <Outlet />
      </PageContext.Provider>
    </WorkspaceLayout>
  );
}
