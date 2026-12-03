# sparktrans-bridge

Optional local Hono companion service for [SparkTrans](https://github.com/sparktrans) that runs on `127.0.0.1` and enables:

- **Sign in with ChatGPT** (OpenAI open-source plan usage OAuth with PKCE, JWKS verification, local `0600` credential storage, and rotating refresh tokens)
- **OpenAI Chat Completions compatible gateway** (`/v1/chat/completions`, `/v1/models`) backed by OpenAI Responses API (`store: false`, `stream: true`)
- **Live model catalog** (`/api/catalog`) powered by `@opencode-ai/models` and `models.dev`

## Quick Start

```bash
npx sparktrans-bridge
```

With the bridge running in an interactive terminal, click **一键配对本地助手** in the extension’s provider settings, check the 6-digit confirmation code, and press **Enter** in the terminal to approve pairing.

For non-interactive/background processes, run `npx sparktrans-bridge --pairing-key` (or `pnpm dev:bridge --pairing-key` in a source checkout) and paste the key into the extension once. If you use a custom data directory, pass the same `--data-dir` to both commands.

Account management and inference requests require the pairing key as a bearer token. Health checks, the catalog and the OAuth callback remain available before pairing.

Options:

```text
--port <number>      Loopback port to listen on (default: 17455, env: SPARKTRANS_BRIDGE_PORT)
--data-dir <path>    Directory for local credentials (default: ~/.config/sparktrans-bridge, env: SPARKTRANS_BRIDGE_DATA_DIR)
--pairing-key        Display the stored key for pairing an extension
--help, -h           Show help
--version, -v        Show version
```

Credentials are stored locally with owner-only permissions (`0600`) and are never transmitted to any third-party server. The server binds strictly to `127.0.0.1` and rejects non-extension `Origin` headers.
