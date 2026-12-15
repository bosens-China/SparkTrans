# sparktrans-bridge

Optional local Hono companion service for [SparkTrans](https://github.com/bosens-China/SparkTrans) that runs on `127.0.0.1` and enables:

- **Sign in with ChatGPT** (OpenAI open-source plan usage OAuth with PKCE, JWKS verification, local `0600` credential storage, and rotating refresh tokens)
- **OpenAI Chat Completions compatible gateway** (`/v1/chat/completions`, `/v1/models`) backed by OpenAI Responses API (`store: false`, `stream: true`)
- **Live model catalog** (`/api/catalog`) powered by `@opencode-ai/models` and `models.dev`

## Quick Start

```bash
npx sparktrans-bridge
```

With the bridge running, copy the 8-digit pairing code printed in the terminal and paste it into the extension’s provider settings to pair and connect automatically.

Each successful pairing prints a new code for the next browser. Five incorrect attempts pause pairing for 30 seconds.

Account management and inference requests require the pairing key as a bearer token. Health checks, the catalog and the OAuth callback remain available before pairing.

Options:

```text
--port <number>      Loopback port to listen on (default: 17455, env: SPARKTRANS_BRIDGE_PORT)
--data-dir <path>    Directory for local credentials (default: ~/.config/sparktrans-bridge, env: SPARKTRANS_BRIDGE_DATA_DIR)
--help, -h           Show help
--version, -v        Show version
```

Credentials are stored locally with owner-only permissions (`0600`) and are never transmitted to any third-party server. The server binds strictly to `127.0.0.1` and rejects non-extension `Origin` headers.

Run one bridge per credential directory. To run a second bridge at the same time, give it a separate port and `--data-dir`. After a forced termination, the directory lock expires after about one minute.
