import { closeSync, openSync, readFileSync, rmSync } from 'node:fs';
import { access, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import {
  extractLatestPairingCode,
  parseConfiguredPortFromContent,
  WINDOWS_PID_FILE,
  WINDOWS_SERVICE_ENV_KEY,
  type ServicePaths,
  type SupportedServicePlatform,
} from './templates';

export interface ServiceCommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface DetachedSpawnOptions {
  stdoutPath?: string;
  stderrPath?: string;
  env?: NodeJS.ProcessEnv;
}

export function defaultRunCommand(command: string, args: string[]): ServiceCommandResult {
  const result = spawnSync(command, args, { encoding: 'utf8' });
  return {
    status: result.status ?? 1,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? (result.error ? result.error.message : ''),
  };
}

export function defaultSpawnDetached(
  command: string,
  args: string[],
  options?: DetachedSpawnOptions,
): number | undefined {
  let stdoutFd: number | undefined;
  let stderrFd: number | undefined;
  try {
    stdoutFd = options?.stdoutPath ? openSync(options.stdoutPath, 'a') : undefined;
    stderrFd = options?.stderrPath ? openSync(options.stderrPath, 'a') : undefined;
    const child = spawn(command, args, {
      detached: true,
      stdio: ['ignore', stdoutFd ?? 'ignore', stderrFd ?? 'ignore'],
      windowsHide: true,
      env: options?.env ? { ...process.env, ...options.env } : process.env,
    });
    child.unref();
    return child.pid;
  } finally {
    if (stdoutFd !== undefined) closeSync(stdoutFd);
    if (stderrFd !== undefined) closeSync(stderrFd);
  }
}

export async function probeBridgeHealth(port: number, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await fetchImpl(`http://${BRIDGE_DEFAULTS.host}:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!response.ok) return false;
    const payload = (await response.json()) as {
      code?: unknown;
      data?: { status?: unknown; hostId?: unknown } | null;
    };
    return (
      payload?.code === 'OK' &&
      payload?.data?.status === 'ok' &&
      typeof payload?.data?.hostId === 'string' &&
      payload.data.hostId.length > 0
    );
  } catch {
    return false;
  }
}

export async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function getFileSize(path: string): Promise<number> {
  try {
    return (await stat(path)).size;
  } catch {
    return 0;
  }
}

export function isWindowsNodeProcess(
  pid: number,
  runCommand: (command: string, args: string[]) => ServiceCommandResult = defaultRunCommand,
): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  const result = runCommand('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH']);
  if (result.status !== 0) return false;
  return result.stdout.split(/\r?\n/).some((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('"')) return false;
    const cols = trimmed.split('","').map((col) => col.replaceAll('"', '').trim());
    return cols[0]?.toLowerCase() === 'node.exe' && cols[1] === String(pid);
  });
}

export function defaultIsProcessAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

export function defaultKillProcess(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 'SIGTERM');
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return false;
    throw error;
  }
}

export function createProcessAliveChecker(
  platform: SupportedServicePlatform,
  runCommand: (command: string, args: string[]) => ServiceCommandResult,
): (pid: number) => boolean {
  return platform === 'win32' ? (pid) => isWindowsNodeProcess(pid, runCommand) : defaultIsProcessAlive;
}

export function createProcessKiller(
  platform: SupportedServicePlatform,
  runCommand: (command: string, args: string[]) => ServiceCommandResult,
): (pid: number) => boolean {
  return (pid) => {
    if (platform === 'win32' && !isWindowsNodeProcess(pid, runCommand)) return false;
    return defaultKillProcess(pid);
  };
}

export async function readWindowsServicePid(pidPath: string | undefined): Promise<number | undefined> {
  if (!pidPath) return undefined;
  try {
    const raw = (await readFile(pidPath, 'utf8')).trim();
    const pid = Number.parseInt(raw, 10);
    return Number.isInteger(pid) && pid > 0 && String(pid) === raw ? pid : undefined;
  } catch {
    return undefined;
  }
}

export async function syncWindowsServicePid(
  dataDir: string,
  options: { platform?: NodeJS.Platform; env?: NodeJS.ProcessEnv; pid?: number } = {},
): Promise<string | null> {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const pid = options.pid ?? process.pid;
  if (platform !== 'win32' || env[WINDOWS_SERVICE_ENV_KEY] !== '1') return null;
  const pidPath = join(resolve(dataDir), WINDOWS_PID_FILE);
  await writeFile(pidPath, `${pid}\n`, 'utf8');
  return pidPath;
}

export function cleanupWindowsServicePidSync(pidPath: string | null, expectedPid: number = process.pid): void {
  if (!pidPath) return;
  try {
    if (readFileSync(pidPath, 'utf8').trim() === String(expectedPid)) {
      rmSync(pidPath, { force: true });
    }
  } catch {
    // Ignore missing or already rotated PID file during shutdown.
  }
}

export async function stopWindowsServiceProcess(
  pidPath: string | undefined,
  killProcess: (pid: number) => boolean | void = defaultKillProcess,
): Promise<boolean> {
  if (!pidPath) return false;
  const pid = await readWindowsServicePid(pidPath);
  let stopped = false;
  if (pid !== undefined) {
    try {
      stopped = killProcess(pid) !== false;
    } catch {
      stopped = false;
    }
  }
  await rm(pidPath, { force: true });
  return stopped;
}

export async function readConfiguredPort(
  platform: SupportedServicePlatform,
  paths: ServicePaths,
): Promise<number | undefined> {
  const targetPath = platform === 'win32' ? paths.windowsLauncherPath : paths.configPath;
  if (!targetPath) return undefined;
  try {
    const content = await readFile(targetPath, 'utf8');
    return parseConfiguredPortFromContent(platform, content);
  } catch {
    return undefined;
  }
}

export async function hasExistingPairing(dataDir: string): Promise<boolean> {
  try {
    const raw = await readFile(join(dataDir, 'state.json'), 'utf8');
    const parsed = JSON.parse(raw) as { pairedAt?: unknown; accounts?: unknown[] };
    return Boolean(parsed.pairedAt || (Array.isArray(parsed.accounts) && parsed.accounts.length > 0));
  } catch {
    return false;
  }
}

export async function waitForPairingCodeFromLog(
  stdoutLog: string,
  options: { minOffset?: number; timeoutMs?: number; pollIntervalMs?: number } = {},
): Promise<string | null> {
  const minOffset = options.minOffset ?? 0;
  const timeoutMs = options.timeoutMs ?? 1500;
  const pollIntervalMs = options.pollIntervalMs ?? 100;
  const deadline = Date.now() + timeoutMs;

  while (true) {
    try {
      const buffer = await readFile(stdoutLog);
      const slice = minOffset > 0 && buffer.length >= minOffset ? buffer.subarray(minOffset) : buffer;
      const code = extractLatestPairingCode(slice.toString('utf8'));
      if (code) return code;
    } catch {
      // Log file may not be created yet while background service is starting up.
    }

    const remaining = deadline - Date.now();
    if (remaining <= 0) return null;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, Math.min(pollIntervalMs, remaining)));
  }
}
