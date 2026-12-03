import { createInterface } from 'node:readline/promises';
import { serve } from '@hono/node-server';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { BRIDGE_VERSION, createBridgeApp } from './app';
import { createLogger } from './logger';
import type { PairingPromptHandler } from './pairing/session';
import { CredentialStore, defaultDataDir } from './store/credentials';

interface CliOptions {
  port: number;
  dataDir: string;
  pairingKey: boolean;
  help: boolean;
  version: boolean;
}

function parsePort(raw: string | undefined): number {
  if (!raw) return BRIDGE_DEFAULTS.port;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
    throw new Error(`无效端口号：${raw}（需为 1–65535 的整数）`);
  }
  return parsed;
}

function parseCliArgs(argv: string[]): CliOptions {
  let port = parsePort(process.env.SPARKTRANS_BRIDGE_PORT);
  let dataDir = defaultDataDir();
  let pairingKey = false;
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--pairing-key') {
      pairingKey = true;
    } else if (arg === '--version' || arg === '-v') {
      version = true;
    } else if (arg === '--port' || arg === '-p') {
      port = parsePort(argv[++i]);
    } else if (arg.startsWith('--port=')) {
      port = parsePort(arg.slice('--port='.length));
    } else if (arg === '--data-dir') {
      const value = argv[++i];
      if (!value) throw new Error('--data-dir 缺少路径参数');
      dataDir = value;
    } else if (arg.startsWith('--data-dir=')) {
      const value = arg.slice('--data-dir='.length);
      if (!value) throw new Error('--data-dir 缺少路径参数');
      dataDir = value;
    } else {
      throw new Error(`未知参数：${arg}（使用 --help 查看帮助）`);
    }
  }

  return { port, dataDir, help, version, pairingKey };
}

function printHelp(): void {
  process.stdout.write(`sparktrans-bridge v${BRIDGE_VERSION}

SparkTrans 可选本地伴侣服务（仅监听 127.0.0.1），支持 ChatGPT 订阅一键登录与实时模型目录。

用法:
  npx sparktrans-bridge [options]

选项:
  -p, --port <number>    本地监听端口（默认: ${BRIDGE_DEFAULTS.port}，环境变量: SPARKTRANS_BRIDGE_PORT）
      --data-dir <path>  本地凭证存储目录（默认: ~/.config/sparktrans-bridge，环境变量: SPARKTRANS_BRIDGE_DATA_DIR）
      --pairing-key    显示当前助手的配对密钥
  -h, --help             显示帮助信息
  -v, --version          显示版本号
`);
}

async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }
  if (options.version) {
    process.stdout.write(`${BRIDGE_VERSION}\n`);
    return;
  }

  const store = new CredentialStore(options.dataDir);
  if (options.pairingKey) {
    process.stdout.write(`${await store.readPairingKey()}\n`);
    return;
  }
  const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
  const onPairingPrompt: PairingPromptHandler | undefined = interactive
    ? async ({ code, origin, signal }) => {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const answer = await rl.question(
            `\n[SparkTrans 配对请求] 来源: ${origin || '本机客户端'}\n请核对扩展界面上的配对码: ${code}\n允许连接请按回车，拒绝请输入 n [Y/n]: `,
            { signal },
          );
          const normalized = answer.trim().toLowerCase();
          const approved = normalized === '' || normalized === 'y' || normalized === 'yes';
          process.stdout.write(approved ? '✓ 已同意配对。\n\n' : '✗ 已拒绝配对。\n\n');
          return approved;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') {
            process.stdout.write('\n配对请求已超时或取消。\n\n');
          }
          return false;
        } finally {
          rl.close();
        }
      }
    : undefined;

  const logger = createLogger();
  const { app, pairing } = createBridgeApp({
    port: options.port,
    store,
    logger,
    onPairingPrompt,
  });

  await store.getPairingKey();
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
        interactivePairing: interactive,
      });
      if (interactive) {
        process.stdout.write(
          '提示：在 SparkTrans 扩展的「供应商」页点击「一键配对本地助手」，然后在此按回车确认即可。\n',
        );
      }
    },
  );

  const shutdown = (signal: string) => {
    logger.info('正在关闭 SparkTrans 本地助手', { signal });
    pairing.cancelActive();
    server.close(() => {
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

try {
  await main();
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
}
