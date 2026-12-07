export type Locale = 'en' | 'zh';

export const SITE_LINKS = {
  github: 'https://github.com/bosens-China/SparkTrans',
  issues: 'https://github.com/bosens-China/SparkTrans/issues',
  email: 'yangboses@gmail.com',
  limitedUsePolicy: 'https://developer.chrome.com/docs/webstore/program-policies/limited-use',
} as const;

export function withBase(path: string): string {
  const base = import.meta.env.BASE_URL.replace(/\/+$/, '');
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return `${base}${normalized}`;
}

export function routeFor(locale: Locale, page: 'overview' | 'privacy'): string {
  if (locale === 'zh') {
    return withBase(page === 'overview' ? '/zh/' : '/zh/privacy/');
  }
  return withBase(page === 'overview' ? '/' : '/privacy/');
}
