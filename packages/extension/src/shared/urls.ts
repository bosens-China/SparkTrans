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

export function normalizePageCacheUrl(value?: string): string | undefined {
  if (!value) return undefined;
  try {
    const url = new URL(value);
    const keepHash = url.hash.startsWith('#/') || url.hash.startsWith('#!');
    return `${url.origin}${url.pathname}${url.search}${keepHash ? url.hash : ''}`;
  } catch {
    return undefined;
  }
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
