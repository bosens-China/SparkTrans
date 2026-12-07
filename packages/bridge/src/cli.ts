import { lockDataDirectory } from './store/directory-lock';
import { serve } from '@hono/node-server';
import { BRIDGE_DEFAULTS } from '@sparktrans/shared';
import { BRIDGE_VERSION, createBridgeApp } from './app';
import { createLogger } from './logger';
import { CredentialStore, defaultDataDir } from './store/credentials';

interface CliOptions {
  port: number;
  dataDir: string;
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
  let help = false;
  let version = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--help' || arg === '-h') {
      help = true;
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

  return { port, dataDir, help, version };
}

function printHelp(): void {
  process.stdout.write(`sparktrans-bridge v${BRIDGE_VERSION}

SparkTrans 可选本地伴侣服务（仅监听 127.0.0.1），支持 ChatGPT 订阅一键登录与实时模型目录。

用法:
  npx sparktrans-bridge [options]

选项:
  -p, --port <number>    本地监听端口（默认: ${BRIDGE_DEFAULTS.port}，环境变量: SPARKTRANS_BRIDGE_PORT）
      --data-dir <path>  本地凭证存储目录（默认: ~/.config/sparktrans-bridge，环境变量: SPARKTRANS_BRIDGE_DATA_DIR）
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

  await lockDataDirectory(options.dataDir);
  const store = new CredentialStore(options.dataDir);
  const logger = createLogger();
  const { app, pairing } = createBridgeApp({
    port: options.port,
    store,
    logger,
    onPairingCodeChanged: (code) => {
      process.stdout.write(`\n✓ 扩展配对成功！如需配对其他浏览器，请使用新配对码：${code}\n\n`);
    },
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
      });
      process.stdout.write(
        `\n配对码：${pairing.currentCode}\n复制上方 8 位数字，粘贴到 SparkTrans 扩展「供应商」页即可连接。\n\n`,
      );
    },
  );

  const shutdown = (signal: string) => {
    logger.info('正在关闭 SparkTrans 本地助手', { signal });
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
