import pino from 'pino';
import pretty from 'pino-pretty';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';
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
  const config = {
    level: minLevel,
    base: { service },
    messageKey: 'message',
    timestamp: () => `,"timestamp":"${new Date().toISOString()}"`,
    formatters: { level: (label: string) => ({ level: label }) },
  };
  const destination = (stream: NodeJS.WriteStream) =>
    useJson
      ? stream
      : pretty({
          destination: stream,
          colorize: !process.env.NO_COLOR && Boolean(stream.isTTY),
          messageKey: 'message',
          timestampKey: 'timestamp',
          singleLine: true,
        });
  const stdout = pino(config, destination(process.stdout));
  const stderr = pino(config, destination(process.stderr));
  const log = (level: LogLevel, message: string, context?: Record<string, unknown>) => {
    const logger = level === 'warn' || level === 'error' ? stderr : stdout;
    logger[level](context ? (sanitizeContext(context) as Record<string, unknown>) : {}, redactSensitiveText(message));
  };

  return {
    debug: (message, context) => log('debug', message, context),
    info: (message, context) => log('info', message, context),
    warn: (message, context) => log('warn', message, context),
    error: (message, context) => log('error', message, context),
  };
}
