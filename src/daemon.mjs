#!/usr/bin/env node
// Telegram <-> Claude two-way bridge (v2, built on the Claude Agent SDK).
//
// - Long-polls the Telegram Bot API; accepts messages ONLY from the owner's private chat (TELEGRAM_CHAT_ID).
// - Each message runs through the Agent SDK in one persistent conversation (rotated daily / by turn count).
// - Anything that needs permission is approved from Telegram with inline Approve/Deny buttons (hard gate, via
//   canUseTool). Outbound messages to other people (OUTBOUND_TOOLS) ALWAYS need a button press, enforced by a
//   PreToolUse hook, regardless of any allow rule in settings.
// - Live progress via one status message that is edited as tools run. Photos/documents are downloaded to inbox/.
// - Single-instance lock, at-least-once delivery (in-flight updates are journaled and replayed after a crash).
//
// Config (src/.env or environment): TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID (required) plus optional
//   TELEGRAM_CWD, TELEGRAM_PERMISSION_MODE (default acceptEdits), TELEGRAM_CLAUDE_BIN, TELEGRAM_TIMEOUT_MS,
//   TELEGRAM_APPROVAL_TIMEOUT_MS, TELEGRAM_TURN_LIMIT (default 30), TELEGRAM_SESSION_MAX_HOURS (default 24),
//   TELEGRAM_DAILY_USD (0 = no cap), TELEGRAM_OUTBOUND_TOOLS (space separated, default mcp__gchat__send_message).
// Chat commands: /new, /status, /stop, /help
import { query } from '@anthropic-ai/claude-agent-sdk';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '..');
try {
  for (const line of readFileSync(join(HERE, '.env'), 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
} catch {
  // rely on process env
}

const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = String(process.env.TELEGRAM_CHAT_ID ?? '');
if (!TOKEN || !CHAT_ID) {
  console.error('TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID missing');
  process.exit(1);
}
const num = (v, d) => (Number.isFinite(Number(v)) && v !== undefined && v !== '' ? Number(v) : d);
const CWD = process.env.TELEGRAM_CWD || join(homedir(), 'Desktop/working_space/hivo/rise2');
const PERM = process.env.TELEGRAM_PERMISSION_MODE || 'acceptEdits';
const CLAUDE = process.env.TELEGRAM_CLAUDE_BIN || join(homedir(), '.local/bin/claude');
const TIMEOUT = num(process.env.TELEGRAM_TIMEOUT_MS, 15 * 60 * 1000);
const APPROVAL_TIMEOUT = num(process.env.TELEGRAM_APPROVAL_TIMEOUT_MS, 10 * 60 * 1000);
const TURN_LIMIT = num(process.env.TELEGRAM_TURN_LIMIT, 30);
const SESSION_MAX_MS = num(process.env.TELEGRAM_SESSION_MAX_HOURS, 24) * 3600 * 1000;
const DAILY_USD = num(process.env.TELEGRAM_DAILY_USD, 0);
const OUTBOUND_TOOLS = new Set(
  (process.env.TELEGRAM_OUTBOUND_TOOLS || 'mcp__gchat__send_message').split(/\s+/).filter(Boolean),
);
const INBOX = join(ROOT, 'inbox');
const STATE_FILE = join(ROOT, 'state.json');
const LOCK_FILE = join(ROOT, 'daemon.pid');
const API = `https://api.telegram.org/bot${TOKEN}`;
const MAX_DOWNLOAD = 20 * 1024 * 1024; // Bot API getFile limit
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- single-instance lock ----------
function acquireLock() {
  if (existsSync(LOCK_FILE)) {
    const pid = Number(readFileSync(LOCK_FILE, 'utf8'));
    let alive = false;
    try {
      process.kill(pid, 0);
      alive = true;
    } catch {
      // stale lock
    }
    if (alive && pid !== process.pid) {
      console.error(`Another bridge is already running (pid ${pid}). Exiting.`);
      process.exit(1);
    }
  }
  writeFileSync(LOCK_FILE, String(process.pid));
  const release = () => {
    try {
      if (Number(readFileSync(LOCK_FILE, 'utf8')) === process.pid) unlinkSync(LOCK_FILE);
    } catch {
      // already gone
    }
  };
  process.on('exit', release);
  for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => process.exit(0));
}
acquireLock();
mkdirSync(INBOX, { recursive: true, mode: 0o700 });

// ---------- state ----------
const today = () => new Date().toISOString().slice(0, 10);
let state = { offset: 0, sessionId: null, sessionStartedAt: 0, turns: 0, cost: { day: today(), usd: 0 }, inflight: {} };
if (existsSync(STATE_FILE)) {
  try {
    state = { ...state, ...JSON.parse(readFileSync(STATE_FILE, 'utf8')) };
  } catch {
    // start fresh
  }
}
const saveState = () => writeFileSync(STATE_FILE, JSON.stringify(state), { mode: 0o600 });

// ---------- telegram helpers ----------
async function tg(method, body = {}) {
  const res = await fetch(`${API}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!data.ok) throw new Error(`${method}: ${data.description ?? res.status}`);
  return data.result;
}
async function sendText(text) {
  const t = String(text ?? '').trim() || '(empty reply)';
  for (let i = 0; i < t.length; i += 4000) {
    await tg('sendMessage', { chat_id: CHAT_ID, text: t.slice(i, i + 4000), disable_web_page_preview: true });
  }
}
const trunc = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);

async function downloadFile(fileId, nameHint) {
  const info = await tg('getFile', { file_id: fileId });
  if (info.file_size && info.file_size > MAX_DOWNLOAD) throw new Error('file larger than 20 MB');
  const res = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${info.file_path}`);
  if (!res.ok) throw new Error(`download failed (${res.status})`);
  const safe = basename(nameHint || info.file_path).replace(/[^\w.\-]/g, '_');
  const dest = join(INBOX, `${Date.now()}-${safe}`);
  writeFileSync(dest, Buffer.from(await res.arrayBuffer()), { mode: 0o600 });
  return dest;
}

// ---------- approvals via inline buttons ----------
const pending = new Map(); // id -> finish(allow, reason)

function describeTool(name, input) {
  if (name === 'Bash') return `Bash:\n${trunc(String(input.command ?? ''), 1500)}`;
  if (name === 'Write' || name === 'Edit') return `${name}: ${input.file_path}`;
  return `${name}\n${trunc(JSON.stringify(input, null, 2), 1800)}`;
}

async function askApproval(toolName, input, signal, why) {
  const id = randomBytes(4).toString('hex');
  const label = `🔐 ${why ? why + '\n' : ''}${describeTool(toolName, input)}`;
  const msg = await tg('sendMessage', {
    chat_id: CHAT_ID,
    text: trunc(label, 3900),
    reply_markup: {
      inline_keyboard: [[{ text: '✅ Approve', callback_data: `a:${id}` }, { text: '❌ Deny', callback_data: `d:${id}` }]],
    },
  });
  return new Promise((resolve) => {
    let done = false;
    const finish = (allow, reason) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      pending.delete(id);
      tg('editMessageText', {
        chat_id: CHAT_ID,
        message_id: msg.message_id,
        text: trunc(`${allow ? '✅ Approved' : '❌ Denied'} (${reason})\n${describeTool(toolName, input)}`, 3900),
      }).catch(() => {});
      resolve(allow);
    };
    const timer = setTimeout(() => finish(false, 'timed out'), APPROVAL_TIMEOUT);
    signal?.addEventListener('abort', () => finish(false, 'aborted'), { once: true });
    pending.set(id, finish);
  });
}

async function handleCallback(cb) {
  if (String(cb.from?.id) !== CHAT_ID || String(cb.message?.chat?.id) !== CHAT_ID) {
    log('ignored callback from', cb.from?.id);
    return;
  }
  const [kind, id] = String(cb.data ?? '').split(':');
  const finish = pending.get(id);
  await tg('answerCallbackQuery', { callback_query_id: cb.id, text: finish ? 'OK' : 'Expired' }).catch(() => {});
  if (finish) {
    log(`approval ${kind === 'a' ? 'granted' : 'denied'}`);
    finish(kind === 'a', 'by you');
  }
}

// ---------- running claude ----------
let current = null; // { abort: AbortController, startedAt, tools }

function rotateIfNeeded() {
  if (!state.sessionId) return null;
  const age = Date.now() - state.sessionStartedAt;
  if (state.turns >= TURN_LIMIT || age > SESSION_MAX_MS) {
    const why = state.turns >= TURN_LIMIT ? `${state.turns} turns` : 'a day old';
    state.sessionId = null;
    return `ℹ️ Previous conversation was ${why}, so I started a fresh one.`;
  }
  return null;
}

function sdkEnv() {
  const env = { ...process.env };
  delete env.TELEGRAM_BOT_TOKEN; // keep the bot token out of anything Claude runs
  return env;
}

async function runClaude(prompt) {
  const abort = new AbortController();
  current = { abort, startedAt: Date.now(), tool: null };
  const timer = setTimeout(() => abort.abort(), TIMEOUT);
  let statusId = null;
  let lastEdit = 0;
  const setStatus = async (text) => {
    if (Date.now() - lastEdit < 3000) return;
    lastEdit = Date.now();
    try {
      if (statusId) await tg('editMessageText', { chat_id: CHAT_ID, message_id: statusId, text });
      else statusId = (await tg('sendMessage', { chat_id: CHAT_ID, text, disable_notification: true })).message_id;
    } catch {
      // status updates are best-effort
    }
  };
  const typing = setInterval(() => tg('sendChatAction', { chat_id: CHAT_ID, action: 'typing' }).catch(() => {}), 4000);

  const options = {
    cwd: CWD,
    abortController: abort,
    permissionMode: PERM,
    ...(PERM === 'bypassPermissions' ? { allowDangerouslySkipPermissions: true } : {}),
    pathToClaudeCodeExecutable: CLAUDE,
    settingSources: ['user', 'project', 'local'],
    additionalDirectories: [INBOX],
    env: sdkEnv(),
    ...(state.sessionId ? { resume: state.sessionId } : {}),
    systemPrompt: {
      type: 'preset',
      preset: 'claude_code',
      append:
        'You are replying through a Telegram bridge: keep answers concise and plain text. Sending any message ' +
        'to another person requires the user to press Approve in Telegram; show recipient and text in your draft first.',
    },
    canUseTool: async (toolName, input, { signal, decisionReason }) => {
      const allow = await askApproval(toolName, input, signal, decisionReason);
      return allow
        ? { behavior: 'allow', updatedInput: input }
        : { behavior: 'deny', message: 'The user denied this action in Telegram.' };
    },
    hooks: {
      PreToolUse: [
        {
          // Hard gate: outbound messages always need a button press, even if an allow rule exists.
          matcher: [...OUTBOUND_TOOLS].join('|'),
          hooks: [
            async (hookInput, _id, { signal }) => {
              const allow = await askApproval(hookInput.tool_name, hookInput.tool_input, signal, 'Send to another person?');
              return {
                hookSpecificOutput: {
                  hookEventName: 'PreToolUse',
                  permissionDecision: allow ? 'allow' : 'deny',
                  permissionDecisionReason: allow ? 'Approved in Telegram' : 'Denied in Telegram',
                },
              };
            },
          ],
        },
      ],
    },
  };

  try {
    let result = null;
    for await (const m of query({ prompt, options })) {
      if (m.type === 'assistant') {
        for (const b of m.message?.content ?? []) {
          if (b.type === 'tool_use') {
            current.tool = b.name;
            await setStatus(`🔧 ${trunc(`${b.name} ${b.input?.command ?? b.input?.file_path ?? ''}`.trim(), 200)}`);
          }
        }
      } else if (m.type === 'result') {
        result = m;
      }
    }
    if (!result) return { text: abort.signal.aborted ? 'Stopped or timed out.' : 'No result returned.', error: true };
    if (result.session_id) {
      if (result.session_id !== state.sessionId) state.sessionStartedAt = state.sessionStartedAt || Date.now();
      state.sessionId = result.session_id;
    }
    state.turns += 1;
    if (state.cost.day !== today()) state.cost = { day: today(), usd: 0 };
    state.cost.usd += Number(result.total_cost_usd) || 0;
    saveState();
    log(`reply: ${result.subtype}, ${(result.result ?? '').length} chars, turns=${state.turns}, tools ok`);
    if (result.subtype === 'success') return { text: result.result ?? '', error: Boolean(result.is_error) };
    return { text: `Run ended: ${result.subtype}`, error: true };
  } catch (e) {
    return { text: abort.signal.aborted ? 'Stopped or timed out.' : `Error: ${e.message}`, error: true };
  } finally {
    clearTimeout(timer);
    clearInterval(typing);
    current = null;
    for (const finish of [...pending.values()]) finish(false, 'run ended');
    if (statusId) tg('deleteMessage', { chat_id: CHAT_ID, message_id: statusId }).catch(() => {});
  }
}

// ---------- message handling ----------
function statusText() {
  const age = state.sessionId ? `${Math.round((Date.now() - state.sessionStartedAt) / 60000)} min, ${state.turns} turns` : 'none';
  const cost = `$${state.cost.usd.toFixed(2)} today${DAILY_USD ? ` / cap $${DAILY_USD}` : ''}`;
  return `cwd: ${CWD}\npermission: ${PERM}\nsession: ${age}\ncost: ${cost}\n` +
    (current ? `running ${Math.round((Date.now() - current.startedAt) / 1000)}s (${current.tool ?? 'thinking'})` : 'idle');
}

async function handleUpdate(m) {
  const text = (m.text ?? m.caption ?? '').trim();
  if (text === '/new') {
    state.sessionId = null;
    state.turns = 0;
    saveState();
    return sendText('Started a fresh conversation.');
  }
  if (text === '/help') return sendText('/new fresh conversation\n/status state & cost\n/stop abort the running request');

  let prompt = text;
  const files = [];
  try {
    const media = m.photo ? { id: m.photo.at(-1).file_id, name: 'photo.jpg' } : m.document ? { id: m.document.file_id, name: m.document.file_name } : null;
    if (media) files.push(await downloadFile(media.id, media.name));
  } catch (e) {
    return sendText(`Couldn't download the attachment: ${e.message}`);
  }
  if (!prompt && !files.length) return sendText('Only text, photos and documents are supported.');
  if (files.length) prompt = `${prompt}\n\n[Attached file(s) saved locally: ${files.join(', ')}]`.trim();

  if (state.cost.day !== today()) state.cost = { day: today(), usd: 0 };
  if (DAILY_USD && state.cost.usd >= DAILY_USD) return sendText(`Daily cost cap reached ($${state.cost.usd.toFixed(2)}).`);

  const note = rotateIfNeeded();
  if (note) {
    state.turns = 0;
    state.sessionStartedAt = 0;
    await sendText(note);
  }
  const r = await runClaude(prompt);
  await sendText(r.error ? `⚠️ ${r.text}` : r.text);
}

// ---------- queue, journal and ordered acknowledgement ----------
let chain = Promise.resolve();
const order = [];
const doneIds = new Set();
function ack(id) {
  doneIds.add(id);
  while (order.length && doneIds.has(order[0])) {
    const x = order.shift();
    doneIds.delete(x);
    delete state.inflight[x];
  }
  saveState();
}
function enqueue(updateId, m) {
  order.push(updateId);
  state.inflight[updateId] = { m, attempts: (state.inflight[updateId]?.attempts ?? 0) + 1 };
  saveState();
  chain = chain
    .then(() => handleUpdate(m))
    .catch((e) => {
      log('handler error:', e.message);
      return sendText(`⚠️ ${trunc(e.message, 300)}`).catch(() => {});
    })
    .finally(() => ack(updateId));
}

function control(text) {
  if (text === '/status') return sendText(statusText());
  if (text === '/stop') {
    if (!current) return sendText('Nothing is running.');
    current.abort.abort();
    return sendText('Stopping…');
  }
  return null;
}

// ---------- main loop ----------
async function poll() {
  log(`bridge up: cwd=${CWD} permission=${PERM} outbound-gated=${[...OUTBOUND_TOOLS].join(',')}`);
  for (const [id, item] of Object.entries(state.inflight)) {
    if (item.attempts >= 2) {
      log(`dropping update ${id} after ${item.attempts} attempts`);
      delete state.inflight[id];
      continue;
    }
    log(`replaying unfinished update ${id}`);
    enqueue(Number(id), item.m);
  }
  let offset = state.offset;
  for (;;) {
    try {
      const updates = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message', 'callback_query'] });
      for (const u of updates) {
        offset = u.update_id + 1;
        state.offset = Math.max(state.offset, offset);
        if (u.callback_query) {
          await handleCallback(u.callback_query);
          continue;
        }
        const m = u.message;
        if (!m) continue;
        // Strict allowlist: the owner's private chat only.
        if (String(m.chat?.id) !== CHAT_ID || String(m.from?.id) !== CHAT_ID || m.chat.type !== 'private') {
          log(`ignored message from chat ${m.chat?.id}`);
          continue;
        }
        const text = (m.text ?? '').trim();
        log(`incoming (${text.length} chars${m.photo || m.document ? ', attachment' : ''})`);
        const ctl = control(text);
        if (ctl) {
          ctl.catch((e) => log('control error', e.message));
          continue;
        }
        enqueue(u.update_id, m);
      }
      saveState();
    } catch (e) {
      log('poll error:', e.message);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

poll();
