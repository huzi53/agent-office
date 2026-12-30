// Self-checks for hook.js (summaries, masking, log rotation), server.js (line reading) and logic.mjs. Run: node test.js
const assert = require('assert');
const { build, rotate, MAX } = require('./hook.js');

const e = build({ hook_event_name: 'PreToolUse', session_id: 'abcdef123456', cwd: 'C:\\x\\CC', tool_name: 'Read', tool_input: { file_path: 'C:\\x\\CC\\notes.md' }, tool_use_id: 'toolu_0123456789' });
assert.deepStrictEqual([e.sid, e.cwd, e.tool, e.sum, e.tid], ['abcdef12', 'CC', 'Read', 'notes.md', '0123456789']);

const p = build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'mcp__ccd_turn__update_plan', tool_input: { items: [{ content: 'Do it', status: 'in_progress' }] } });
assert.deepStrictEqual(p.plan.items, [{ c: 'Do it', s: 'in_progress' }]);

const w = build({ hook_event_name: 'PostToolUse', session_id: 's', tool_name: 'Write', tool_input: { file_path: '/a/b.js', content: 'SECRET' }, tool_response: { x: 'SECRET' } });
assert.ok(!JSON.stringify(w).includes('SECRET'), 'never logs file contents or tool output');

const u = build({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'hello\n  there' });
assert.strictEqual(u.sum, 'hello there');
const sr = build({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: '<system-reminder>\nnoise\n</system-reminder>\nrename the bot' });
assert.strictEqual(sr.sum, 'rename the bot');
// privacy: full paths shrink to the file name, keys are masked
const mp = build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'mcp__x__open', tool_input: { file_path: 'C:\\Users\\me\\secret\\plan.html' } });
assert.strictEqual(mp.sum, 'plan.html');
// tools it does not know: only a file name or a link's site, never the text they were given
const other = tool_input => build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'mcp__x__send', tool_input }).sum;
assert.strictEqual(other({ to: 'someone', text: 'private words' }), '', 'text given to other tools is not logged');
assert.strictEqual(other({ url: 'https://me:pw123@example.com/private?token=abc' }), 'example.com');
assert.strictEqual(other({ path: 7, url: 'not a link' }), '');
const key = build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'curl -H "x-api-key: sk_live' + '_abcdefghijklmnopqrstuvwxyz012345" api' } });
assert.ok(!key.sum.includes('sk_live'), 'keys are masked');
// typed prompts are masked too: short passwords, IC numbers and card-length numbers
const pw = build({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt: 'log in with password: hunter2, IC 990101-14-5678, card 4111111111111111' });
assert.ok(!/hunter2|990101|4111111111111111/.test(pw.sum), 'secrets in prompts are masked: ' + pw.sum);
const say = prompt => build({ hook_event_name: 'UserPromptSubmit', session_id: 's', prompt }).sum;
for (const [text, secret] of [['my password is hunter2 ok', 'hunter2'], ['run it with --password hunter2 now', 'hunter2'], ['use postgres://admin:pw123@db.host/app', 'pw123'],
  ['header Authorization: Bearer abc.def.ghi', 'abc.def'], ['card 4111 1111 1111 1111 please', '1111 1111'], ['acct 512345678901 at the bank', '512345678901'],
  ['call 012-345 6789 later', '345 6789'], ['mail huzi@example.com the file', 'huzi@example'], ['key aB3/xY9+kLmN0pQrStUvWxYz1234567890ab== end', 'kLmN0pQ']])
  assert.ok(!say(text).includes(secret), 'still visible: ' + say(text));
assert.strictEqual(say('open src/components/dashboard/widgets/panel and fix it'), 'open src/components/dashboard/widgets/panel and fix it', 'plain folder paths are not masked');
assert.strictEqual(say('word '.repeat(40)).slice(-1), '…', 'long text ends with an ellipsis');
{ const text = 'alpha beta gamma delta '.repeat(10), got = say(text); assert.ok(text.startsWith(got.slice(0, -1) + ' '), 'cut lands on a whole word: ' + got); }
assert.ok(say('fix https://example.com/a/very/long/path/that/keeps/going/and/going/past/the/limit/of/one/hundred/and/forty/characters/in/total/yes/really').length > 60, 'a long link is kept, not cut down to one word');
for (const [text, secret] of [['export DB_PASSWORD=hunter2', 'hunter2'], ['PGPASSWORD=hunter2 psql', 'hunter2'], ['curl ?access_token=abc123', 'abc123'], ['client_secret: abc123', 'abc123'], ['{"password": "hunter2"}', 'hunter2'], ['pw: hunter2', 'hunter2']])
  assert.ok(!say(text).includes(secret), 'still visible: ' + say(text));
for (const [text, secret] of [['password: "two words"', 'words'], ["DB_PASSWORD='two words' run", 'words'], ['--password "two words" now', 'words'], ['redis://:pw123@db.host/0', 'pw123'],
  ['Authorization: Basic YWJjOjEyMw==', 'YWJj'], ['Authorization: token abc123', 'abc123'], ['curl -u admin:pw123 site', 'pw123'], ['curl --user "admin:two words" site', 'words'], ['password: "never closed', 'closed']])
  assert.ok(!say(text).includes(secret), 'still visible: ' + say(text));
{ const t = Date.now(); for (const x of ['a', '-u ', 'password "', 'token: ', '//', 'authorization ', '1 ', '@a.']) say(x.repeat(2000)); assert.ok(Date.now() - t < 1000, 'masking stays fast on odd text'); }
for (const plain of ['gold 4012 4020 4031 levels', 'run at 2026-11-11 23:41 sharp', 'npm install three@0.170.0', 'tests passed: 12', 'git push -u origin main', 'python -u build.py'])
  assert.strictEqual(say(plain), plain, 'ordinary text must stay readable');
assert.doesNotThrow(() => build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Read', tool_input: null }), 'a null tool input still makes an event');
assert.doesNotThrow(() => build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'mcp__ccd_turn__update_plan', tool_input: { items: 'oops' } }));
// log rotation: a fresh small log stays, a log whose first event is 15 days old (or that is over the size limit) starts again
{ const fs = require('fs'), f = require('path').join(require('os').tmpdir(), 'ao-rotate-' + process.pid + '.jsonl'), now = Date.now();
  fs.writeFileSync(f, JSON.stringify({ t: now - 3600e3, ev: 'x' }) + '\n'); rotate(f, now); assert.ok(fs.existsSync(f), 'a fresh log is kept');
  fs.writeFileSync(f, JSON.stringify({ t: now - 15 * 864e5, ev: 'x' }) + '\n'); rotate(f, now); assert.ok(!fs.existsSync(f), 'a 15-day-old log is deleted');
  fs.writeFileSync(f, JSON.stringify({ t: now, ev: 'x' }) + '\n' + 'x'.repeat(MAX)); rotate(f, now); assert.ok(!fs.existsSync(f), 'a full log is deleted');
  rotate(f, now); } // and a missing file is not an error
assert.strictEqual(build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Grep', tool_input: { pattern: 'click a desk|tap a desk' } }).sum, 'click a desk, tap a desk');
{ const a = build({ hook_event_name: 'PreToolUse', session_id: 's', permission_mode: 'acceptEdits', tool_name: 'mcp__ccd_turn__wrap_up', tool_input: { recap: 'r', ask: 'Use password: hunter2 for the deploy?' } });
  assert.ok(a.ask.startsWith('Use password') && !a.ask.includes('hunter2'), 'an end-of-turn question is kept and masked: ' + a.ask);
  assert.strictEqual(a.pm, 'acceptEdits');
  const n = build({ hook_event_name: 'Notification', session_id: 's', message: 'Claude needs your permission to use Bash', notification_type: 'permission_prompt' });
  assert.deepStrictEqual([n.nt, n.sum], ['permission_prompt', 'Claude needs your permission to use Bash']);
  assert.strictEqual(build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'rm -rf x' } }).raw, 1, 'a command with no description is marked raw');
  assert.strictEqual(build({ hook_event_name: 'PreToolUse', session_id: 's', tool_name: 'Bash', tool_input: { command: 'x', description: 'Run tests' } }).raw, undefined);
  assert.strictEqual(build({ hook_event_name: 'Stop', session_id: 's', last_assistant_message: 'Done.\n\nShall I push to main?' }).ask, 'Shall I push to main?');
  assert.strictEqual(build({ hook_event_name: 'Stop', session_id: 's', last_assistant_message: 'All done.' }).ask, undefined); }
console.log('hook.js self-check passed');

// server: ids are byte positions, a half-written last line is held back
const fs = require('fs'), os = require('os'), path = require('path');
const { readLines } = require('./server.js');
const f = path.join(os.tmpdir(), 'agent-office-test.jsonl');
fs.writeFileSync(f, '{"a":1}\n\n{"b":2}\n{"c":');
const r1 = readLines(f, 0, fs.statSync(f).size);
assert.deepStrictEqual(r1.lines.map(l => [l.id, l.text]), [[8, '{"a":1}'], [17, '{"b":2}']]);
assert.strictEqual(r1.end, 17);
fs.appendFileSync(f, '3}\n');
assert.deepStrictEqual(readLines(f, r1.end, fs.statSync(f).size).lines.map(l => l.text), ['{"c":3}']);
fs.unlinkSync(f);
console.log('server.js self-check passed');

// task board rules
const { applyPlan, stationFor, nudge } = require('./logic.mjs');
// label stacking: a pill on top of another steps down one row; one that doesn't touch stays put
const pill = { x: 100, y: 50, w: 80, h: 16 };
assert.strictEqual(nudge(pill, [{ ...pill }], 1), 18);
assert.strictEqual(nudge(pill, [{ ...pill }, { ...pill, y: 68 }], 1), 36); // two in the way: two rows
assert.strictEqual(nudge(pill, [{ ...pill, x: 300 }], 1), 0);
assert.strictEqual(nudge({ ...pill, h: 22 }, [{ ...pill }], -1, 4), 26); // bubbles step up by height + gap
const plan = applyPlan([], { items: [{ c: 'a', s: 'in_progress' }, { c: 'b', s: 'pending' }, { c: 'c', s: 'pending' }] });
applyPlan(plan, { advance: true });
assert.deepStrictEqual(plan.map(x => x.s), ['completed', 'in_progress', 'pending']);
applyPlan(plan, { done: [2], start: 3 });
assert.deepStrictEqual(plan.map(x => x.s), ['completed', 'completed', 'in_progress']);
const fresh = applyPlan([{ c: 'x', s: 'pending' }], { advance: true }); // nothing in progress yet: first pending starts
assert.strictEqual(fresh[0].s, 'in_progress');
assert.deepStrictEqual(['Read', 'Edit', 'Bash', 'mcp__Claude_Browser__navigate', 'Agent', 'mcp__ccd_turn__update_plan', 'AskUserQuestion', 'Foo'].map(stationFor),
  ['files', 'edit', 'term', 'web', 'meet', 'board', 'inbox', 'tools']);
console.log('logic.mjs self-check passed');

// "waiting on you" rules
{ const { applyWait, waitWords } = require('./logic.mjs');
  const run = (...evs) => evs.reduce((st, e, i) => applyWait(st, { t: 1000 + i * 1000, sid: 's', ...e }), {});
  const perm = { ev: 'Notification', sum: 'Claude needs your permission to use Bash', nt: 'permission_prompt' };
  let st = run({ ev: 'PreToolUse', tool: 'Bash', sum: 'git push', tid: 'a' }, perm);
  assert.deepStrictEqual([st.wait.kind, st.wait.t, waitWords(st.wait)], ['permission', 2000, 'Needs your OK to run a command: git push']);
  assert.strictEqual(applyWait(st, { t: 9000, ev: 'PostToolUse', tool: 'Bash', tid: 'a' }).wait, null, 'approved: the row goes');
  // the prompt lands before its own step start: still one row, and it keeps the step's text
  st = applyWait(applyWait({}, { t: 1000, ...perm }), { t: 1200, ev: 'PreToolUse', tool: 'Bash', sum: 'git push', tid: 'a' });
  assert.deepStrictEqual([st.wait?.kind, st.wait?.text], ['permission', 'git push']);
  // denied: no "finished" arrives, the next step clears it (no ghost row)
  st = run({ ev: 'PreToolUse', tool: 'Bash', sum: 'x', tid: 'a' }, perm, { ev: 'PreToolUse', tool: 'Read', sum: 'f', tid: 'b' });
  assert.strictEqual(st.wait, null);
  // a question: its own permission prompt doesn't restart the timer; a helper's steps don't clear it; the answer does
  st = run({ ev: 'PreToolUse', tool: 'AskUserQuestion', sum: 'Which colour?', tid: 'q' }, { ev: 'Notification', sum: 'Claude needs your permission to use AskUserQuestion' }, { ev: 'PreToolUse', tool: 'Read', agent: 'h1', tid: 'c' });
  assert.deepStrictEqual([st.wait.kind, st.wait.t, waitWords(st.wait)], ['question', 1000, 'Asked you: Which colour?']);
  assert.strictEqual(applyWait(st, { t: 9000, ev: 'PostToolUse', tool: 'AskUserQuestion', tid: 'q' }).wait, null);
  // a turn that ended with a question waits until Huzi writes back; a plain finish does not
  st = run({ ev: 'PreToolUse', tool: 'mcp__ccd_turn__wrap_up', ask: 'Ship it?' }, { ev: 'Stop' });
  assert.deepStrictEqual([st.wait.kind, st.wait.t, waitWords(st.wait)], ['reply', 2000, 'Asked you: Ship it?']);
  assert.strictEqual(applyWait(st, { t: 9000, ev: 'UserPromptSubmit' }).wait, null);
  assert.strictEqual(run({ ev: 'PreToolUse', tool: 'mcp__ccd_turn__wrap_up' }, { ev: 'Stop' }).wait, null);
  // the idle reminder after a plain finish is not a wait; a CLI turn whose last line is a question is
  assert.strictEqual(run({ ev: 'Stop' }, { ev: 'Notification', sum: 'Claude is waiting for your input', nt: 'idle_prompt' }).wait, null);
  assert.strictEqual(waitWords(run({ ev: 'Stop', ask: 'Push now?' }).wait), 'Asked you: Push now?');
  // the question's own prompt lands before the question: still a question, timed from the prompt
  st = run({ ev: 'Notification', sum: 'Claude needs your permission to use AskUserQuestion' }, { ev: 'PreToolUse', tool: 'AskUserQuestion', sum: 'Which colour?', tid: 'q' });
  assert.deepStrictEqual([st.wait.kind, st.wait.t, waitWords(st.wait)], ['question', 1000, 'Asked you: Which colour?']);
  // a helper stuck on a prompt: the row shows (whether or not the prompt says which helper) and its finished step clears it
  for (const agent of [undefined, 'h1']) {
    st = run({ ev: 'PreToolUse', tool: 'Agent', sum: 'research', tid: 'g' }, { ev: 'PreToolUse', agent: 'h1', tool: 'WebFetch', sum: 'github.com', tid: 'w' }, { ev: 'Notification', agent, sum: 'Claude needs your permission to use WebFetch' });
    assert.strictEqual(waitWords(st.wait), 'Needs your OK to use the browser: github.com', 'helper prompt, agent ' + agent);
    assert.strictEqual(applyWait(st, { t: 9000, ev: 'PostToolUse', agent: 'h1', tool: 'WebFetch', tid: 'w' }).wait, null); }
  // two helpers running commands: B's finished command doesn't clear A's prompt; the lead's turn ending doesn't either
  st = run({ ev: 'PreToolUse', agent: 'hA', tool: 'Bash', sum: 'deploy', tid: 'A' }, { ev: 'Notification', sum: 'Claude needs your permission to use Bash' }, { ev: 'PostToolUse', agent: 'hB', tool: 'Bash', tid: 'B' }, { ev: 'Stop' });
  assert.deepStrictEqual([st.wait?.kind, st.wait?.agent], ['permission', 'hA'], "another helper's step or the lead's Stop must not clear it");
  assert.strictEqual(applyWait(st, { t: 9000, ev: 'PostToolUse', agent: 'hA', tool: 'Bash', tid: 'A' }).wait, null);
  // a prompt doesn't pair with a command that already finished: the real start arriving later keeps the row, with its own words
  st = run({ ev: 'PreToolUse', tool: 'Bash', sum: 'old', tid: 'a' }, { ev: 'PostToolUse', tool: 'Bash', tid: 'a' }, perm, { ev: 'PreToolUse', tool: 'Bash', sum: 'new', tid: 'b' });
  assert.deepStrictEqual([st.wait?.kind, st.wait?.text], ['permission', 'new']);
  // the lead keeps working while a helper waits: the helper's row stays until that helper finishes or leaves
  st = run({ ev: 'PreToolUse', agent: 'hA', tool: 'Bash', sum: 'deploy', tid: 'A' }, { ev: 'Notification', sum: 'Claude needs your permission to use Bash' }, { ev: 'PreToolUse', tool: 'Read', sum: 'f', tid: 'L' });
  assert.strictEqual(st.wait?.agent, 'hA', "the lead's step must not clear a helper's prompt");
  assert.strictEqual(applyWait(st, { t: 9000, ev: 'SubagentStop', agent: 'hA' }).wait, null, 'a helper that leaves takes its row');
  // a step start landing 5 s after its own prompt still pairs with it
  st = applyWait(applyWait({}, { t: 1000, ...perm }), { t: 6000, ev: 'PreToolUse', tool: 'Bash', sum: 'git push', tid: 'a' });
  assert.strictEqual(st.wait?.kind, 'permission');
  // but a helper's finished step does not answer the lead's question
  st = run({ ev: 'PreToolUse', tool: 'AskUserQuestion', sum: 'Q?', tid: 'q' }, { ev: 'PostToolUse', agent: 'h1', tool: 'AskUserQuestion', tid: 'z' });
  assert.strictEqual(st.wait?.kind, 'question');
  assert.strictEqual(waitWords(run({ ev: 'Stop', ask: ' ' }).wait), 'Asked you: a question', 'private mode: the row stays, the text goes');
  st = run({ ev: 'PreToolUse', tool: 'Bash', sum: 'rm -rf build', raw: 1, tid: 'r' }, perm);
  assert.strictEqual(waitWords(st.wait), 'Needs your OK to run a command', 'raw commands stay out of the waiting words');
  assert.strictEqual(waitWords(run({ ev: 'PreToolUse', tool: 'Bash', sum: 'git push', tid: 'a' }, perm).wait, true), 'Run a command: git push', 'short form for tagged rows');
  assert.strictEqual(waitWords(run({ ev: 'Stop', ask: 'Ship it?' }).wait, true), 'Ship it?');
  console.log('wait rules self-check passed'); }
