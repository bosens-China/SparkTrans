import { realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '@hono/node-server';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { BRIDGE_VERSION, createBridgeApp } from './app';
import { createLogger } from './logger';
import {
  cleanupWindowsServicePidSync,
  getAutoStartServiceStatus,
  getFileSize,
  hasExistingPairing,
  installAutoStartService,
  syncWindowsServicePid,
  uninstallAutoStartService,
  waitForPairingCodeFromLog,
} from './service/autostart';
import { CredentialStore, defaultDataDir } from './store/credentials';
import { lockDataDirectory } from './store/directory-lock';

export type ServiceSubcommand = 'install' | 'uninstall' | 'status';

export interface CliOptions {
  command: 'serve' | 'service';
  serviceAction?: ServiceSubcommand;
  port: number;
  portExplicit: boolean;
  dataDir: string;
  help: boolean;
  version: boolean;
}

function parsePortValue(raw: string): number {
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`无效端口号：${raw}（需为 1–65535 的整数）`);
  }
  return parsed;
}

function parseEnvPort(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return BRIDGE_DEFAULTS.port;
  return parsePortValue(trimmed);
}

export function parseCliArgs(argv: string[], env: NodeJS.ProcessEnv = process.env): CliOptions {
  let command: 'serve' | 'service' = 'serve';
  let serviceAction: ServiceSubcommand | undefined;
  let port = parseEnvPort(env.SPARKTRANS_BRIDGE_PORT);
  let portExplicit = false;
  let dataDir = env.SPARKTRANS_BRIDGE_DATA_DIR?.trim() || defaultDataDir();
  let help = false;
  let version = false;

  let index = 0;
  if (argv[0] === 'service') {
    command = 'service';
    index = 1;
    const action = argv[1];
    if (action === 'install' || action === 'uninstall' || action === 'status') {
      serviceAction = action;
      index = 2;
    } else if (action && !action.startsWith('-')) {
      throw new Error(`未知 service 子命令：${action}（支持 install / uninstall / status）`);
    }
  }

  for (let i = index; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--port' || arg === '-p') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) {
        throw new Error('--port 缺少端口参数');
      }
      port = parsePortValue(value);
      portExplicit = true;
    } else if (arg.startsWith('--port=')) {
      const value = arg.slice('--port='.length);
      if (!value) {
        throw new Error('--port 缺少端口参数');
      }
      port = parsePortValue(value);
      portExplicit = true;
    } else if (arg === '--data-dir') {
      const value = argv[++i];
      if (!value || value.startsWith('-')) throw new Error('--data-dir 缺少路径参数');
      dataDir = value;
    } else if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length);
      if (!value) throw new Error('--data-dir 缺少路径参数');
      dataDir = value;
    } else {
      throw new Error(`未知参数：${arg}（使用 --help 查看帮助）`);
    }
  }

  if (command === 'service' && !serviceAction && !help && !version) {
    help = true;
  }

  return { command, serviceAction, port, portExplicit, dataDir, help, version };
}

export function formatStartupBanner(options: {
  code: string;
  hasExistingPairing: boolean;
  accountCount: number;
}): string {
  if (options.hasExistingPairing) {
    const accountHint = options.accountCount > 0 ? `（已保存 ${options.accountCount} 个 ChatGPT 账号）` : '';
    return [
      '',
      `✓ 已加载上次保存的本地凭证${accountHint}，已配对的浏览器会自动恢复连接，无需重新填写配对码。`,
      `  如需配对其他浏览器，请使用 8 位配对码：${options.code}`,
      '  提示：如需改用开机后台运行，请先 Ctrl+C 停止当前窗口，再执行 npx sparktrans-bridge service install',
      '',
    ].join('\n');
  }
  return [
    '',
    `配对码：${options.code}`,
    '复制上方 8 位数字，粘贴到 SparkTrans 扩展「供应商」页即可连接。',
    '说明：配对成功后凭证会保存在本机，下次启动自动复用，无需重复填写。',
    '提示：如需改用开机后台运行，请先 Ctrl+C 停止当前窗口，再执行 npx sparktrans-bridge service install',
    '',
  ].join('\n');
}

function printHelp(serviceOnly = false): void {
  if (serviceOnly) {
    process.stdout.write(`sparktrans-bridge service — 可选用户级开机自启与后台常驻管理

用法:
  npx sparktrans-bridge service install [options]    安装并启动开机后台服务（macOS / Linux / Windows）
  npx sparktrans-bridge service status [options]     查看开机自启与运行状态
  npx sparktrans-bridge service uninstall [options]  停止并移除开机自启配置

选项:
  -p, --port <number>    本地监听端口（默认: ${BRIDGE_DEFAULTS.port}）
      --data-dir <path>  本地凭证与日志目录（默认: ~/.config/sparktrans-bridge）
  -h, --help             显示帮助信息

建议：如需长期稳定开机常驻，推荐先全局安装 npm i -g sparktrans-bridge，再执行 sparktrans-bridge service install。
`);
    return;
  }

  process.stdout.write(`sparktrans-bridge v${BRIDGE_VERSION}

SparkTrans 可选本地伴侣服务（仅监听 127.0.0.1），支持 ChatGPT 订阅一键登录与实时模型目录。

用法:
  npx sparktrans-bridge [options]
  npx sparktrans-bridge service <install|status|uninstall> [options]

选项:
  -p, --port <number>    本地监听端口（默认: ${BRIDGE_DEFAULTS.port}，环境变量: SPARKTRANS_BRIDGE_PORT）
      --data-dir <path>  本地凭证存储目录（默认: ~/.config/sparktrans-bridge，环境变量: SPARKTRANS_BRIDGE_DATA_DIR）
  -h, --help             显示帮助信息
  -v, --version          显示版本号
`);
}

async function runServiceCommand(action: ServiceSubcommand, options: CliOptions): Promise<void> {
  if (action === 'install') {
    const previousLogSize = await getFileSize(join(resolve(options.dataDir), 'logs', 'bridge.out.log'));
    const result = await installAutoStartService({ port: options.port, dataDir: options.dataDir });
    const paired = await hasExistingPairing(options.dataDir);
    const pairingLines: string[] = [];
    if (result.started && !paired) {
      const pairingCode = await waitForPairingCodeFromLog(result.stdoutLog, {
        minOffset: previousLogSize,
        timeoutMs: 1500,
      });
      if (pairingCode) {
        pairingLines.push(
          `  配对码：${pairingCode}`,
          '  复制上方 8 位数字，粘贴到 SparkTrans 扩展「供应商」页即可完成首次配对。',
          `  日志文件：${result.stdoutLog}`,
        );
      } else {
        pairingLines.push(
          `  提示：当前尚未完成首次配对，请稍后执行 npx sparktrans-bridge service status 或查看日志获取 8 位配对码：${result.stdoutLog}`,
        );
      }
    }

    process.stdout.write(
      [
        '',
        '✓ 已启用 SparkTrans 本地助手开机后台运行。',
        `  配置文件：${result.configPath}`,
        `  日志目录：${result.logDir}`,
        result.started ? `  当前状态：已在后台启动（http://${BRIDGE_DEFAULTS.host}:${result.port}）` : '',
        ...pairingLines,
        result.ephemeralWarning
          ? '  注意：当前通过 npx 临时缓存路径安装，清理 npm 缓存后可能失效；推荐执行 npm i -g sparktrans-bridge 后重新运行 sparktrans-bridge service install。'
          : '',
        '  如需取消开机自启，执行：npx sparktrans-bridge service uninstall',
        '',
      ]
        .filter(Boolean)
        .join('\n') + '\n',
    );
    return;
  }

  if (action === 'uninstall') {
    const result = await uninstallAutoStartService({ dataDir: options.dataDir });
    process.stdout.write(
      result.existed
        ? `\n✓ 已移除 SparkTrans 本地助手开机自启配置（${result.configPath}）。本地账号凭证已保留。\n\n`
        : `\n未检测到已安装的开机自启配置（${result.configPath}）。\n\n`,
    );
    return;
  }

  const status = await getAutoStartServiceStatus({
    port: options.port,
    portExplicit: options.portExplicit,
    dataDir: options.dataDir,
  });
  const paired = await hasExistingPairing(options.dataDir);
  const pairingLines: string[] = [];
  if (status.running && !paired) {
    const pairingCode = await waitForPairingCodeFromLog(status.stdoutLog, { timeoutMs: 0 });
    if (pairingCode) {
      pairingLines.push(`配对码：${pairingCode}（尚未完成首次配对，日志文件：${status.stdoutLog}）`);
    } else {
      pairingLines.push(`配对状态：未配对（请查看日志获取 8 位配对码：${status.stdoutLog}）`);
    }
  }
  process.stdout.write(
    [
      '',
      `开机自启：${status.installed ? '已启用' : '未启用'}`,
      `运行状态：${status.running ? `运行中（http://${BRIDGE_DEFAULTS.host}:${status.port}）` : '未运行'}`,
      ...pairingLines,
      `配置文件：${status.configPath}`,
      `日志目录：${status.logDir}`,
      '',
    ].join('\n'),
  );
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp(options.command === 'service');
    return;
  }
  if (options.version) {
    process.stdout.write(`${BRIDGE_VERSION}\n`);
    return;
  }
  if (options.command === 'service' && options.serviceAction) {
    await runServiceCommand(options.serviceAction, options);
    return;
  }

  await lockDataDirectory(options.dataDir);
  const windowsPidPath = await syncWindowsServicePid(options.dataDir);
  const cleanupWindowsPid = () => cleanupWindowsServicePidSync(windowsPidPath);
  const store = new CredentialStore(options.dataDir);
  const startup = await store.getStartupSummary();
  const logger = createLogger();
  const { app, pairing } = createBridgeApp({
    port: options.port,
    store,
    logger,
    onPairingCodeChanged: (code) => {
      process.stdout.write(
        `\n✓ 扩展配对成功！凭证已保存在本机，下次启动将自动复用，无需重新填写配对码。\n  如需配对其他浏览器，请使用新配对码：${code}\n\n`,
      );
    },
  });

  const server = serve(
    {
      fetch: app.fetch,
      hostname: BRIDGE_DEFAULTS.host,
      port: options.port,
    },
    (info) => {
      logger.info(`SparkTrans 本地助手已启动: http://${BRIDGE_DEFAULTS.host}:${info.port}`, {
        dataDir: options.dataDir,
        docs: `http://${BRIDGE_DEFAULTS.host}:${info.port}/docs`,
      });
      process.stdout.write(
        formatStartupBanner({
          code: pairing.currentCode,
          hasExistingPairing: startup.hasExistingPairing,
          accountCount: startup.accountCount,
        }),
      );
    },
  );

  const shutdown = (signal: string) => {
    logger.info('正在关闭 SparkTrans 本地助手', { signal });
    cleanupWindowsPid();
    server.close(() => {
      process.exit(0);
    });
  };

  process.on('exit', cleanupWindowsPid);
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

function isDirectCliInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  try {
    await main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
