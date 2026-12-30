// Claude Code hook: turns each hook event into one short line in events.jsonl.
// Runs async (never blocks Claude). Logs one short line per step, never what a tool returned or error text.
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(os.homedir(), '.claude', 'agent-office');
const FILE = path.join(DIR, 'events.jsonl');
const MAX = 1024 * 1024; // the log starts again from empty at 1 MB, or when its first event is 14 days old (see rotate)

// never reach the log: passwords and keys in their common shapes, email addresses, IC, card, bank-account and phone numbers
const hideKeys = s => String(s)
  .replace(/\/\/([^\s\/:@]*):[^\s\/@]+@/g, '//$1:•••@')                                              // user:password@host or :password@host in a link
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[A-Za-z]{2,}/g, '•••@•••')                                  // email addresses (not "three@0.170.0")
  .replace(/\bBearer\s+\S+/gi, 'Bearer •••')
  .replace(/[A-Za-z0-9_\-]{32,}/g, '•••')                                                              // long keys and tokens
  .replace(/(?=[A-Za-z0-9_\-\/+=]*\d)(?=[A-Za-z0-9_\-\/+=]*[A-Z])(?=[A-Za-z0-9_\-\/+=]*[a-z])[A-Za-z0-9_\-\/+=]{32,}/g, '•••') // base64-style secrets (mixed case + digit, so plain folder paths survive)
  // "password: x", "password is x", DB_PASSWORD=x, access_token=x, {"password": "x"}, pw: x  (but not "tests passed: 12")
  .replace(/((?:pass(?:word|wd|phrase|code)?|pwd|token|secret|api[_-]?key)(?:[_-]\w+)?|\b(?:pin|pw))["']?(\s*[=:]\s*|\s+is\s+)(?:"[^"]*"?|'[^']*'?|\S+)/gi, '$1=•••')
  .replace(/(--?(?:pass\w*|pwd|token|secret|api[_-]?key))[= ](?:"[^"]*"?|'[^']*'?|\S+)/gi, '$1 •••')     // --password x, --password "x y"
  .replace(/(\bauthorization)["']?\s*[:=]\s*["']?(?:[A-Za-z]+\s+)?\S+/gi, '$1: •••')                     // Authorization: Basic x
  .replace(/((?:^|\s)(?:-u|--user))(?:=|\s*)(?:"[^"]*"?|'[^']*'?|[^\s:"']+:\S+)/g, '$1 •••')             // curl -u user:password
  .replace(/\b\d{6}-\d{2}-\d{4}\b/g, '•••')                                                             // IC number
  .replace(/\b\d{4}([ -])\d{4}\1\d{4}\1\d{4}\b/g, '•••')                                                // card number typed in four groups
  .replace(/\+?\b6?0\d{1,2}[ -]\d{3,4}[ -]?\d{4}\b/g, '•••')                                            // phone number
  .replace(/\b\d{10,19}\b/g, '•••');                                                                    // any long run of digits (account, card, IC without dashes)
// Narrow on purpose: a gold price list ("4012 4020 4031") and a date ("2026-11-11 23:41") stay readable.

// every logged text goes through here: one line, masked (prompts included), cut at a whole word with "…" when it was longer
const cut = (s, n = 120) => {
  if (s == null) return '';
  const t = hideKeys(String(s).slice(0, 2000)).replace(/\s+/g, ' ').trim(); // only the start can be shown, so only the start is masked: a 300,000-character paste would take seconds
  return t.length <= n ? t : t.slice(0, n).replace(/\s+\S{0,20}$/, '') + '…'; // drops a short unfinished word, keeps a long link or path
};
const base = p => (p ? path.basename(String(p)) : '');

function summary(tool, i) {
  switch (tool) {
    case 'Read': case 'Write': case 'Edit': case 'MultiEdit': case 'NotebookEdit':
      return base(i.file_path || i.notebook_path);
    case 'Bash': case 'PowerShell': return cut(i.description || i.command, 90);
    case 'Grep': return cut(String(i.pattern ?? '').replace(/\\?[|]/g, ', ').replace(/[\\^$()[\]{}*+?]/g, ''), 60); // "a|b" reads as "a, b", without the regex signs
    case 'Glob': return ''; // a file-name pattern means nothing to Huzi: the verb "Finding files" is enough
    case 'WebFetch': try { return new URL(i.url).host; } catch { return cut(i.url, 60); }
    case 'WebSearch': return cut(i.query, 80);
    case 'Agent': case 'Task': return cut(i.description || i.prompt, 80);
    case 'Skill': return cut(i.skill, 60);
    case 'AskUserQuestion': return cut(i.questions?.[0]?.question, 90);
  }
  // MCP and others: their fields can hold messages or private text, so log only a file name or a link's site
  const f = i.file_path || i.path;
  if (typeof f === 'string') return cut(base(f), 80);
  try { return cut(new URL(i.url).hostname, 80); } catch { return ''; }
}

function build(h) {
  const tool = h.tool_name, input = h.tool_input || {}; // a missing or null input must not lose the event
  const plan = list => (Array.isArray(list) ? list.map(x => ({ c: cut(x?.content, 80), s: x?.status })) : undefined);
  const e = {
    t: Date.now(),
    ev: h.hook_event_name,
    sid: String(h.session_id || '').slice(0, 8),
    cwd: base(h.cwd),
  };
  if (h.agent_id) e.agent = String(h.agent_id).slice(0, 8);
  if (tool) { e.tool = tool; e.sum = summary(tool, input); }
  if (h.tool_use_id) e.tid = String(h.tool_use_id).slice(-10);
  // the task list: keep the plan payload so the board can rebuild it
  if (tool && /update_plan$/.test(tool) && h.hook_event_name === 'PreToolUse') e.plan = { items: plan(input.items), advance: input.advance, done: input.done, start: input.start };
  if (tool === 'TodoWrite' && h.hook_event_name === 'PreToolUse') e.plan = { items: plan(input.todos) || [] };
  // for the "waiting on you" panel and the role card: an end-of-turn question, the kind of notification, permission mode, model
  if (tool && /wrap_up$/.test(tool) && h.hook_event_name === 'PreToolUse' && input.ask) e.ask = cut(input.ask, 120);
  // a CLI turn whose last line is a question (only if Claude Code sends the last message; the desktop app's wrap_up covers the rest)
  if (h.hook_event_name === 'Stop' && typeof h.last_assistant_message === 'string') { const q = h.last_assistant_message.trim().split('\n').pop(); if (/\?\s*$/.test(q)) e.ask = cut(q, 120); }
  if (h.notification_type) e.nt = cut(h.notification_type, 30);
  if (h.permission_mode) e.pm = cut(h.permission_mode, 30); // (the model is not sent to hooks: checked 25 Nov with a CLI run)
  if ((tool === 'Bash' || tool === 'PowerShell') && !input.description && h.hook_event_name === 'PreToolUse') e.raw = 1; // only the raw command: the waiting panel shows plain words instead
  // drop app-added blocks like <system-reminder>…</system-reminder> so only Huzi's words remain
  if (h.hook_event_name === 'UserPromptSubmit') e.sum = cut(String(h.prompt || '').replace(/<([a-z][\w-]*)[^>]*>[\s\S]*?<\/\1>/gi, ''), 140);
  if (h.hook_event_name === 'Notification') e.sum = cut(h.message, 120);
  if (h.hook_event_name === 'SessionStart') e.sum = h.source || '';
  return e;
}

// The log starts again from empty when it is full or its first event is over 14 days old (the first line starts {"t":<ms>).
// Nothing reads an old log, so it is deleted, not kept.
// shortcut: check-then-delete is two steps, so two hooks in the same millisecond can lose one event. Fine for one person's
// office; use a lock file if that ever matters.
function rotate(file, now = Date.now()) {
  try {
    const fd = fs.openSync(file, 'r'), head = Buffer.alloc(40); fs.readSync(fd, head, 0, 40, 0); fs.closeSync(fd);
    const first = +(/"t":(\d+)/.exec(head.toString()) || [])[1] || now;
    if (fs.statSync(file).size > MAX || now - first > 14 * 864e5) fs.unlinkSync(file);
  } catch {} // no log yet, or the server is reading it this instant: try again on the next event
}

if (require.main === module) {
  let raw = '';
  process.stdin.on('data', d => (raw += d));
  process.stdin.on('end', () => {
    try {
      const e = build(JSON.parse(raw));
      fs.mkdirSync(DIR, { recursive: true });
      rotate(FILE);
      fs.appendFileSync(FILE, JSON.stringify(e) + '\n');
    } catch {}
    process.exit(0);
  });
}

module.exports = { build, rotate, MAX }; // for self-check
