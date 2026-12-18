import { chmod, mkdir, rm } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import esbuild from 'esbuild';
import ts from 'typescript';

const pkgDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distDir = resolve(pkgDir, 'dist');
await rm(distDir, { recursive: true, force: true });
await mkdir(distDir, { recursive: true });

const external = [
  'hono',
  'hono/*',
  '@hono/node-server',
  'jose',
  'zod',
  'pino',
  'pino-pretty',
  'proper-lockfile',
  '@opencode-ai/models',
  '@opencode-ai/models/*',
];

await esbuild.build({
  entryPoints: [resolve(pkgDir, 'src/cli.ts')],
  outfile: resolve(distDir, 'cli.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external,
  banner: { js: '#!/usr/bin/env node' },
});

await chmod(resolve(distDir, 'cli.js'), 0o755);

await esbuild.build({
  entryPoints: [resolve(pkgDir, 'src/index.ts')],
  outfile: resolve(distDir, 'index.js'),
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'esm',
  external,
});

const rpcEntry = resolve(pkgDir, 'src/rpc.ts');
const program = ts.createProgram([rpcEntry], {
  strict: true,
  skipLibCheck: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  declaration: true,
  emitDeclarationOnly: true,
  noEmitOnError: true,
  outDir: distDir,
});
const result = program.emit(program.getSourceFile(rpcEntry));
if (result.emitSkipped) {
  throw new Error(ts.formatDiagnostics(result.diagnostics, ts.createCompilerHost(program.getCompilerOptions())));
}
