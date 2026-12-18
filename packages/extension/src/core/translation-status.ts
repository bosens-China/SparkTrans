import type { TranslationProgress } from '@/src/shared/types';

export function progressText(progress: TranslationProgress, unsafe = false): string {
  if (progress.status === 'pending' || progress.status === 'running') {
    const speed =
      typeof progress.tokensPerSec === 'number' && progress.tokensPerSec > 0 ? ` · ${progress.tokensPerSec} tok/s` : '';
    if (typeof progress.percent === 'number') {
      return progress.percent > 0 ? `翻译中… ${progress.percent}%${speed}` : `翻译中…${speed}`;
    }
    return progress.total > 1 ? `翻译中… ${progress.completed}/${progress.total}${speed}` : `翻译中…${speed}`;
  }
  if (progress.status === 'completed') {
    return unsafe
      ? '部分内容无法安全回填，已保留原文'
      : (progress.error ?? (progress.fromCache ? '来自缓存' : '翻译完成'));
  }
  if (progress.status === 'cancelled') return '已取消';
  return progress.oversized?.length
    ? '部分段落超出上下文上限，请调整模型上下文长度'
    : (progress.error ?? '部分内容翻译失败');
}
