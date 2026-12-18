import type { TaskSubscription } from '@/src/shared/messages';
import type { TaskDeltaEvent, TranslationProgress } from '@/src/shared/types';
import { applyTranslation, type ApplyOptions, type PageText, type TextSnapshot } from './collector';
import type { DomWatcher, RouteGuard } from './observer';
import { createStatusBar, type StatusBarHandle } from './status-bar';

export interface ActiveIncrementalTask {
  unsubscribe?: TaskSubscription;
}

export interface PageState {
  document: Document;
  url: string;
  preference: string;
  prompt: string;
  translateCodeBlocks: boolean;
  state: 'running' | 'waiting' | 'translated' | 'partial' | 'original';
  watching: boolean;
  incomplete: boolean;
  rescanAfterFailure: boolean;
  failures: Map<string, { nodes: Text[]; label: string; retry: (bar: StatusBarHandle) => void }>;
  watchGeneration: number;
  initialTaskId?: string;
  initialSub?: TaskSubscription;
  incrementalTasks: Set<ActiveIncrementalTask>;
  incSeq: number;
  restoredNodes: TextSnapshot[];
  inFlightNodes: WeakSet<Text>;
  pendingDirty: Set<Element>;
  watcher: DomWatcher;
  routeGuard: RouteGuard;
  statusBar?: StatusBarHandle;
}

export function snapshotTextNodes(nodes: Map<string, TextSnapshot>): Text[] {
  const list: Text[] = [];
  for (const snapshot of nodes.values()) {
    if (snapshot.parts) {
      for (const part of snapshot.parts) list.push(part.node);
    } else {
      list.push(snapshot.node);
    }
  }
  return list;
}

export function addInFlight(set: WeakSet<Text>, nodes: Text[]): void {
  for (const node of nodes) set.add(node);
}

export function removeInFlight(set: WeakSet<Text>, nodes: Text[]): void {
  for (const node of nodes) set.delete(node);
}

export function makeStatusBar(session: PageState, label: string): StatusBarHandle {
  session.statusBar?.dismiss();
  const bar = createStatusBar(session.document, label, {
    ignoreHost: session.watcher.ignoreHost,
    unignoreHost: session.watcher.unignoreHost,
    onDismiss: () => {
      if (session.statusBar === bar) session.statusBar = undefined;
    },
  });
  session.statusBar = bar;
  return bar;
}

export function applyBatchEntries(
  session: PageState,
  text: PageText,
  entries: Record<string, string>,
  final: boolean,
  finalized: Set<string>,
  skipped: Set<string>,
): void {
  const applyOptions: ApplyOptions = {
    phase: final ? 'final' : 'preview',
    prompt: session.prompt,
    beforeMutate: session.watcher.withSelfMutation,
  };
  for (const [id, value] of Object.entries(entries)) {
    const snapshot = text.nodes.get(id);
    if (!snapshot || finalized.has(id) || skipped.has(id)) continue;
    const isPreviewUpdate = snapshot.translated !== undefined;
    if (!applyTranslation(snapshot, value, isPreviewUpdate, applyOptions)) {
      skipped.add(id);
      continue;
    }
    if (final) finalized.add(id);
  }
}

export function mergeProgressSnapshot(
  current: TranslationProgress,
  snapshot: TranslationProgress,
): TranslationProgress {
  return {
    ...snapshot,
    results: { ...current.results, ...snapshot.results },
    streaming: { ...current.streaming, ...snapshot.streaming },
  };
}

export function mergeProgressDelta(current: TranslationProgress, delta: TaskDeltaEvent): TranslationProgress {
  return {
    ...current,
    status: delta.status,
    total: delta.total,
    completed: delta.completed,
    unitTotal: delta.unitTotal ?? current.unitTotal,
    unitCompleted: delta.unitCompleted ?? current.unitCompleted,
    percent: delta.percent ?? current.percent,
    tokensPerSec: delta.tokensPerSec ?? current.tokensPerSec,
    ...(delta.error !== undefined ? { error: delta.error } : {}),
    ...(delta.failed ? { failed: [...new Set([...current.failed, ...delta.failed])] } : {}),
  };
}

export function emptyProgress(): TranslationProgress {
  return { status: 'pending', total: 0, completed: 0, results: {}, streaming: {}, failed: [] };
}

// The shared status bar offers the oldest outstanding failure first.
export function showPendingRetry(session: PageState, bar: StatusBarHandle): boolean {
  const failure = session.failures.values().next().value;
  if (!failure) return false;
  bar.cancelDismiss();
  bar.setProgress(null);
  bar.hidePrimaryAction();
  bar.setLabel(failure.label);
  bar.showRetry(() => failure.retry(bar));
  bar.showClose();
  return true;
}

export function teardownSessionCore(session: PageState, mode: 'route-change' | 'reset'): void {
  session.watchGeneration++;
  session.watching = false;
  session.watcher.stop();
  session.routeGuard.stop();
  session.pendingDirty.clear();
  session.initialSub?.();
  session.initialSub = undefined;
  for (const task of session.incrementalTasks) {
    if (mode === 'reset') task.unsubscribe?.stop();
    else task.unsubscribe?.();
  }
  session.incrementalTasks.clear();
  session.statusBar?.dismiss();
  session.statusBar = undefined;
}

export function stopSessionWatching(session: PageState): void {
  session.watchGeneration++;
  session.watching = false;
  session.watcher.stop();
  session.pendingDirty.clear();
  for (const task of session.incrementalTasks) {
    task.unsubscribe?.stop();
  }
  session.incrementalTasks.clear();
  session.inFlightNodes = new WeakSet();
}
