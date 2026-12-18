export const DEFAULT_TRANSLATION_PROMPT =
  '请翻译为简体中文，允许意译、避免翻译腔；常见技术术语和专有名词保留英文原文。';

export const DEFAULT_CHAT_PROMPT =
  '请使用简体中文清晰回答，先给结论再展开细节；常见技术术语和专有名词保留英文原文。优先结合当前网页内容与译文作答，不确定的信息请直接说明，不要编造。';

export const LIMITS = {
  contextLengthMin: 256,
  contextLengthMax: 100_000_000,
  temperatureMin: 0,
  temperatureMax: 2,
  defaultTemperature: 0.3,
  maxConcurrencyMin: 1,
  defaultMaxConcurrency: 9,
  requestTimeoutMin: 5,
  requestTimeoutMax: 600,
  defaultRequestTimeout: 60,
  translationPromptMaxLength: 4000,
  chatPromptMaxLength: 4000,
  defaultCacheEntries: 500,
  defaultCacheMegabytes: 100,
  defaultChatMegabytes: 100,
  chatStorageWarnRatio: 0.9,
  chatMaxToolSteps: 6,
  chatDomHtmlChunkChars: 12_000,
  chatMarkdownSnapshotMaxChars: 24_000,
  chatDrawerMinWidth: 420,
  chatDrawerMaxWidth: 960,
  chatDrawerDefaultWidth: 660,
  chatSidebarWidth: 216,
  budgetSafetyMargin: 64,
} as const;

export const TIMINGS = {
  fetchModelsTimeoutMs: 15_000,
  catalogSyncTimeoutMs: 12_000,
  catalogRefreshIntervalMs: 24 * 60 * 60 * 1000,
  testConnectionTimeoutMs: 30_000,
  streamReconnectDelayMs: 500,
  maxStreamReconnects: 5,
  immersiveDeltaThrottleMs: 80,
  maxRetryAttempts: 3,
  retryBaseDelayMs: 500,
  toastDurationMs: 3000,
  statusDismissMs: 5000,
  dynamicDebounceMs: 350,
  dynamicMaxWaitMs: 1500,
} as const;

export const TASK_STREAM_PORT_NAME = 'sparktrans-task-stream';
export const CHAT_STREAM_PORT_NAME = 'sparktrans-chat-stream';

export const STORAGE = {
  settingsLockName: 'sparktrans-settings',
  providerCatalogKey: 'providerCatalogCache',
  cacheDbName: 'sparktrans',
  cacheStoreName: 'translation_cache',
  pageCacheVersion: 2,
  usageDbName: 'sparktrans_usage',
  usageStoreName: 'calls',
  chatDbName: 'sparktrans_chat',
  chatStoreName: 'conversations',
} as const;

const AD_CONTAINER_SELECTOR =
  'ins.adsbygoogle,[data-ad-slot],[data-ad-client],[data-google-query-id],[aria-label="advertisement" i],[aria-label="sponsored" i],[data-testid="advertisement" i]';

export const DOM_TRANSLATION = {
  adContainerSelector: AD_CONTAINER_SELECTOR,
  excludedSelector: `[data-sparktrans-ui],script,style,noscript,template,svg,video,audio,canvas,iframe,object,embed,math,mjx-container,.katex,.katex-display,input,textarea,select,[contenteditable]:not([contenteditable="false" i]),[translate="no" i],.notranslate,[hidden],[aria-hidden="true" i],${AD_CONTAINER_SELECTOR}`,
  blockOwnerSelector:
    'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,dt,dd,figcaption,div,section,article,header,footer,nav,main',
  visibilityAttributes: ['style', 'class', 'hidden', 'open', 'aria-hidden'],
} as const;

export const READER_OPTIONS = {
  views: [
    ['translation', '译文'],
    ['original', '原文'],
  ],
  fontSizes: [
    ['14', '小字号'],
    ['16', '中字号'],
    ['19', '大字号'],
  ],
  widths: [
    ['640', '窄版心'],
    ['860', '适中版心'],
    ['1100', '宽版心'],
  ],
  themes: [
    ['auto', '跟随系统'],
    ['light', '浅色'],
    ['dark', '深色'],
  ],
  lightThemes: [
    ['paper', '暖纸', '#f6f4ef', '#2e2b27'],
    ['snow', '晴雪', '#fbfbfc', '#24292f'],
    ['mist', '雾灰', '#f2f3f5', '#2b3038'],
    ['sage', '青墨', '#edf3ec', '#25332b'],
    ['sky', '晴空', '#eef4f8', '#243442'],
    ['latte', '暖咖', '#f3e9d7', '#3b2f24'],
  ],
  darkThemes: [
    ['charcoal', '柔炭', '#16171a', '#d6d7dc'],
    ['midnight', '夜蓝', '#0f172a', '#d8e1ee'],
  ],
  narrowScreenBreakpoint: 1024,
} as const;
