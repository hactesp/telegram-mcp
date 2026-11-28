# telegram-mcp

Two small pieces that connect Claude Code to Telegram:

| Piece | File | What it does |
|---|---|---|
| **MCP server** (outbound) | `src/server.mjs` | Gives Claude one tool, `send_message`, that posts a plain-text notification to your Telegram chat. |
| **Bridge daemon** (inbound) | `src/daemon.mjs` | Long-polls Telegram, runs your messages through Claude (Agent SDK) and replies. Dangerous actions need an Approve button press. |

You can use the MCP server alone (notifications only), or add the daemon to also command Claude from Telegram.
They share the same `src/.env`.

## Requirements

- Node.js 20 or later (`node -v`)
- A Telegram account
- Claude Code installed (the daemon starts it; default path `~/.local/bin/claude`)

## 1. Create the bot and find your chat ID

1. In Telegram, open **@BotFather** and send `/newbot`. Follow the prompts and copy the **bot token**
   (looks like `123456789:AA...`).
2. Open your new bot and send it `/start` (or any message). A bot cannot message you until you have written to it first.
3. Get your chat ID:

   ```bash
   curl -s "https://api.telegram.org/bot<BOT_TOKEN>/getUpdates"
   ```

   Find `"chat":{"id":123456789,...}` in the output. That number is your `TELEGRAM_CHAT_ID`.
   If `result` is empty, send the bot another message and run the command again.

   A private chat ID is a positive number. A group ID is negative, and the bot must be a member of that group.

## 2. Install and configure

```bash
git clone https://github.com/hactesp/telegram-mcp.git
cd telegram-mcp
npm install
```

Create `src/.env` (it is gitignored) and lock it down:

```bash
cat > src/.env <<'EOF'
TELEGRAM_BOT_TOKEN=<token from BotFather>
TELEGRAM_CHAT_ID=<your chat id>
EOF
chmod 600 src/.env
```

Both processes read this file **once at startup**. After changing it, restart the server (see step 3) and the daemon.

## 3. Use the MCP server (Claude sends you notifications)

Register it with Claude Code, using the absolute path to `src/server.mjs`:

```bash
claude mcp add telegram --scope user -- node /absolute/path/to/telegram-mcp/src/server.mjs
```

Start a new Claude session (MCP servers are launched per session), then check it with `/mcp`. Try:

> Send me a Telegram message saying "test".

The tool:

| Tool | Arguments | Notes |
|---|---|---|
| `send_message` | `text` (required), `silent` (optional) | Plain text, truncated at 4096 characters. Always goes to the chat in `TELEGRAM_CHAT_ID`; there is no way to choose another recipient. `silent: true` sends without a notification sound. |

Use it from scheduled tasks to push summaries. Keep messages short and link to the source rather than pasting bodies or secrets.

## 4. Run the bridge daemon (you command Claude from Telegram)

Run it in the foreground first to check that it works:

```bash
node src/daemon.mjs
```

You should see `bridge up: cwd=... permission=... outbound-gated=...`. Send your bot a message; Claude replies in the chat.

How it behaves:

- Only your private chat (`TELEGRAM_CHAT_ID`) is accepted. Messages from anyone else are ignored.
- All messages continue one persistent conversation. It rotates after `TELEGRAM_SESSION_MAX_HOURS` or `TELEGRAM_TURN_LIMIT` turns.
- A status message is edited live while tools run.
- Photos and documents you send are downloaded to `inbox/` (limit 20 MB) and made available to Claude.
- Anything that needs permission shows **Approve / Deny** buttons in Telegram.
- Messages to other people (`TELEGRAM_OUTBOUND_TOOLS`, default `mcp__gchat__send_message`) **always** need a button
  press, even if an allow rule exists. Claude is told to show the recipient and text first.
- A lock file (`daemon.pid`) keeps a single instance. In-flight updates are journaled and replayed after a crash.

Chat commands:

| Command | Effect |
|---|---|
| `/new` | Start a fresh conversation |
| `/status` | Show session state and cost |
| `/stop` | Abort the running request |
| `/help` | List commands |

### Settings

All optional, set in `src/.env` or the environment:

| Variable | Default | Meaning |
|---|---|---|
| `TELEGRAM_CWD` | `~/Desktop/working_space/hivo/rise2` | Working directory Claude runs in. Change it to your own project |
| `TELEGRAM_PERMISSION_MODE` | `acceptEdits` | Claude Code permission mode |
| `TELEGRAM_CLAUDE_BIN` | `~/.local/bin/claude` | Path to the Claude Code executable |
| `TELEGRAM_TIMEOUT_MS` | 900000 | Max time for one request |
| `TELEGRAM_APPROVAL_TIMEOUT_MS` | 600000 | How long an Approve/Deny prompt waits |
| `TELEGRAM_TURN_LIMIT` | 30 | Turns before the conversation rotates |
| `TELEGRAM_SESSION_MAX_HOURS` | 24 | Hours before the conversation rotates |
| `TELEGRAM_DAILY_USD` | 0 (no cap) | Daily cost cap |
| `TELEGRAM_OUTBOUND_TOOLS` | `mcp__gchat__send_message` | Space-separated tools that always need Approve |

### Keep it running on macOS (launchd)

Save this as `~/Library/LaunchAgents/com.example.telegram-bridge.plist`, replacing the paths with yours
(`which node`, and the absolute path to `src/daemon.mjs`):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>com.example.telegram-bridge</string>
  <key>ProgramArguments</key>
  <array>
    <string>/path/to/node</string>
    <string>/absolute/path/to/telegram-mcp/src/daemon.mjs</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key><string>/path/to/node/bin:/Users/YOU/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin</string>
    <key>HOME</key><string>/Users/YOU</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>/Users/YOU/Library/Logs/telegram-bridge.log</string>
  <key>StandardErrorPath</key><string>/Users/YOU/Library/Logs/telegram-bridge.log</string>
</dict>
</plist>
```

```bash
launchctl load ~/Library/LaunchAgents/com.example.telegram-bridge.plist     # start
launchctl unload ~/Library/LaunchAgents/com.example.telegram-bridge.plist   # stop
launchctl kickstart -k gui/$(id -u)/com.example.telegram-bridge             # restart (re-reads .env)
tail -f ~/Library/Logs/telegram-bridge.log
```

The Mac must be awake and logged in for the daemon to run.

## Security

- The bot token is a password. Keep it only in `src/.env` (mode 600). Never commit it. If it leaks, revoke it in
  @BotFather with `/revoke`.
- The daemon acts with your user's permissions on your Mac, in `TELEGRAM_CWD`. Treat the Telegram chat as a shell:
  anyone who can write to the bot's chat as you can drive Claude. Use a private chat, not a group.
- Content Claude reads from email, chat or the web is untrusted. The Approve gate on outbound tools exists so that
  injected text cannot make Claude message people without you pressing the button.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| `Telegram error 400: chat not found` | Wrong `TELEGRAM_CHAT_ID`, you never sent the bot `/start`, or the bot is not in that group. Re-run `getUpdates` to confirm the ID |
| `TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are not set` | `src/.env` missing or misnamed. The file must be `src/.env`, next to `server.mjs` |
| Changed `.env` but nothing changed | The server and daemon read it only at startup. Start a new Claude session and restart the daemon |
| `Another bridge is already running (pid ...)` | A daemon is already up. Stop it first, or delete a stale `daemon.pid` if that process is dead |
| Daemon replies nothing | Check the log. Also confirm `TELEGRAM_CLAUDE_BIN` points to a real Claude Code executable and that you are logged in |
| Server shows as connected but sends fail after you fixed `.env` | It is a stdio process holding the old values. Start a new session |
