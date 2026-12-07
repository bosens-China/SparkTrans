export function normalizeBaseUrl(value: string): string {
  return value
    .trim()
    .replace(/\/+$/, '')
    .replace(/\/chat\/completions$/, '');
}

export function isLocalBridgeUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      ['http:', 'https:'].includes(url.protocol) &&
      ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
    );
  } catch {
    return false;
  }
}

const TRACKING_QUERY_PARAMS = new Set([
  'fbclid',
  'gclid',
  'dclid',
  'gbraid',
  'wbraid',
  'msclkid',
  'twclid',
  'igshid',
  'mc_cid',
  'mc_eid',
]);

function isTrackingQueryParam(name: string): boolean {
  const lower = name.toLowerCase();
  return lower.startsWith('utm_') || TRACKING_QUERY_PARAMS.has(lower);
}

function cleanSearch(url: URL): string {
  if (!url.search) return '';
  const parts = url.search.slice(1).split('&');
  const kept = parts.filter((part) => {
    const [rawKey] = part.split('=', 1);
    // Decode only the key for classification. Retain the original serialized segment.
    const key = new URLSearchParams(`k=${rawKey}`).get('k')!;
    return !isTrackingQueryParam(key);
  });
  if (kept.length === parts.length) return url.search;
  return kept.some(Boolean) ? `?${kept.join('&')}` : '';
}

export function normalizePageCacheUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const keepHash = url.hash.startsWith('#/') || url.hash.startsWith('#!');
    return `${url.origin}${url.pathname}${cleanSearch(url)}${keepHash ? url.hash : ''}`;
  } catch {
    return undefined;
  }
}

export function pageRouteKey(value?: string): string {
  if (!value) return '';
  return normalizePageCacheUrl(value) ?? value;
}

export function pageAvailability(tab?: { url?: string; status?: string }): 'loading' | 'ready' | 'unsupported' {
  if (!tab) return 'unsupported';
  if (tab.status === 'loading') return 'loading';
  try {
    const url = new URL(tab.url ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.hostname === 'chromewebstore.google.com')
      return 'unsupported';
    return tab.status === 'complete' ? 'ready' : 'loading';
  } catch {
    return 'unsupported';
  }
}
