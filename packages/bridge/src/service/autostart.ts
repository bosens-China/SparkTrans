import { mkdir, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, resolve } from 'node:path';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import {
  createProcessAliveChecker,
  createProcessKiller,
  defaultRunCommand,
  defaultSpawnDetached,
  fileExists,
  probeBridgeHealth,
  readConfiguredPort,
  readWindowsServicePid,
  stopWindowsServiceProcess,
  type DetachedSpawnOptions,
  type ServiceCommandResult,
} from './runtime';
import {
  assertSupportedPlatform,
  getServicePaths,
  isEphemeralNpxPath,
  LAUNCHD_LABEL,
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsLauncherCmd,
  renderWindowsStartupVbs,
  SYSTEMD_UNIT_NAME,
  WINDOWS_SERVICE_ENV_KEY,
  type ServicePaths,
  type SupportedServicePlatform,
} from './templates';

export {
  extractLatestPairingCode,
  getServicePaths,
  isEphemeralNpxPath,
  LAUNCHD_LABEL,
  parseConfiguredPortFromContent,
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsLauncherCmd,
  renderWindowsStartupVbs,
  SYSTEMD_UNIT_NAME,
  WINDOWS_LAUNCHER_FILE,
  WINDOWS_PID_FILE,
  WINDOWS_SERVICE_ENV_KEY,
  WINDOWS_STARTUP_FILE,
  type ServicePaths,
  type SupportedServicePlatform,
} from './templates';
export {
  cleanupWindowsServicePidSync,
  getFileSize,
  hasExistingPairing,
  isWindowsNodeProcess,
  probeBridgeHealth,
  readConfiguredPort,
  syncWindowsServicePid,
  waitForPairingCodeFromLog,
  type DetachedSpawnOptions,
  type ServiceCommandResult,
} from './runtime';

export interface ServiceOptions {
  port: number;
  dataDir: string;
  nodePath?: string;
  scriptPath?: string;
}

export interface ServiceStatusOptions {
  port?: number;
  portExplicit?: boolean;
  dataDir: string;
}

export interface ServiceDeps {
  platform?: NodeJS.Platform;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  uid?: number;
  runCommand?: (command: string, args: string[]) => ServiceCommandResult;
  spawnDetached?: (command: string, args: string[], options?: DetachedSpawnOptions) => number | undefined | void;
  probeHealth?: (port: number) => Promise<boolean>;
  isProcessAlive?: (pid: number) => boolean;
  killProcess?: (pid: number) => boolean | void;
}

export interface ServiceInstallResult {
  platform: SupportedServicePlatform;
  port: number;
  configPath: string;
  logDir: string;
  stdoutLog: string;
  stderrLog: string;
  started: boolean;
  ephemeralWarning: boolean;
}

export interface ServiceUninstallResult {
  platform: SupportedServicePlatform;
  configPath: string;
  existed: boolean;
}

export interface ServiceStatusResult {
  platform: SupportedServicePlatform;
  installed: boolean;
  running: boolean;
  port: number;
  configPath: string;
  logDir: string;
  stdoutLog: string;
}

async function resolveLaunchBinary(
  options: ServiceOptions,
): Promise<{ nodePath: string; rawScript: string; scriptPath: string }> {
  const nodePath = options.nodePath ?? process.execPath;
  const rawScript = options.scriptPath ?? process.argv[1];
  if (!rawScript) {
    throw new Error('无法识别 sparktrans-bridge 可执行文件路径，请使用 node 或 npm 全局安装后重试。');
  }
  const scriptPath = await realpath(rawScript).catch(() => resolve(rawScript));
  return { nodePath, rawScript, scriptPath };
}

function resolveUid(uid?: number): number {
  return uid ?? (typeof process.getuid === 'function' ? process.getuid() : 0);
}

function bootoutLaunchAgent(
  uid: number,
  configPath: string,
  configExisted: boolean,
  runCommand: (command: string, args: string[]) => ServiceCommandResult,
): boolean {
  const domain = `gui/${uid}`;
  const byTarget = runCommand('launchctl', ['bootout', `${domain}/${LAUNCHD_LABEL}`]);
  if (byTarget.status === 0) return true;
  if (!configExisted) return false;
  const byPath = runCommand('launchctl', ['bootout', domain, configPath]);
  if (byPath.status === 0) return true;
  const legacyUnload = runCommand('launchctl', ['unload', '-w', configPath]);
  return legacyUnload.status === 0;
}

async function isOsBackgroundServiceRunning(
  platform: SupportedServicePlatform,
  paths: ServicePaths,
  deps: {
    uid: number;
    runCommand: (command: string, args: string[]) => ServiceCommandResult;
    isProcessAlive: (pid: number) => boolean;
  },
): Promise<boolean> {
  if (platform === 'darwin') {
    const printed = deps.runCommand('launchctl', ['print', `gui/${deps.uid}/${LAUNCHD_LABEL}`]);
    return printed.status === 0 && /state\s*=\s*running/i.test(printed.stdout);
  }
  if (platform === 'linux') {
    const active = deps.runCommand('systemctl', ['--user', 'is-active', SYSTEMD_UNIT_NAME]);
    return active.status === 0 && active.stdout.trim() === 'active';
  }
  const pid = await readWindowsServicePid(paths.windowsPidPath);
  return pid !== undefined && deps.isProcessAlive(pid);
}

export async function installAutoStartService(
  options: ServiceOptions,
  deps: ServiceDeps = {},
): Promise<ServiceInstallResult> {
  const platform = assertSupportedPlatform(deps.platform ?? process.platform);
  const homeDir = deps.homeDir ?? homedir();
  const env = deps.env ?? process.env;
  const uid = resolveUid(deps.uid);
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const spawnDetached = deps.spawnDetached ?? defaultSpawnDetached;
  const probeHealth = deps.probeHealth ?? probeBridgeHealth;
  const isProcessAlive = deps.isProcessAlive ?? createProcessAliveChecker(platform, runCommand);
  const killProcess = deps.killProcess ?? createProcessKiller(platform, runCommand);
  const dataDir = resolve(options.dataDir);
  const paths = getServicePaths(platform, homeDir, env, dataDir);
  const { nodePath, rawScript, scriptPath } = await resolveLaunchBinary(options);

  const spec = {
    nodePath,
    scriptPath,
    port: options.port,
    dataDir,
    stdoutLog: paths.stdoutLog,
    stderrLog: paths.stderrLog,
  };
  const plist = platform === 'darwin' ? renderLaunchdPlist({ ...spec, pathEnv: env.PATH }) : '';
  const unit = platform === 'linux' ? renderSystemdUnit(spec) : '';
  const windowsLauncherCmd = platform === 'win32' ? renderWindowsLauncherCmd(spec) : '';
  const windowsStartupVbs = platform === 'win32' ? renderWindowsStartupVbs(paths.windowsLauncherPath!) : '';

  const wasBackgroundRunning = await isOsBackgroundServiceRunning(platform, paths, {
    uid,
    runCommand,
    isProcessAlive,
  });
  if (!wasBackgroundRunning && (await probeHealth(options.port))) {
    throw new Error(
      `检测到端口 ${options.port} 已有前台运行中的 SparkTrans 本地助手，请先在前台终端按 Ctrl+C 停止它，再重新执行 service install。`,
    );
  }

  await mkdir(paths.logDir, { recursive: true, mode: 0o700 });
  await mkdir(dirname(paths.configPath), { recursive: true });

  if (platform === 'darwin') {
    const domain = `gui/${uid}`;
    const configExisted = await fileExists(paths.configPath);
    bootoutLaunchAgent(uid, paths.configPath, configExisted, runCommand);
    await writeFile(paths.configPath, plist, 'utf8');
    const bootstrap = runCommand('launchctl', ['bootstrap', domain, paths.configPath]);
    if (bootstrap.status !== 0) {
      const legacyLoad = runCommand('launchctl', ['load', '-w', paths.configPath]);
      if (legacyLoad.status !== 0) {
        await rm(paths.configPath, { force: true });
        throw new Error(
          `加载 LaunchAgent 失败，已清理本次写入的配置：${(bootstrap.stderr || legacyLoad.stderr).trim() || '未知错误'}`,
        );
      }
    }
  } else if (platform === 'linux') {
    await writeFile(paths.configPath, unit, 'utf8');
    const reload = runCommand('systemctl', ['--user', 'daemon-reload']);
    if (reload.status !== 0) {
      await rm(paths.configPath, { force: true });
      throw new Error(`systemd 配置重载失败：${reload.stderr.trim() || '请确认当前环境已启用 systemd --user。'}`);
    }
    const enable = runCommand('systemctl', ['--user', 'enable', '--now', SYSTEMD_UNIT_NAME]);
    if (enable.status !== 0) {
      await rm(paths.configPath, { force: true });
      runCommand('systemctl', ['--user', 'daemon-reload']);
      throw new Error(`启用后台服务失败：${enable.stderr.trim() || '未知错误'}`);
    }
    if (wasBackgroundRunning) {
      const restart = runCommand('systemctl', ['--user', 'restart', SYSTEMD_UNIT_NAME]);
      if (restart.status !== 0) {
        await rm(paths.configPath, { force: true });
        runCommand('systemctl', ['--user', 'daemon-reload']);
        throw new Error(`重启后台服务失败：${restart.stderr.trim() || '未知错误'}`);
      }
    }
  } else {
    const launcherPath = paths.windowsLauncherPath!;
    await stopWindowsServiceProcess(paths.windowsPidPath, killProcess);
    await writeFile(launcherPath, windowsLauncherCmd, 'utf8');
    await writeFile(paths.configPath, `\uFEFF${windowsStartupVbs}`, 'utf16le');
    try {
      const pid = spawnDetached(nodePath, [scriptPath, '--port', String(options.port), '--data-dir', dataDir], {
        stdoutPath: paths.stdoutLog,
        stderrPath: paths.stderrLog,
        env: { [WINDOWS_SERVICE_ENV_KEY]: '1' },
      });
      if (typeof pid === 'number' && Number.isInteger(pid) && pid > 0 && paths.windowsPidPath) {
        await writeFile(paths.windowsPidPath, `${pid}\n`, 'utf8');
      }
    } catch (error) {
      await rm(paths.configPath, { force: true });
      await rm(launcherPath, { force: true });
      if (paths.windowsPidPath) await rm(paths.windowsPidPath, { force: true });
      throw error;
    }
  }

  return {
    platform,
    port: options.port,
    configPath: paths.configPath,
    logDir: paths.logDir,
    stdoutLog: paths.stdoutLog,
    stderrLog: paths.stderrLog,
    started: true,
    ephemeralWarning: isEphemeralNpxPath(rawScript) || isEphemeralNpxPath(scriptPath),
  };
}

export async function uninstallAutoStartService(
  options: Pick<ServiceOptions, 'dataDir'>,
  deps: ServiceDeps = {},
): Promise<ServiceUninstallResult> {
  const platform = assertSupportedPlatform(deps.platform ?? process.platform);
  const homeDir = deps.homeDir ?? homedir();
  const env = deps.env ?? process.env;
  const uid = resolveUid(deps.uid);
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const killProcess = deps.killProcess ?? createProcessKiller(platform, runCommand);
  const paths = getServicePaths(platform, homeDir, env, options.dataDir);
  const configExisted = await fileExists(paths.configPath);
  let existed = configExisted;

  if (platform === 'darwin') {
    const unloaded = bootoutLaunchAgent(uid, paths.configPath, configExisted, runCommand);
    existed = configExisted || unloaded;
  } else if (platform === 'linux') {
    runCommand('systemctl', ['--user', 'disable', '--now', SYSTEMD_UNIT_NAME]);
  } else {
    const launcherExisted = Boolean(paths.windowsLauncherPath && (await fileExists(paths.windowsLauncherPath)));
    const pidExisted = Boolean(paths.windowsPidPath && (await fileExists(paths.windowsPidPath)));
    await stopWindowsServiceProcess(paths.windowsPidPath, killProcess);
    existed = configExisted || launcherExisted || pidExisted;
  }

  await rm(paths.configPath, { force: true });
  if (paths.windowsLauncherPath) {
    await rm(paths.windowsLauncherPath, { force: true });
  }
  if (paths.windowsPidPath) {
    await rm(paths.windowsPidPath, { force: true });
  }
  if (platform === 'linux') {
    runCommand('systemctl', ['--user', 'daemon-reload']);
  }

  return {
    platform,
    configPath: paths.configPath,
    existed,
  };
}

export async function getAutoStartServiceStatus(
  options: ServiceStatusOptions,
  deps: ServiceDeps = {},
): Promise<ServiceStatusResult> {
  const platform = assertSupportedPlatform(deps.platform ?? process.platform);
  const homeDir = deps.homeDir ?? homedir();
  const env = deps.env ?? process.env;
  const uid = resolveUid(deps.uid);
  const runCommand = deps.runCommand ?? defaultRunCommand;
  const probeHealth = deps.probeHealth ?? probeBridgeHealth;
  const paths = getServicePaths(platform, homeDir, env, options.dataDir);
  const configExists = await fileExists(paths.configPath);
  const configuredPort = await readConfiguredPort(platform, paths);
  const effectivePort =
    options.portExplicit && options.port !== undefined
      ? options.port
      : (configuredPort ?? options.port ?? BRIDGE_DEFAULTS.port);

  let installed = configExists;
  if (platform === 'linux' && configExists) {
    const enabled = runCommand('systemctl', ['--user', 'is-enabled', SYSTEMD_UNIT_NAME]);
    const state = enabled.stdout.trim();
    installed = enabled.status === 0 && (state === 'enabled' || state === 'enabled-runtime');
  } else if (platform === 'win32' && configExists) {
    installed = Boolean(paths.windowsLauncherPath && (await fileExists(paths.windowsLauncherPath)));
  }

  let running = false;
  if (platform === 'darwin') {
    const printed = runCommand('launchctl', ['print', `gui/${uid}/${LAUNCHD_LABEL}`]);
    running = printed.status === 0 && /state\s*=\s*running/i.test(printed.stdout);
    if (!running) running = await probeHealth(effectivePort);
  } else if (platform === 'linux') {
    const active = runCommand('systemctl', ['--user', 'is-active', SYSTEMD_UNIT_NAME]);
    running = active.status === 0 && active.stdout.trim() === 'active';
    if (!running) running = await probeHealth(effectivePort);
  } else {
    running = await probeHealth(effectivePort);
  }

  return {
    platform,
    installed,
    running,
    port: effectivePort,
    configPath: paths.configPath,
    logDir: paths.logDir,
    stdoutLog: paths.stdoutLog,
  };
}
