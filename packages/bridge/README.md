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

Pairing is **one-time per browser**: once paired, both the bridge (`~/.config/sparktrans-bridge/state.json`) and the extension persist the pairing key locally. After a reboot or restart, simply start the bridge again and already-paired browsers reconnect automatically without re-entering a pairing code.

Each successful pairing prints a new code for pairing additional browsers. Five incorrect attempts pause pairing for 30 seconds.

Account management and inference requests require the pairing key as a bearer token. Health checks, the catalog, and the OAuth callback remain available before pairing.

## Optional Auto-Start Background Service

If you prefer not to run the command manually after rebooting, you can install a user-level background service (supports macOS `launchd`, Linux `systemd --user`, and Windows Startup):

```bash
# Recommended for long-term stability (avoids ephemeral npx cache cleanup):
npm install -g sparktrans-bridge
sparktrans-bridge service install

# Or run directly via npx:
npx sparktrans-bridge service install
```

Manage or remove the background service at any time:

```bash
sparktrans-bridge service status
sparktrans-bridge service uninstall
```

Uninstalling the auto-start service removes the OS startup entry while preserving your saved local credentials.

## Options

```text
--port <number>      Loopback port to listen on (default: 17455, env: SPARKTRANS_BRIDGE_PORT)
--data-dir <path>    Directory for local credentials (default: ~/.config/sparktrans-bridge, env: SPARKTRANS_BRIDGE_DATA_DIR)
--help, -h           Show help
--version, -v        Show version
```

Credentials are stored locally with owner-only permissions (`0600`) and are never transmitted to any third-party server. The server binds strictly to `127.0.0.1` and rejects non-extension `Origin` headers.

Run one bridge per credential directory. To run a second bridge at the same time, give it a separate port and `--data-dir`. After a forced termination, the directory lock expires after about one minute.
