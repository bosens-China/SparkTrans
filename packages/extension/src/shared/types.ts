export type TranslationMode = 'one_click' | 'immersive';

export interface Unit {
  id: string;
  text: string;
  kind: 'text' | 'code';
}

export interface TranslationProgress {
  status: 'pending' | 'running' | 'completed' | 'partial_failed' | 'failed' | 'cancelled';
  total: number;
  completed: number;
  results: Record<string, string>;
  streaming?: Record<string, string>;
  failed: string[];
  oversized?: string[];
  error?: string;
  fromCache?: boolean;
}

export interface StateSnapshotEvent {
  type: 'STATE_SNAPSHOT';
  snapshot: TranslationProgress;
}

export interface UsageSummary {
  model: string;
  input: number;
  output: number;
  estimated: boolean;
}
