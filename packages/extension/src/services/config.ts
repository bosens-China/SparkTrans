import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { z } from 'zod';
import { isLocalBridgeUrl } from '@/src/shared/urls';
import { DEFAULT_TRANSLATION_PROMPT, LIMITS, STORAGE } from '@/src/shared/constants';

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
  maxConcurrency: z
    .number()
    .int()
    .min(LIMITS.maxConcurrencyMin)
    .max(LIMITS.maxConcurrencyMax)
    .default(LIMITS.defaultMaxConcurrency),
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
});

export type ReaderSettings = z.infer<typeof readerSettingsSchema>;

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
  }),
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
  },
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
