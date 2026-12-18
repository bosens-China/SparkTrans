import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { z } from 'zod';
import { isLocalBridgeUrl } from '@/src/shared/urls';
import { DEFAULT_CHAT_PROMPT, DEFAULT_TRANSLATION_PROMPT, LIMITS, STORAGE } from '@/src/shared/constants';

export const profileSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  baseUrl: z
    .url()
    .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), 'URL must use HTTP or HTTPS'),
  apiKey: z.string(),
  model: z.string().min(1),
  provider: z.string().default('custom'),
  contextLength: z.number().int().min(LIMITS.contextLengthMin).max(LIMITS.contextLengthMax).optional(),
  temperature: z
    .number()
    .min(LIMITS.temperatureMin)
    .max(LIMITS.temperatureMax)
    .nullable()
    .default(LIMITS.defaultTemperature),
  maxConcurrency: z.number().int().min(LIMITS.maxConcurrencyMin).default(LIMITS.defaultMaxConcurrency),
  requestTimeout: z
    .number()
    .int()
    .min(LIMITS.requestTimeoutMin)
    .max(LIMITS.requestTimeoutMax)
    .default(LIMITS.defaultRequestTimeout),
});

export const requiredContextProfileSchema = profileSchema.extend({
  contextLength: z.number().int().min(LIMITS.contextLengthMin).max(LIMITS.contextLengthMax),
});

export type Profile = z.infer<typeof profileSchema>;

export const readerSettingsSchema = z.object({
  fontSize: z.enum(['14', '16', '19']).default('16'),
  width: z.enum(['640', '860', '1100']).default('860'),
  defaultTocOpen: z.boolean().default(true),
  theme: z.enum(['auto', 'light', 'dark']).default('auto'),
  lightTheme: z.enum(['paper', 'snow', 'mist', 'sage', 'sky', 'latte']).default('paper'),
  darkTheme: z.enum(['charcoal', 'midnight']).default('charcoal'),
});

export type ReaderSettings = z.infer<typeof readerSettingsSchema>;

export const chatFabPositionSchema = z.object({
  side: z.enum(['left', 'right']).default('right'),
  topPercent: z.number().min(5).max(95).default(72),
});

export const chatSettingsSchema = z.object({
  prompt: z.string().max(LIMITS.chatPromptMaxLength).default(DEFAULT_CHAT_PROMPT),
  fabEnabled: z.boolean().default(true),
  fabPosition: chatFabPositionSchema.default({ side: 'right', topPercent: 72 }),
  hiddenDomains: z.array(z.string().min(1)).default([]),
  drawerWidth: z
    .number()
    .int()
    .catch(LIMITS.chatDrawerDefaultWidth)
    .transform((v) => Math.min(LIMITS.chatDrawerMaxWidth, Math.max(LIMITS.chatDrawerMinWidth, v)))
    .default(LIMITS.chatDrawerDefaultWidth),
});

export const pageChatPreferenceSchema = z.union([
  z.strictObject({ hideDomain: z.string().min(1) }),
  z.strictObject({ fabEnabled: z.literal(false) }),
  z.strictObject({ fabPosition: chatFabPositionSchema }),
  z.strictObject({ drawerWidth: z.number().int().positive() }),
]);

export async function savePageChatPreference(preference: z.infer<typeof pageChatPreferenceSchema>): Promise<void> {
  const result = await browser.runtime.sendMessage({ type: 'chat-save-preference', preference });
  if (!result?.ok) throw new Error(result?.error || '保存聊天设置失败，请重试。');
}

export type ChatSettings = z.infer<typeof chatSettingsSchema>;

export const defaultChatSettings: ChatSettings = {
  prompt: DEFAULT_CHAT_PROMPT,
  fabEnabled: true,
  fabPosition: { side: 'right', topPercent: 72 },
  hiddenDomains: [],
  drawerWidth: LIMITS.chatDrawerDefaultWidth,
};

export const settingsSchema = z.object({
  profiles: z.array(profileSchema).default([]),
  activeProfileId: z.string().default(''),
  translationPreference: z.string().max(LIMITS.translationPromptMaxLength).default(DEFAULT_TRANSLATION_PROMPT),
  translateCodeBlocks: z.boolean().default(true),
  readerSettings: readerSettingsSchema.default({
    fontSize: '16',
    width: '860',
    defaultTocOpen: true,
    theme: 'auto',
    lightTheme: 'paper',
    darkTheme: 'charcoal',
  }),
  chatSettings: chatSettingsSchema.default(defaultChatSettings),
  bridgeUrl: z
    .url()
    .refine((value) => ['http:', 'https:'].includes(new URL(value).protocol), 'URL must use HTTP or HTTPS')
    .default(BRIDGE_DEFAULTS.url),
  bridgePairing: z.object({ url: z.string().url(), key: z.string().min(1) }).optional(),
  chatgptWelcomeSeen: z.boolean().default(false),
});

export type Settings = z.infer<typeof settingsSchema>;

export function pairedProfile(profile: Profile, settings: Settings): Profile {
  if (profile.provider !== BRIDGE_DEFAULTS.providerId) return profile;
  const pairing = settings.bridgePairing;
  if (!pairing || !isLocalBridgeUrl(pairing.url) || profile.baseUrl !== `${pairing.url}/v1`)
    throw new Error('请先在供应商设置中配对本地助手。');
  return { ...profile, apiKey: pairing.key };
}

export function isProfileReady(profile?: Profile): profile is Profile & { contextLength: number } {
  return Boolean(profile && profile.contextLength && profile.contextLength >= LIMITS.contextLengthMin);
}

export function resolveReadyProfile(settings: Settings): (Profile & { contextLength: number }) | undefined {
  const active = settings.profiles.find((p) => p.id === settings.activeProfileId);
  return isProfileReady(active) ? active : undefined;
}

export const defaults: Settings = {
  profiles: [],
  activeProfileId: '',
  translationPreference: DEFAULT_TRANSLATION_PROMPT,
  translateCodeBlocks: true,
  readerSettings: {
    fontSize: '16',
    width: '860',
    defaultTocOpen: true,
    theme: 'auto',
    lightTheme: 'paper',
    darkTheme: 'charcoal',
  },
  chatSettings: defaultChatSettings,
  bridgeUrl: BRIDGE_DEFAULTS.url,
  chatgptWelcomeSeen: false,
};

export async function readSettings(): Promise<Settings> {
  const { settings } = await browser.storage.local.get('settings');
  const result = settingsSchema.safeParse(settings ?? defaults);
  return result.success ? result.data : defaults;
}

export async function changeSettings(change: (settings: Settings) => Settings): Promise<Settings> {
  const write = async () => {
    const next = settingsSchema.parse(change(await readSettings()));
    await browser.storage.local.set({ settings: next });
    return next;
  };
  return typeof navigator !== 'undefined' && navigator.locks
    ? navigator.locks.request(STORAGE.settingsLockName, write)
    : write();
}
