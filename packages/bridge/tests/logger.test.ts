import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLogger } from '../src/logger';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('logger', () => {
  it('filters levels, separates output streams, and redacts secrets in JSON logs', () => {
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    const logger = createLogger({ level: 'info', json: true });

    logger.debug('hidden');
    logger.info('Bearer abc.def', {
      accessToken: 'secret-token',
      nested: [{ authorization: 'secret-auth', url: 'https://example.com/?code=secret-code' }],
      requestId: 'request-1',
    });
    logger.warn('warning');

    expect(stdout).toHaveBeenCalledTimes(1);
    expect(stderr).toHaveBeenCalledTimes(1);
    const entry = JSON.parse(String(stdout.mock.calls[0][0]));
    expect(entry).toMatchObject({
      level: 'info',
      service: 'sparktrans-bridge',
      message: 'Bearer [REDACTED]',
      accessToken: '[REDACTED]',
      nested: [{ authorization: '[REDACTED]', url: 'https://example.com/?code=[REDACTED]' }],
      requestId: 'request-1',
    });
    expect(entry.timestamp).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/);
    expect(JSON.parse(String(stderr.mock.calls[0][0])).level).toBe('warn');
  });

  it('prints readable logs without color when NO_COLOR is set', () => {
    vi.stubEnv('NO_COLOR', '1');
    const stdout = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    createLogger({ json: false }).info('ready');

    expect(String(stdout.mock.calls[0][0])).toContain('INFO');
    expect(String(stdout.mock.calls[0][0])).toContain('ready');
    expect(String(stdout.mock.calls[0][0])).not.toContain('\x1b[');
  });
});
