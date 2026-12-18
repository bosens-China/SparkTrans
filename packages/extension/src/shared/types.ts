export type TranslationMode = 'one_click' | 'immersive';

// Both injected entrypoints share this document in the extension's isolated world.
export interface TranslationAwareDocument extends Document {
  __sparkTransPageStatus?: () => PageStatusCode;
}

export type PageStatusCode = 'original' | 'running' | 'waiting' | 'translated' | 'partial' | 'restored';

export interface PageTranslationStatus {
  status: PageStatusCode;
  watching: boolean;
  incrementalRunning?: boolean;
}

export interface Unit {
  id: string;
  text: string;
  kind: 'text' | 'code';
  /** Filtered HTML with IDs local to this unit. */
  html?: string;
  /** Multi-node text and results encode the ordered text segments as a JSON array. */
  grouped?: boolean;
  /** Structural ancestry indices (DOM tree or Markdown outline) for top-down splitting. */
  path?: number[];
  /** Semantic ancestor tag names aligned with `path` (excluding the unit's own root element; empty string for non-semantic wrappers). */
  ancestors?: string[];
}

export interface TranslationProgress {
  status: 'pending' | 'running' | 'completed' | 'partial_failed' | 'failed' | 'cancelled';
  total: number;
  completed: number;
  unitTotal?: number;
  unitCompleted?: number;
  percent?: number;
  tokensPerSec?: number;
  results: Record<string, string>;
  streaming?: Record<string, string>;
  failed: string[];
  oversized?: string[];
  uncacheable?: string[];
  error?: string;
  fromCache?: boolean;
}

export interface StateSnapshotEvent {
  type: 'STATE_SNAPSHOT';
  snapshot: TranslationProgress;
}

export interface TaskSnapshotEvent {
  type: 'TASK_SNAPSHOT';
  taskId: string;
  snapshot: TranslationProgress;
}

export interface TaskDeltaEvent {
  type: 'TASK_DELTA';
  taskId: string;
  status: TranslationProgress['status'];
  total: number;
  completed: number;
  unitTotal?: number;
  unitCompleted?: number;
  percent?: number;
  tokensPerSec?: number;
  results?: Record<string, string>;
  streaming?: Record<string, string>;
  failed?: string[];
  oversized?: string[];
  error?: string;
}

export interface TaskMissingEvent {
  type: 'TASK_MISSING';
  taskId: string;
}

export type TaskPushEvent = TaskSnapshotEvent | TaskDeltaEvent | TaskMissingEvent;

export interface UsageSummary {
  model: string;
  input: number;
  output: number;
  estimated: boolean;
}
