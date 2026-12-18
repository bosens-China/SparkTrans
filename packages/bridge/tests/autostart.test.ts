import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { formatStartupBanner, parseCliArgs } from '../src/cli';
import {
  cleanupWindowsServicePidSync,
  extractLatestPairingCode,
  getAutoStartServiceStatus,
  hasExistingPairing,
  installAutoStartService,
  isEphemeralNpxPath,
  isWindowsNodeProcess,
  LAUNCHD_LABEL,
  parseConfiguredPortFromContent,
  probeBridgeHealth,
  renderLaunchdPlist,
  renderSystemdUnit,
  renderWindowsLauncherCmd,
  renderWindowsStartupVbs,
  syncWindowsServicePid,
  SYSTEMD_UNIT_NAME,
  uninstallAutoStartService,
  waitForPairingCodeFromLog,
  WINDOWS_LAUNCHER_FILE,
  WINDOWS_PID_FILE,
  WINDOWS_SERVICE_ENV_KEY,
} from '../src/service/autostart';

const tempDirs: string[] = [];

async function makeTempDir(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'sparktrans-service-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe('CLI args & startup banner', () => {
  it('parses default serve and service subcommands', () => {
    expect(parseCliArgs([], {})).toMatchObject({ command: 'serve', port: 17455, portExplicit: false, help: false });
    expect(parseCliArgs([], { SPARKTRANS_BRIDGE_PORT: '19000' })).toMatchObject({
      command: 'serve',
      port: 19000,
      portExplicit: false,
    });
    expect(parseCliArgs(['service', 'install', '--port', '18000'], {})).toMatchObject({
      command: 'service',
      serviceAction: 'install',
      port: 18000,
      portExplicit: true,
    });
    expect(parseCliArgs(['service', 'status'], {})).toMatchObject({
      command: 'service',
      serviceAction: 'status',
      portExplicit: false,
    });
    expect(parseCliArgs(['service', 'uninstall', '--data-dir=/tmp/bridge'], {})).toMatchObject({
      command: 'service',
      serviceAction: 'uninstall',
      dataDir: '/tmp/bridge',
    });
    expect(parseCliArgs(['service'], {})).toMatchObject({ command: 'service', help: true });
    expect(() => parseCliArgs(['service', 'restart'], {})).toThrow('未知 service 子命令');
  });

  it('rejects missing or empty --port / -p arguments', () => {
    expect(() => parseCliArgs(['--port'], { SPARKTRANS_BRIDGE_PORT: '19000' })).toThrow('--port 缺少端口参数');
    expect(() => parseCliArgs(['-p'], {})).toThrow('--port 缺少端口参数');
    expect(() => parseCliArgs(['--port', '--help'], {})).toThrow('--port 缺少端口参数');
    expect(() => parseCliArgs(['-p', '-v'], {})).toThrow('--port 缺少端口参数');
    expect(() => parseCliArgs(['--port='], {})).toThrow('--port 缺少端口参数');
    expect(() => parseCliArgs(['--port=abc'], {})).toThrow('无效端口号');
  });

  it('formats distinct startup banners instructing Ctrl+C before service install', () => {
    const first = formatStartupBanner({ code: '12345678', hasExistingPairing: false, accountCount: 0 });
    expect(first).toContain('配对码：12345678');
    expect(first).toContain('下次启动自动复用');
    expect(first).toContain('请先 Ctrl+C 停止当前窗口，再执行 npx sparktrans-bridge service install');

    const returning = formatStartupBanner({ code: '87654321', hasExistingPairing: true, accountCount: 2 });
    expect(returning).toContain('已加载上次保存的本地凭证');
    expect(returning).toContain('已保存 2 个 ChatGPT 账号');
    expect(returning).toContain('无需重新填写配对码');
    expect(returning).toContain('87654321');
    expect(returning).toContain('请先 Ctrl+C 停止当前窗口，再执行 npx sparktrans-bridge service install');
  });
});

describe('auto-start service generators, probe & log helpers', () => {
  it('detects ephemeral npx / dlx / tmp paths including macOS /private/tmp and pnpm-cache', () => {
    expect(isEphemeralNpxPath('/Users/test/.npm/_npx/12345/node_modules/sparktrans-bridge/dist/cli.js')).toBe(true);
    expect(isEphemeralNpxPath('/Users/test/Library/Caches/pnpm/dlx/abc/cli.js')).toBe(true);
    expect(isEphemeralNpxPath('C:\\Users\\alice\\AppData\\Local\\pnpm-cache\\dlx\\abc\\cli.js')).toBe(true);
    expect(isEphemeralNpxPath('/tmp/sparktrans/cli.js')).toBe(true);
    expect(isEphemeralNpxPath('/private/tmp/sparktrans/cli.js')).toBe(true);
    expect(isEphemeralNpxPath('/opt/homebrew/lib/node_modules/sparktrans-bridge/dist/cli.js')).toBe(false);
  });

  it('renders valid launchd plist, systemd unit, and Windows scripts with Chinese/space/%/$ paths', () => {
    const plist = renderLaunchdPlist({
      nodePath: '/usr/local/bin/node',
      scriptPath: '/opt/sparktrans/dist/cli.js',
      port: 17455,
      dataDir: '/Users/alice/A&B',
      stdoutLog: '/Users/alice/A&B/logs/bridge.out.log',
      stderrLog: '/Users/alice/A&B/logs/bridge.err.log',
      pathEnv: '/usr/local/bin:/usr/bin',
    });
    expect(plist).toContain(`<string>${LAUNCHD_LABEL}</string>`);
    expect(plist).toContain('<key>RunAtLoad</key>');
    expect(plist).toContain('/Users/alice/A&amp;B');
    expect(parseConfiguredPortFromContent('darwin', plist)).toBe(17455);

    const unit = renderSystemdUnit({
      nodePath: '/usr/bin/node',
      scriptPath: '/opt/中文 应用/100%/$HOME/cli.js',
      port: 18123,
      dataDir: '/home/用户 名/50%/$DATA/sparktrans-bridge',
      stdoutLog: '/home/用户 名/50%/$DATA/sparktrans-bridge/logs/bridge.out.log',
      stderrLog: '/home/用户 名/50%/$DATA/sparktrans-bridge/logs/bridge.err.log',
    });
    expect(unit).toContain(
      'ExecStart="/usr/bin/node" "/opt/中文 应用/100%%/$$HOME/cli.js" "--port" "18123" "--data-dir" "/home/用户 名/50%%/$$DATA/sparktrans-bridge"',
    );
    expect(unit).toContain('WorkingDirectory=/home/用户 名/50%%/$DATA/sparktrans-bridge');
    expect(unit).not.toContain('WorkingDirectory="');
    expect(unit).toContain('StandardOutput=append:/home/用户 名/50%%/$DATA/sparktrans-bridge/logs/bridge.out.log');
    expect(unit).toContain('StandardError=append:/home/用户 名/50%%/$DATA/sparktrans-bridge/logs/bridge.err.log');
    expect(unit).toContain('WantedBy=default.target');
    expect(parseConfiguredPortFromContent('linux', unit)).toBe(18123);

    const cmd = renderWindowsLauncherCmd({
      nodePath: 'C:\\Program Files\\nodejs\\node.exe',
      scriptPath: 'C:\\Users\\张三\\100% app\\cli.js',
      port: 18456,
      dataDir: 'C:\\Users\\张三\\50%data\\sparktrans-bridge',
      stdoutLog: 'C:\\Users\\张三\\50%data\\sparktrans-bridge\\logs\\bridge.out.log',
      stderrLog: 'C:\\Users\\张三\\50%data\\sparktrans-bridge\\logs\\bridge.err.log',
    });
    expect(cmd).toContain(`@echo off\r\nchcp 65001 >nul\r\nset ${WINDOWS_SERVICE_ENV_KEY}=1\r\n`);
    expect(cmd).toContain('"C:\\Program Files\\nodejs\\node.exe"');
    expect(cmd).toContain('"C:\\Users\\张三\\100%% app\\cli.js"');
    expect(cmd).toContain('--port 18456');
    expect(cmd).toContain('--data-dir "C:\\Users\\张三\\50%%data\\sparktrans-bridge"');
    expect(cmd).toContain('2>> "C:\\Users\\张三\\50%%data\\sparktrans-bridge\\logs\\bridge.err.log"');
    expect(parseConfiguredPortFromContent('win32', cmd)).toBe(18456);

    const vbs = renderWindowsStartupVbs('C:\\Users\\张三\\sparktrans-bridge\\bridge-launcher.cmd');
    expect(vbs).toContain('WScript.Shell');
    expect(vbs).toContain('C:\\Users\\张三\\sparktrans-bridge\\bridge-launcher.cmd');
    expect(vbs).toContain(', 0, False');
  });

  it('rejects newline and NUL injection in all service templates', () => {
    const base = {
      nodePath: '/usr/bin/node',
      scriptPath: '/opt/cli.js',
      port: 17455,
      dataDir: '/tmp/bad\nExecStart=/bin/evil',
      stdoutLog: '/tmp/out.log',
      stderrLog: '/tmp/err.log',
    };
    expect(() => renderSystemdUnit(base)).toThrow('非法换行或空字符');
    expect(() => renderLaunchdPlist({ ...base, dataDir: '/tmp/bad\0dir' })).toThrow('非法换行或空字符');
    expect(() => renderWindowsLauncherCmd({ ...base, dataDir: 'C:\\bad\r\necho hacked' })).toThrow('非法换行或空字符');
    expect(() => renderWindowsStartupVbs('C:\\bad\nscript.cmd')).toThrow('非法换行或空字符');
  });

  it('verifies /api/health belongs to sparktrans-bridge before reporting healthy', async () => {
    const validFetch = vi.fn(
      async () =>
        new Response(JSON.stringify({ code: 'OK', data: { status: 'ok', hostId: 'urn:host:123' } }), { status: 200 }),
    );
    expect(await probeBridgeHealth(17455, validFetch as unknown as typeof fetch)).toBe(true);

    const foreignFetch = vi.fn(async () => new Response(JSON.stringify({ status: 'ok' }), { status: 200 }));
    expect(await probeBridgeHealth(17455, foreignFetch as unknown as typeof fetch)).toBe(false);

    const plainTextFetch = vi.fn(async () => new Response('OK', { status: 200 }));
    expect(await probeBridgeHealth(17455, plainTextFetch as unknown as typeof fetch)).toBe(false);
  });

  it('extracts latest pairing code from log file and checks pairing state read-only', async () => {
    expect(extractLatestPairingCode('配对码：11112222\n其他日志\n如需配对其他浏览器，请使用新配对码：87654321\n')).toBe(
      '87654321',
    );

    const root = await makeTempDir();
    expect(await hasExistingPairing(root)).toBe(false);

    const logFile = join(root, 'bridge.out.log');
    await writeFile(logFile, '配对码：11111111\n', 'utf8');
    const oldSize = (await stat(logFile)).size;

    setTimeout(() => {
      void writeFile(logFile, '配对码：11111111\n配对码：22223333\n', 'utf8');
    }, 60);

    const code = await waitForPairingCodeFromLog(logFile, {
      minOffset: oldSize,
      timeoutMs: 1000,
      pollIntervalMs: 25,
    });
    expect(code).toBe('22223333');

    await writeFile(join(root, 'state.json'), JSON.stringify({ version: 1, pairedAt: '2026-01-01T00:00:00Z' }));
    expect(await hasExistingPairing(root)).toBe(true);
  });
});

describe('auto-start service lifecycle', () => {
  it('installs, reads configured port on status, and uninstalls macOS LaunchAgent with target bootout', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const calls: Array<{ command: string; args: string[] }> = [];
    const runCommand = vi.fn((command: string, args: string[]) => {
      calls.push({ command, args });
      if (args[0] === 'print') return { status: 0, stdout: 'state = running\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    });

    const installed = await installAutoStartService(
      {
        port: 18000,
        dataDir,
        nodePath: '/usr/local/bin/node',
        scriptPath: '/Users/test/.npm/_npx/abc/node_modules/sparktrans-bridge/dist/cli.js',
      },
      {
        platform: 'darwin',
        homeDir: root,
        env: { PATH: '/usr/bin' },
        uid: 501,
        runCommand,
        probeHealth: async () => false,
      },
    );
    expect(installed.started).toBe(true);
    expect(installed.port).toBe(18000);
    expect(installed.ephemeralWarning).toBe(true);
    expect(await readFile(installed.configPath, 'utf8')).toContain(LAUNCHD_LABEL);
    expect(
      calls.some((c) => c.command === 'launchctl' && c.args.join(' ') === `bootout gui/501/${LAUNCHD_LABEL}`),
    ).toBe(true);
    expect(calls.some((c) => c.command === 'launchctl' && c.args[0] === 'bootstrap')).toBe(true);

    const probedPorts: number[] = [];
    const status = await getAutoStartServiceStatus(
      { port: 17455, portExplicit: false, dataDir },
      {
        platform: 'darwin',
        homeDir: root,
        env: {},
        uid: 501,
        runCommand: (_cmd, args) =>
          args[0] === 'print' ? { status: 1, stdout: '', stderr: '' } : { status: 0, stdout: '', stderr: '' },
        probeHealth: async (port) => {
          probedPorts.push(port);
          return true;
        },
      },
    );
    expect(status).toMatchObject({ installed: true, running: true, port: 18000 });
    expect(probedPorts).toEqual([18000]);

    // Remove plist manually before uninstall to verify target-based bootout still cleans up in-memory job.
    await rm(installed.configPath, { force: true });
    const uninstalled = await uninstallAutoStartService(
      { dataDir },
      { platform: 'darwin', homeDir: root, env: {}, uid: 501, runCommand },
    );
    expect(uninstalled.existed).toBe(true);
    expect(calls.filter((c) => c.args.join(' ') === `bootout gui/501/${LAUNCHD_LABEL}`).length).toBeGreaterThanOrEqual(
      2,
    );
  });

  it('rolls back macOS plist when launchctl bootstrap and legacy load both fail', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const runCommand = vi.fn((_cmd: string, args: string[]) => {
      if (args[0] === 'bootstrap' || args[0] === 'load') {
        return { status: 5, stdout: '', stderr: 'Input/output error' };
      }
      return { status: 0, stdout: '', stderr: '' };
    });

    await expect(
      installAutoStartService(
        { port: 17455, dataDir, nodePath: '/usr/local/bin/node', scriptPath: '/opt/bridge/cli.js' },
        { platform: 'darwin', homeDir: root, env: {}, uid: 501, runCommand, probeHealth: async () => false },
      ),
    ).rejects.toThrow('加载 LaunchAgent 失败');

    const plistPath = join(root, 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
    await expect(stat(plistPath)).rejects.toThrow();
  });

  it('installs, checks is-enabled & configured port, rolls back on failure, and uninstalls Linux systemd unit', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const env = { XDG_CONFIG_HOME: join(root, '.config') };
    let enabledState: 'enabled' | 'disabled' = 'enabled';
    const runCommand = vi.fn((_command: string, args: string[]) => {
      if (args.includes('is-active')) return { status: 0, stdout: 'active\n', stderr: '' };
      if (args.includes('is-enabled')) {
        return enabledState === 'enabled'
          ? { status: 0, stdout: 'enabled\n', stderr: '' }
          : { status: 1, stdout: 'disabled\n', stderr: '' };
      }
      return { status: 0, stdout: '', stderr: '' };
    });

    const installed = await installAutoStartService(
      {
        port: 18222,
        dataDir,
        nodePath: '/usr/bin/node',
        scriptPath: '/usr/lib/node_modules/sparktrans-bridge/dist/cli.js',
      },
      { platform: 'linux', homeDir: root, env, runCommand, probeHealth: async () => false },
    );
    expect(installed.ephemeralWarning).toBe(false);
    expect(installed.configPath).toContain(SYSTEMD_UNIT_NAME);

    const statusEnabled = await getAutoStartServiceStatus(
      { port: 17455, portExplicit: false, dataDir },
      { platform: 'linux', homeDir: root, env, runCommand, probeHealth: async () => false },
    );
    expect(statusEnabled).toMatchObject({ installed: true, running: true, port: 18222 });

    enabledState = 'disabled';
    const statusDisabled = await getAutoStartServiceStatus(
      { port: 17455, portExplicit: false, dataDir },
      { platform: 'linux', homeDir: root, env, runCommand, probeHealth: async () => false },
    );
    expect(statusDisabled).toMatchObject({ installed: false, running: true, port: 18222 });

    const uninstalled = await uninstallAutoStartService(
      { dataDir },
      { platform: 'linux', homeDir: root, env, runCommand },
    );
    expect(uninstalled.existed).toBe(true);

    // Rollback check when systemctl enable --now fails
    const failingRun = vi.fn((_command: string, args: string[]) => {
      if (args.includes('is-active')) return { status: 3, stdout: 'inactive\n', stderr: '' };
      if (args.includes('enable')) return { status: 1, stdout: '', stderr: 'Failed to enable unit' };
      return { status: 0, stdout: '', stderr: '' };
    });
    await expect(
      installAutoStartService(
        { port: 17455, dataDir, nodePath: '/usr/bin/node', scriptPath: '/opt/cli.js' },
        { platform: 'linux', homeDir: root, env, runCommand: failingRun, probeHealth: async () => false },
      ),
    ).rejects.toThrow('启用后台服务失败');
    await expect(stat(installed.configPath)).rejects.toThrow();
  });

  it('restarts already-active Linux systemd service when reinstalling on a new port', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const env = { XDG_CONFIG_HOME: join(root, '.config') };
    const calls: string[] = [];
    const runCommand = vi.fn((_command: string, args: string[]) => {
      calls.push(args.join(' '));
      if (args.includes('is-active')) return { status: 0, stdout: 'active\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    });

    await installAutoStartService(
      { port: 18999, dataDir, nodePath: '/usr/bin/node', scriptPath: '/opt/cli.js' },
      { platform: 'linux', homeDir: root, env, runCommand, probeHealth: async () => false },
    );

    expect(calls).toContain(`--user enable --now ${SYSTEMD_UNIT_NAME}`);
    expect(calls).toContain(`--user restart ${SYSTEMD_UNIT_NAME}`);
  });

  it('writes Windows UTF-16LE BOM vbs, redirects detached logs, persists PID, and terminates on uninstall', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, '用户 目录', 'data');
    const appData = join(root, 'AppData', 'Roaming');
    const spawnDetached = vi.fn(() => 43210);
    const killProcess = vi.fn(() => true);

    const installed = await installAutoStartService(
      {
        port: 18333,
        dataDir,
        nodePath: 'C:\\Program Files\\nodejs\\node.exe',
        scriptPath: 'C:\\Users\\张三\\sparktrans\\dist\\cli.js',
      },
      {
        platform: 'win32',
        homeDir: root,
        env: { APPDATA: appData },
        spawnDetached,
        killProcess,
        probeHealth: async () => false,
      },
    );
    expect(installed.started).toBe(true);
    expect(spawnDetached).toHaveBeenCalledOnce();
    expect(spawnDetached).toHaveBeenCalledWith(
      'C:\\Program Files\\nodejs\\node.exe',
      expect.arrayContaining(['--port', '18333', '--data-dir', dataDir]),
      {
        stdoutPath: installed.stdoutLog,
        stderrPath: installed.stderrLog,
        env: { [WINDOWS_SERVICE_ENV_KEY]: '1' },
      },
    );

    // Verify UTF-16LE BOM on .vbs
    const rawVbsBytes = await readFile(installed.configPath);
    expect(rawVbsBytes[0]).toBe(0xff);
    expect(rawVbsBytes[1]).toBe(0xfe);
    const decodedVbs = rawVbsBytes.subarray(2).toString('utf16le');
    expect(decodedVbs).toContain(WINDOWS_LAUNCHER_FILE);
    expect(decodedVbs).toContain('用户 目录');

    // Verify PID persisted
    const pidPath = join(dataDir, WINDOWS_PID_FILE);
    expect((await readFile(pidPath, 'utf8')).trim()).toBe('43210');

    // Verify status reads configured custom port 18333 from bridge-launcher.cmd
    const probedPorts: number[] = [];
    const status = await getAutoStartServiceStatus(
      { port: 17455, portExplicit: false, dataDir },
      {
        platform: 'win32',
        homeDir: root,
        env: { APPDATA: appData },
        probeHealth: async (port) => {
          probedPorts.push(port);
          return true;
        },
      },
    );
    expect(status).toMatchObject({ installed: true, running: true, port: 18333 });
    expect(probedPorts).toEqual([18333]);

    const uninstalled = await uninstallAutoStartService(
      { dataDir },
      { platform: 'win32', homeDir: root, env: { APPDATA: appData }, killProcess },
    );
    expect(uninstalled.existed).toBe(true);
    expect(killProcess).toHaveBeenCalledWith(43210);
    await expect(stat(installed.configPath)).rejects.toThrow();
    await expect(stat(join(dataDir, WINDOWS_LAUNCHER_FILE))).rejects.toThrow();
    await expect(stat(pidPath)).rejects.toThrow();
  });

  it('syncs Windows service PID on startup and verifies node.exe via tasklist before killing', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const appData = join(root, 'AppData', 'Roaming');
    await mkdir(dataDir, { recursive: true });

    // Non-win32 or missing service env does not write PID file
    expect(
      await syncWindowsServicePid(dataDir, { platform: 'darwin', env: { [WINDOWS_SERVICE_ENV_KEY]: '1' }, pid: 99 }),
    ).toBeNull();
    expect(await syncWindowsServicePid(dataDir, { platform: 'win32', env: {}, pid: 99 })).toBeNull();

    // Windows service env refreshes PID file and cleans up only when PID still matches
    const pidPath = await syncWindowsServicePid(dataDir, {
      platform: 'win32',
      env: { [WINDOWS_SERVICE_ENV_KEY]: '1' },
      pid: 77777,
    });
    expect(pidPath).toBe(join(dataDir, WINDOWS_PID_FILE));
    expect((await readFile(pidPath!, 'utf8')).trim()).toBe('77777');

    // If a newer PID overwrote the file, old process cleanup must not delete it
    await writeFile(pidPath!, '88888\n', 'utf8');
    cleanupWindowsServicePidSync(pidPath, 77777);
    expect((await readFile(pidPath!, 'utf8')).trim()).toBe('88888');
    cleanupWindowsServicePidSync(pidPath, 88888);
    await expect(stat(pidPath!)).rejects.toThrow();

    // tasklist node.exe verification
    expect(
      isWindowsNodeProcess(43210, () => ({
        status: 0,
        stdout: '"node.exe","43210","Console","1","45,120 K"\r\n',
        stderr: '',
      })),
    ).toBe(true);
    expect(
      isWindowsNodeProcess(43210, () => ({
        status: 0,
        stdout: '"chrome.exe","43210","Console","1","120,000 K"\r\n',
        stderr: '',
      })),
    ).toBe(false);
    expect(
      isWindowsNodeProcess(43210, () => ({
        status: 0,
        stdout: 'INFO: No tasks are running which match the specified criteria.\r\n',
        stderr: '',
      })),
    ).toBe(false);

    // Uninstall must NOT kill a reused non-node PID (verified via process.kill spy)
    await writeFile(join(dataDir, WINDOWS_PID_FILE), '43210\n', 'utf8');
    const processKillSpy = vi.spyOn(process, 'kill');
    try {
      const result = await uninstallAutoStartService(
        { dataDir },
        {
          platform: 'win32',
          homeDir: root,
          env: { APPDATA: appData },
          runCommand: () => ({
            status: 0,
            stdout: '"chrome.exe","43210","Console","1","120,000 K"\r\n',
            stderr: '',
          }),
        },
      );
      expect(result.existed).toBe(true);
      expect(processKillSpy).not.toHaveBeenCalled();
      await expect(stat(join(dataDir, WINDOWS_PID_FILE))).rejects.toThrow();
    } finally {
      processKillSpy.mockRestore();
    }
  });

  it('blocks service install when a foreground bridge instance is occupying the port', async () => {
    const root = await makeTempDir();
    const dataDir = join(root, 'data');
    const appData = join(root, 'AppData', 'Roaming');
    const spawnDetached = vi.fn();

    await expect(
      installAutoStartService(
        { port: 17455, dataDir, nodePath: 'C:\\node.exe', scriptPath: 'C:\\cli.js' },
        {
          platform: 'win32',
          homeDir: root,
          env: { APPDATA: appData },
          spawnDetached,
          probeHealth: async () => true,
          isProcessAlive: () => false,
        },
      ),
    ).rejects.toThrow('Ctrl+C');
    expect(spawnDetached).not.toHaveBeenCalled();

    // Linux foreground conflict check
    const linuxRun = vi.fn((_cmd: string, args: string[]) => {
      if (args.includes('is-active')) return { status: 3, stdout: 'inactive\n', stderr: '' };
      return { status: 0, stdout: '', stderr: '' };
    });
    await expect(
      installAutoStartService(
        { port: 17455, dataDir, nodePath: '/usr/bin/node', scriptPath: '/opt/cli.js' },
        {
          platform: 'linux',
          homeDir: root,
          env: { XDG_CONFIG_HOME: join(root, '.config') },
          runCommand: linuxRun,
          probeHealth: async () => true,
        },
      ),
    ).rejects.toThrow('Ctrl+C');

    // Reinstall IS allowed when the OS background service is the one running (Windows PID alive)
    await mkdir(dataDir, { recursive: true });
    await writeFile(join(dataDir, WINDOWS_PID_FILE), '55555\n', 'utf8');
    const killProcess = vi.fn(() => true);
    const reinstallSpawn = vi.fn(() => 66666);
    const reinstalled = await installAutoStartService(
      { port: 17455, dataDir, nodePath: 'C:\\node.exe', scriptPath: 'C:\\cli.js' },
      {
        platform: 'win32',
        homeDir: root,
        env: { APPDATA: appData },
        spawnDetached: reinstallSpawn,
        killProcess,
        isProcessAlive: (pid) => pid === 55555,
        probeHealth: async () => true,
      },
    );
    expect(reinstalled.started).toBe(true);
    expect(killProcess).toHaveBeenCalledWith(55555);
    expect(reinstallSpawn).toHaveBeenCalledOnce();
    expect((await readFile(join(dataDir, WINDOWS_PID_FILE), 'utf8')).trim()).toBe('66666');
  });
});
