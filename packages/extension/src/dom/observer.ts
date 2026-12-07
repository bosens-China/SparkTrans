import { DOM_TRANSLATION, TIMINGS } from '@/src/shared/constants';
import { pageRouteKey } from '@/src/shared/urls';

export interface DomWatcher {
  start: () => void;
  stop: () => void;
  queue: (element: Element) => void;
  isActive: () => boolean;
  withSelfMutation: <T>(fn: () => T) => T;
  ignoreHost: (node: Node) => void;
  unignoreHost: (node: Node) => void;
}

export interface RouteGuard {
  stop: () => void;
  check: () => boolean;
  notifyUrl: (nextUrl?: string) => boolean;
}

interface NavigationLike {
  addEventListener: (type: string, listener: (event: { destination?: { url?: string } }) => void) => void;
  removeEventListener: (type: string, listener: (event: { destination?: { url?: string } }) => void) => void;
}

export function createDomWatcher(
  document: Document,
  onFlush: (elements: Element[]) => void,
  options?: { debounceMs?: number; maxWaitMs?: number },
): DomWatcher {
  const debounceMs = options?.debounceMs ?? TIMINGS.dynamicDebounceMs;
  const maxWaitMs = options?.maxWaitMs ?? TIMINGS.dynamicMaxWaitMs;
  const MutationObserverCtor = document.defaultView?.MutationObserver ?? globalThis.MutationObserver;
  const ignoredHosts = new Set<Node>();
  const dirty = new Set<Element>();
  let observer: MutationObserver | undefined;
  let active = false;
  let selfDepth = 0;
  let debounceTimer: ReturnType<typeof setTimeout> | undefined;
  let maxWaitTimer: ReturnType<typeof setTimeout> | undefined;

  const isIgnored = (node: Node | null): boolean => {
    let current = node;
    while (current) {
      if (ignoredHosts.has(current)) return true;
      current = current.parentNode;
    }
    return false;
  };

  const clearTimers = () => {
    if (debounceTimer !== undefined) {
      clearTimeout(debounceTimer);
      debounceTimer = undefined;
    }
    if (maxWaitTimer !== undefined) {
      clearTimeout(maxWaitTimer);
      maxWaitTimer = undefined;
    }
  };

  const flush = () => {
    clearTimers();
    if (!active || !dirty.size) {
      dirty.clear();
      return;
    }
    const elements = Array.from(dirty).filter((el) => el.isConnected && !isIgnored(el));
    dirty.clear();
    if (elements.length) onFlush(elements);
  };

  const schedule = () => {
    if (debounceTimer !== undefined) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(flush, debounceMs);
    if (maxWaitTimer === undefined) {
      maxWaitTimer = setTimeout(flush, maxWaitMs);
    }
  };

  const handleMutations = (records: MutationRecord[]) => {
    if (!active || selfDepth > 0) return;
    let added = false;
    for (const record of records) {
      if (isIgnored(record.target)) continue;
      if (record.type === 'childList') {
        for (const node of Array.from(record.addedNodes)) {
          if (isIgnored(node)) continue;
          if (node.nodeType === 1) {
            dirty.add(node as Element);
            added = true;
          } else if (node.nodeType === 3) {
            const parent =
              (node as Text).parentElement ?? (record.target.nodeType === 1 ? (record.target as Element) : null);
            if (parent && !isIgnored(parent)) {
              dirty.add(parent);
              added = true;
            }
          }
        }
      } else if (record.type === 'characterData') {
        const parent = (record.target as Text).parentElement;
        if (parent && !isIgnored(parent)) {
          dirty.add(parent);
          added = true;
        }
      } else if (record.type === 'attributes' && record.target.nodeType === 1) {
        dirty.add(record.target as Element);
        added = true;
      }
    }
    if (added) schedule();
  };

  const start = () => {
    if (active || !document.body || !MutationObserverCtor) return;
    active = true;
    observer = new MutationObserverCtor(handleMutations);
    observer.observe(document.body, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: [...DOM_TRANSLATION.visibilityAttributes],
    });
  };

  const stop = () => {
    active = false;
    clearTimers();
    dirty.clear();
    observer?.disconnect();
    observer = undefined;
  };

  const withSelfMutation = <T>(fn: () => T): T => {
    if (!selfDepth && observer) handleMutations(observer.takeRecords());
    selfDepth++;
    try {
      return fn();
    } finally {
      observer?.takeRecords();
      selfDepth--;
    }
  };

  return {
    start,
    stop,
    queue(element) {
      if (!active || !element.isConnected) return;
      dirty.add(element);
      schedule();
    },
    isActive: () => active,
    withSelfMutation,
    ignoreHost: (node: Node) => {
      ignoredHosts.add(node);
    },
    unignoreHost: (node: Node) => {
      ignoredHosts.delete(node);
    },
  };
}

export function createRouteGuard(document: Document, onRouteChange: (nextUrl: string) => void): RouteGuard {
  const initialRoute = pageRouteKey(document.location?.href);
  const win = document.defaultView as (Window & { navigation?: NavigationLike }) | null;
  let triggered = false;

  const trigger = (nextUrl: string) => {
    if (triggered) return false;
    triggered = true;
    stop();
    onRouteChange(nextUrl);
    return true;
  };

  const check = () => {
    const current = document.location?.href ?? '';
    if (pageRouteKey(current) !== initialRoute) return trigger(current);
    return false;
  };

  const notifyUrl = (nextUrl?: string) => {
    const target = nextUrl ?? document.location?.href ?? '';
    if (target && pageRouteKey(target) !== initialRoute) return trigger(target);
    return check();
  };

  const onPopOrHash = () => {
    check();
  };

  const onNavigate = (event: { destination?: { url?: string } }) => {
    const dest = event.destination?.url;
    if (dest && pageRouteKey(dest) !== initialRoute) {
      trigger(dest);
      return;
    }
    queueMicrotask(() => {
      check();
    });
  };

  const onCurrentEntryChange = () => {
    check();
  };

  const stop = () => {
    win?.removeEventListener('popstate', onPopOrHash);
    win?.removeEventListener('hashchange', onPopOrHash);
    win?.navigation?.removeEventListener('navigate', onNavigate);
    win?.navigation?.removeEventListener('currententrychange', onCurrentEntryChange);
  };

  win?.addEventListener('popstate', onPopOrHash);
  win?.addEventListener('hashchange', onPopOrHash);
  win?.navigation?.addEventListener('navigate', onNavigate);
  win?.navigation?.addEventListener('currententrychange', onCurrentEntryChange);

  return { stop, check, notifyUrl };
}
