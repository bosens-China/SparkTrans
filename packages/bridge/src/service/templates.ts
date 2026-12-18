import { join, resolve } from 'node:path';

export const LAUNCHD_LABEL = 'com.sparktrans.bridge';
export const SYSTEMD_UNIT_NAME = 'sparktrans-bridge.service';
export const WINDOWS_STARTUP_FILE = 'sparktrans-bridge.vbs';
export const WINDOWS_LAUNCHER_FILE = 'bridge-launcher.cmd';
export const WINDOWS_PID_FILE = 'bridge-service.pid';
export const WINDOWS_SERVICE_ENV_KEY = 'SPARKTRANS_BRIDGE_SERVICE';

export type SupportedServicePlatform = 'darwin' | 'linux' | 'win32';

export interface ServicePaths {
  configPath: string;
  logDir: string;
  stdoutLog: string;
  stderrLog: string;
  windowsLauncherPath?: string;
  windowsPidPath?: string;
}

export function assertSupportedPlatform(platform: NodeJS.Platform): SupportedServicePlatform {
  if (platform === 'darwin' || platform === 'linux' || platform === 'win32') return platform;
  throw new Error(`当前系统（${platform}）暂不支持自动安装后台服务，请手动配置开机启动。`);
}

export function isEphemeralNpxPath(scriptPath: string): boolean {
  return (
    /[\\/]_npx[\\/]/i.test(scriptPath) ||
    /[\\/]pnpm(?:-cache)?[\\/]dlx[\\/]/i.test(scriptPath) ||
    /[\\/]npm-cache[\\/]/i.test(scriptPath) ||
    /[\\/]AppData[\\/]Local[\\/]Temp[\\/]/i.test(scriptPath) ||
    /^(?:\/private)?\/tmp\//.test(scriptPath)
  );
}

export function getServicePaths(
  platform: SupportedServicePlatform,
  homeDir: string,
  env: NodeJS.ProcessEnv,
  dataDir: string,
): ServicePaths {
  const resolvedDataDir = resolve(dataDir);
  const logDir = join(resolvedDataDir, 'logs');
  const stdoutLog = join(logDir, 'bridge.out.log');
  const stderrLog = join(logDir, 'bridge.err.log');

  if (platform === 'darwin') {
    return {
      configPath: join(homeDir, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`),
      logDir,
      stdoutLog,
      stderrLog,
    };
  }
  if (platform === 'linux') {
    const configHome = env.XDG_CONFIG_HOME?.trim() || join(homeDir, '.config');
    return {
      configPath: join(configHome, 'systemd', 'user', SYSTEMD_UNIT_NAME),
      logDir,
      stdoutLog,
      stderrLog,
    };
  }
  const appData = env.APPDATA?.trim() || join(homeDir, 'AppData', 'Roaming');
  return {
    configPath: join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', WINDOWS_STARTUP_FILE),
    windowsLauncherPath: join(resolvedDataDir, WINDOWS_LAUNCHER_FILE),
    windowsPidPath: join(resolvedDataDir, WINDOWS_PID_FILE),
    logDir,
    stdoutLog,
    stderrLog,
  };
}

function assertSafeTemplateValue(value: string, label: string): string {
  if (/[\r\n\0]/.test(value)) {
    throw new Error(`服务配置参数 ${label} 包含非法换行或空字符，已拒绝写入。`);
  }
  return value;
}

function escapeXml(value: string, label: string): string {
  return assertSafeTemplateValue(value, label)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function escapeSystemdPath(value: string, label: string): string {
  return assertSafeTemplateValue(value, label).replaceAll('%', '%%');
}

function quoteSystemdArg(value: string, label: string): string {
  const escaped = assertSafeTemplateValue(value, label)
    .replaceAll('\\', '\\\\')
    .replaceAll('"', '\\"')
    .replaceAll('%', '%%')
    .replaceAll('$', () => '$$');
  return `"${escaped}"`;
}

function escapeCmdArg(value: string, label: string): string {
  const escaped = assertSafeTemplateValue(value, label).replaceAll('%', '%%').replaceAll('"', '""');
  return `"${escaped}"`;
}

export function renderLaunchdPlist(spec: {
  nodePath: string;
  scriptPath: string;
  port: number;
  dataDir: string;
  stdoutLog: string;
  stderrLog: string;
  pathEnv?: string;
}): string {
  const args: Array<[string, string]> = [
    [spec.nodePath, 'nodePath'],
    [spec.scriptPath, 'scriptPath'],
    ['--port', 'portFlag'],
    [String(spec.port), 'port'],
    ['--data-dir', 'dataDirFlag'],
    [spec.dataDir, 'dataDir'],
  ];
  const argsXml = args.map(([item, label]) => `    <string>${escapeXml(item, label)}</string>`).join('\n');
  const envXml = spec.pathEnv
    ? `  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(spec.pathEnv, 'pathEnv')}</string>
  </dict>\n`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCHD_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${argsXml}
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(spec.dataDir, 'dataDir')}</string>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <dict>
    <key>SuccessfulExit</key>
    <false/>
  </dict>
  <key>StandardOutPath</key>
  <string>${escapeXml(spec.stdoutLog, 'stdoutLog')}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(spec.stderrLog, 'stderrLog')}</string>
${envXml}</dict>
</plist>
`;
}

export function renderSystemdUnit(spec: {
  nodePath: string;
  scriptPath: string;
  port: number;
  dataDir: string;
  stdoutLog: string;
  stderrLog: string;
}): string {
  const execStart = [
    quoteSystemdArg(spec.nodePath, 'nodePath'),
    quoteSystemdArg(spec.scriptPath, 'scriptPath'),
    quoteSystemdArg('--port', 'portFlag'),
    quoteSystemdArg(String(spec.port), 'port'),
    quoteSystemdArg('--data-dir', 'dataDirFlag'),
    quoteSystemdArg(spec.dataDir, 'dataDir'),
  ].join(' ');
  return `[Unit]
Description=SparkTrans Local ChatGPT Bridge
After=network-online.target

[Service]
Type=simple
ExecStart=${execStart}
WorkingDirectory=${escapeSystemdPath(spec.dataDir, 'dataDir')}
Restart=on-failure
RestartSec=3
StandardOutput=append:${escapeSystemdPath(spec.stdoutLog, 'stdoutLog')}
StandardError=append:${escapeSystemdPath(spec.stderrLog, 'stderrLog')}

[Install]
WantedBy=default.target
`;
}

export function renderWindowsLauncherCmd(spec: {
  nodePath: string;
  scriptPath: string;
  port: number;
  dataDir: string;
  stdoutLog: string;
  stderrLog?: string;
}): string {
  const cmd = [
    escapeCmdArg(spec.nodePath, 'nodePath'),
    escapeCmdArg(spec.scriptPath, 'scriptPath'),
    '--port',
    String(spec.port),
    '--data-dir',
    escapeCmdArg(spec.dataDir, 'dataDir'),
  ].join(' ');
  const redirect = spec.stderrLog
    ? `>> ${escapeCmdArg(spec.stdoutLog, 'stdoutLog')} 2>> ${escapeCmdArg(spec.stderrLog, 'stderrLog')}`
    : `>> ${escapeCmdArg(spec.stdoutLog, 'stdoutLog')} 2>&1`;
  return `@echo off\r\nchcp 65001 >nul\r\nset ${WINDOWS_SERVICE_ENV_KEY}=1\r\n${cmd} ${redirect}\r\n`;
}

export function renderWindowsStartupVbs(launcherPath: string): string {
  const escaped = assertSafeTemplateValue(launcherPath, 'launcherPath').replaceAll('"', '""');
  return `Set shell = CreateObject("WScript.Shell")\r\nshell.Run Chr(34) & "${escaped}" & Chr(34), 0, False\r\n`;
}

function validateParsedPort(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 65535 ? parsed : undefined;
}

export function parseConfiguredPortFromContent(
  platform: SupportedServicePlatform,
  content: string,
): number | undefined {
  if (platform === 'darwin') {
    const match =
      content.match(/<string>--port<\/string>\s*<string>(\d+)<\/string>/) ??
      content.match(/<string>--port=(\d+)<\/string>/);
    return validateParsedPort(match?.[1]);
  }
  if (platform === 'linux') {
    const execLine = content.split(/\r?\n/).find((line) => line.trimStart().startsWith('ExecStart='));
    if (!execLine) return undefined;
    const match = execLine.match(/(?:^|\s)"?(?:--port|-p)"?(?:\s+|=)"?(\d+)"?(?=\s|$)/);
    return validateParsedPort(match?.[1]);
  }
  const match = content.match(/(?:^|\s)(?:--port|-p)(?:\s+|=)"?(\d+)"?(?=\s|$)/m);
  return validateParsedPort(match?.[1]);
}

export function extractLatestPairingCode(logContent: string): string | null {
  let latest: string | null = null;
  for (const match of logContent.matchAll(/配对码：(\d{8})/g)) {
    if (match[1]) latest = match[1];
  }
  return latest;
}
