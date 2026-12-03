import type { Profile } from '@/src/services/config';
import { LIMITS } from '@/src/shared/constants';
import type { TranslationMode } from '@/src/shared/types';
import { translationMessages } from './prompt';

export function inputBudget(profile: Profile, mode: TranslationMode, userPrompt: string): number {
  if (!profile.contextLength || profile.contextLength < LIMITS.contextLengthMin) {
    throw new Error('请在供应商设置中填写有效的上下文长度。');
  }
  const overhead = translationMessages(mode, userPrompt, [{ id: '', text: '', kind: 'text' }]).reduce(
    (sum, message) => sum + message.content.length,
    0,
  );
  const budget = Math.floor(profile.contextLength / 2) - overhead - LIMITS.budgetSafetyMargin;
  if (budget < 1) throw new Error('上下文长度不足以容纳翻译要求，请增大上下文或缩短翻译提示词。');
  return budget;
}
