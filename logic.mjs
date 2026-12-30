// Pure rules shared by the page and test.js: which desk a tool uses, its verb, and the task board.

export function stationFor(t = '') {
  if (/^(Read|Grep|Glob|LS|Skill|NotebookRead)$/.test(t)) return 'files';
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(t)) return 'edit';
  if (/^(Bash|PowerShell)$/.test(t) || t.startsWith('mcp__terminal')) return 'term';
  if (/^Web/.test(t) || /claude-in-chrome|Claude_Browser|reddit/.test(t)) return 'web';
  if (/^(Agent|Task|Workflow|SendMessage)$/.test(t) || /ccd_session__/.test(t)) return 'meet';
  if (/update_plan|wrap_up|^TodoWrite$|^Task(Create|Update)$/.test(t)) return 'board';
  if (t === 'AskUserQuestion') return 'inbox';
  return 'tools';
}

const VERB = { Read: 'Reading', Grep: 'Searching', Glob: 'Finding files', Write: 'Writing', Edit: 'Editing', Bash: 'Running', PowerShell: 'Running', WebSearch: 'Searching the web', WebFetch: 'Opening', Agent: 'Starting helper', Skill: 'Loading skill', AskUserQuestion: 'Asking you', ToolSearch: 'Getting tools ready' };
const DESK_VERB = { files: 'Reading', edit: 'Editing', term: 'Running', web: 'Browsing', meet: 'Talking to helpers', board: 'Planning', tools: 'Using a tool', inbox: 'Asking you' };
export const verbFor = t => VERB[t] || (/update_plan|TodoWrite/.test(t) ? 'Updating plan' : /wrap_up/.test(t) ? 'Wrapping up' : DESK_VERB[stationFor(t)]); // plain words only: raw tool names like "get_page_text" mean nothing to Huzi

// Screen-space label stacking. box and placed items are {x, y (centres), w, h} in px.
// Returns how far to move box along dir (+1 down, -1 up), in whole steps, until it clears every placed item.
export function nudge(box, placed, dir, gap = 2) {
  const hit = y => placed.some(b => Math.abs(box.x - b.x) < (box.w + b.w) / 2 + 4 && Math.abs(y - b.y) < (box.h + b.h) / 2 + 2);
  let d = 0; while (hit(box.y + dir * d)) d += box.h + gap;
  return d;
}

// Applies one task-list update ({items} | {advance} | {done:[n]} | {start:n}, 1-based) to plan in place.
export function applyPlan(plan, p) {
  if (p.items) plan.splice(0, plan.length, ...p.items.map(x => ({ c: x.c, s: x.s })));
  if (p.advance) {
    const i = plan.findIndex(x => x.s === 'in_progress'); if (i >= 0) plan[i].s = 'completed';
    const n = plan.findIndex((x, j) => j > i && x.s === 'pending'); if (n >= 0) plan[n].s = 'in_progress';
  }
  for (const n of p.done || []) if (plan[n - 1]) plan[n - 1].s = 'completed';
  if (p.start && plan[p.start - 1]) plan[p.start - 1].s = 'in_progress';
  return plan;
}

// ---------- "waiting on you" ----------
// Applies one hook event to a session's wait state st = { wait, ask, pre } in place. wait is null or
// { kind: 'permission' | 'question' | 'reply', tool, text, t, tid, agent }. Timed from event times, so a replayed log gives the same answer.
// A helper's steps (e.agent) never answer the lead's question or end-of-turn question, but a helper can be the one stuck on a prompt.
const NEEDS = /needs your permission to use (.+)$/i;
export function applyWait(st, e) {
  const w = st.wait, helper = !!e.agent;
  switch (e.ev) {
    case 'UserPromptSubmit': case 'SessionEnd': if (!helper) st.wait = st.ask = null; break;
    case 'PreToolUse':
      // a question first, so its own permission prompt landing just before it still reads as a question
      if (!helper && e.tool === 'AskUserQuestion') { st.pre = { tool: e.tool, sum: e.sum, t: e.t, tid: e.tid }; st.wait = { kind: 'question', tool: e.tool, text: e.sum, tid: e.tid, t: w?.tool === e.tool ? Math.min(w.t, e.t) : e.t }; break; }
      // hooks are separate processes, so a step's start can land just after its own permission prompt: that one keeps the wait
      // (15 s: the live log once had a start land 3 s after its prompt)
      if (w?.kind === 'permission' && w.tool === e.tool && !w.seen && e.t - w.t < 15e3) { w.seen = true; w.text ||= e.raw ? '' : e.sum; w.tid = e.tid; w.agent ??= e.agent; break; }
      // a raw command is not plain words: the row then just says "run a command"
      st.pre = { tool: e.tool, sum: e.raw ? '' : e.sum, t: e.t, tid: e.tid, agent: e.agent };
      if (helper) { if (w?.kind === 'permission' && w.agent === e.agent) st.wait = null; break; } // that helper moved on
      if (!w?.agent) st.wait = null; // any other step means Claude moved on (this also clears a denied prompt, which may log no "finished"); a helper's prompt stays
      if (/wrap_up$/.test(e.tool)) st.ask = e.ask || null;
      break;
    case 'PostToolUse': case 'PostToolUseFailure': // a helper's finished step clears a permission wait (the prompt may not say whose it was)
      if (w && w.tool === e.tool && (!w.tid || !e.tid || w.tid === e.tid) && (!helper || w.kind === 'permission')) st.wait = null;
      if (st.pre && e.tid && st.pre.tid === e.tid) st.pre = null; // a finished step can't be the one a later prompt is about
      break;
    case 'SubagentStop': if (w?.agent && w.agent === e.agent) st.wait = null; break; // that helper left (a denied prompt logs no finish)
    case 'Notification': {
      const m = NEEDS.exec(e.sum || ''), tool = m?.[1].trim(), pre = st.pre && st.pre.tool === tool && e.t - st.pre.t < 30e3 ? st.pre : null;
      if (e.nt === 'permission_prompt' || m) {
        if (w?.kind === 'question' && w.tool === tool) break; // the question's own prompt: keep the question and its start time
        if (w?.kind !== 'permission' || w.tool !== tool) st.wait = { kind: 'permission', tool, text: pre?.sum || '', t: e.t, seen: !!pre, tid: pre?.tid, agent: e.agent ?? pre?.agent }; // tid: only that step's finish clears it
      } // the idle reminder ("waiting for your input") is not a wait: it comes after every finished turn, asked or not
      break; }
    case 'Stop':
      if (w?.kind === 'permission' && w.agent) break; // a background helper is still stuck on a prompt after the lead's turn ends
      { const ask = st.ask || e.ask; st.wait = ask ? { kind: 'reply', text: ask, t: e.t } : null; st.ask = null; } break;
  }
  return st;
}
const OK_TO = { term: 'run a command', edit: 'change a file', files: 'read files', web: 'use the browser', meet: 'start a helper', board: 'update its plan', inbox: 'ask you something', tools: 'use a tool' };
// The wait in plain words, for the panel and the role card.
// short: for a row that already has a "Needs OK" / "Question" tag, so the words don't repeat it
export function waitWords(w, short = false) {
  if (!w) return '';
  if (w.kind === 'permission') { const what = OK_TO[stationFor(w.tool)], d = w.text ? ': ' + w.text : ''; return short ? what[0].toUpperCase() + what.slice(1) + d : `Needs your OK to ${what}${d}`; }
  const q = w.text?.trim(); // blank in private mode
  return short ? q || 'A question' : `Asked you: ${q || 'a question'}`;
}
