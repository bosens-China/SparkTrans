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
  streamReconnectDelayMs: 500,
  maxStreamReconnects: 5,
  immersiveDeltaThrottleMs: 80,
  maxRetryAttempts: 3,
  retryBaseDelayMs: 500,
  toastDurationMs: 3000,
  statusDismissMs: 5000,
} as const;

export const TASK_STREAM_PORT_NAME = 'sparktrans-task-stream';

export const STORAGE = {
  settingsLockName: 'sparktrans-settings',
  providerCatalogKey: 'providerCatalogCache',
  cacheDbName: 'sparktrans',
  cacheStoreName: 'translation_cache',
  usageDbName: 'sparktrans_usage',
  usageStoreName: 'calls',
} as const;

const AD_CONTAINER_SELECTOR =
  'ins.adsbygoogle,[data-ad-slot],[data-ad-client],[data-google-query-id],[aria-label="advertisement" i],[aria-label="sponsored" i],[data-testid="advertisement" i]';

export const DOM_TRANSLATION = {
  nodeMarkerPrefix: '⟦SPARK_NODE_',
  nodeMarkerSuffix: '⟧',
  adContainerSelector: AD_CONTAINER_SELECTOR,
  excludedSelector: `script,style,noscript,svg,video,iframe,code,pre,kbd,samp,var,input,textarea,select,[contenteditable]:not([contenteditable="false" i]), [translate="no" i],.notranslate,[hidden],[aria-hidden="true"],${AD_CONTAINER_SELECTOR}`,
  codeProtectedAncestorSelector:
    'script,style,noscript,svg,video,iframe,[hidden],[aria-hidden="true"],[contenteditable]:not([contenteditable="false" i]),[translate="no" i],.notranslate',
  blockOwnerSelector:
    'p,h1,h2,h3,h4,h5,h6,li,blockquote,td,th,dt,dd,figcaption,div,section,article,header,footer,nav,main',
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
  narrowScreenBreakpoint: 800,
} as const;
