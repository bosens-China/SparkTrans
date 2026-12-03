export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const LEVEL_COLOR: Record<LogLevel, string> = {
  debug: '\x1b[90m',
  info: '\x1b[36m',
  warn: '\x1b[33m',
  error: '\x1b[31m',
};

const RESET_COLOR = '\x1b[0m';
const SENSITIVE_KEY_PATTERN = /(token|secret|password|authorization|code_verifier|id_token_hint)/i;
const SENSITIVE_URL_PARAM_PATTERN =
  /([?&](?:id_token_hint|access_token|refresh_token|code|code_verifier)=)([^&#\s]+)/gi;

export function redactSensitiveText(input: string): string {
  return input
    .replace(SENSITIVE_URL_PARAM_PATTERN, '$1[REDACTED]')
    .replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
}

function sanitizeContext(value: unknown): unknown {
  if (typeof value === 'string') return redactSensitiveText(value);
  if (Array.isArray(value)) return value.map((item) => sanitizeContext(item));
  if (typeof value === 'object' && value !== null) {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        output[key] = '[REDACTED]';
      } else {
        output[key] = sanitizeContext(item);
      }
    }
    return output;
  }
  return value;
}

export interface Logger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

export interface LoggerOptions {
  service?: string;
  level?: LogLevel;
  json?: boolean;
}

function parseLevel(raw?: string): LogLevel {
  const normalized = raw?.toLowerCase();
  if (normalized === 'debug' || normalized === 'info' || normalized === 'warn' || normalized === 'error') {
    return normalized;
  }
  return 'info';
}

export function createLogger(options: LoggerOptions = {}): Logger {
  const service = options.service ?? 'sparktrans-bridge';
  const minLevel = options.level ?? parseLevel(process.env.LOG_LEVEL);
  const useJson = options.json ?? (process.env.LOG_FORMAT === 'json' || process.env.NODE_ENV === 'production');

  const log = (level: LogLevel, message: string, context?: Record<string, unknown>) => {
    if (LEVEL_RANK[level] < LEVEL_RANK[minLevel]) return;
    const timestamp = new Date().toISOString();
    const safeMessage = redactSensitiveText(message);
    const safeContext = context ? (sanitizeContext(context) as Record<string, unknown>) : undefined;

    if (useJson) {
      const entry = {
        timestamp,
        level,
        service,
        message: safeMessage,
        ...(safeContext ?? {}),
      };
      const line = JSON.stringify(entry);
      if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`);
      else process.stdout.write(`${line}\n`);
      return;
    }

    const color = LEVEL_COLOR[level];
    const contextSuffix = safeContext ? ` ${JSON.stringify(safeContext)}` : '';
    const line = `${timestamp} ${color}${level.toUpperCase().padEnd(5)}${RESET_COLOR} [${service}] ${safeMessage}${contextSuffix}`;
    if (level === 'error' || level === 'warn') process.stderr.write(`${line}\n`);
    else process.stdout.write(`${line}\n`);
  };

  return {
    debug: (message, context) => log('debug', message, context),
    info: (message, context) => log('info', message, context),
    warn: (message, context) => log('warn', message, context),
    error: (message, context) => log('error', message, context),
  };
}
