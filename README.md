# telegram-mcp

Minimal zero-dependency Telegram MCP server (stdio) plus an optional inbound daemon.

- `src/server.mjs`: MCP server with a `send_message` tool that posts to a fixed chat.
- `src/daemon.mjs`: background process that receives Telegram messages.

## Config

Create `src/.env` (gitignored, keep it `chmod 600`):

```
TELEGRAM_BOT_TOKEN=<token from @BotFather>
TELEGRAM_CHAT_ID=<your chat id>
```

The bot can only message a chat that has started it (send `/start` first). Restart the server after changing `.env`; it is read once at startup.

## Run

```bash
npm install
node src/server.mjs
```
