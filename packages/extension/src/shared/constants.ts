export const DEFAULT_TRANSLATION_PROMPT =
  '请翻译为简体中文，允许意译、避免翻译腔；常见技术术语和专有名词保留英文原文。';

export const LIMITS = {
  contextLengthMin: 256,
  contextLengthMax: 100_000_000,
  temperatureMin: 0,
  temperatureMax: 2,
  defaultTemperature: 0.3,
  maxConcurrencyMin: 1,
  maxConcurrencyMax: 8,
  defaultMaxConcurrency: 3,
  requestTimeoutMin: 5,
  requestTimeoutMax: 600,
  defaultRequestTimeout: 60,
  translationPromptMaxLength: 4000,
  defaultCacheEntries: 500,
  defaultCacheMegabytes: 100,
  budgetSafetyMargin: 64,
} as const;

export const TIMINGS = {
  fetchModelsTimeoutMs: 15_000,
  catalogSyncTimeoutMs: 12_000,
  catalogRefreshIntervalMs: 24 * 60 * 60 * 1000,
  testConnectionTimeoutMs: 30_000,
  pollIntervalMs: 800,
  pollErrorRetryIntervalMs: 1000,
  maxPollErrors: 3,
  maxRetryAttempts: 3,
  retryBaseDelayMs: 500,
  toastDurationMs: 3000,
  statusDismissMs: 5000,
  downloadRevokeDelayMs: 1000,
} as const;

export const STORAGE = {
  settingsLockName: 'sparktrans-settings',
  providerCatalogKey: 'providerCatalogCache',
  cacheDbName: 'sparktrans',
  cacheStoreName: 'translation_cache',
  usageDbName: 'sparktrans_usage',
  usageStoreName: 'calls',
} as const;

export const DOM_TRANSLATION = {
  nodeMarkerPrefix: '⟦SPARK_NODE_',
  nodeMarkerSuffix: '⟧',
  excludedSelector:
    'script,style,noscript,svg,video,iframe,code,pre,kbd,samp,var,input,textarea,select,[contenteditable]:not([contenteditable="false" i]), [translate="no" i],.notranslate,[hidden],[aria-hidden="true"]',
  codeProtectedAncestorSelector:
    'script,style,noscript,svg,video,iframe,[hidden],[aria-hidden="true"],[contenteditable]:not([contenteditable="false" i]),[translate="no" i],.notranslate',
  blockOwnerSelector:
    'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,dt,dd,figcaption,div,section,article,header,footer,nav,main',
} as const;

export const READER_OPTIONS = {
  views: [
    ['translation', '译文阅读'],
    ['original', '原文查看'],
    ['source', 'Markdown 源码'],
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
  narrowScreenBreakpoint: 800,
} as const;
