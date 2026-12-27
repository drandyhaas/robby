// Other Claude Code sessions, the ones people run at a terminal. Robby can watch them, pass on
// what's said to him, or let one of them do his thinking for a while.
//
// Two ways in, and either works alone:
//   hooks  -> Claude Code tells us what it's doing. We can answer a hook with context,
//             so something said to the face reaches the session at its next step.
//   bridge -> a small program beside the session. It can push at any time, and gives the
//             session Robby's body and memories (see tools.js).

import path from 'node:path';

const QUIET_AFTER = 30 * 60e3;

export class Sessions {
  constructor(out) {
    this.out = out;
    this.all = new Map();     // session id -> session
    this.bridges = new Map(); // bridge id -> {client, cwd, machine, session}
    this.asks = new Map();    // approval id -> {ask, reply(behavior)}
    this.ignore = () => false; // Robby's own session reports its hooks too, if the user set them up
    setInterval(() => this.sweep(), 60e3).unref();
  }

  list() {
    return [...this.all.values()].map((s) => ({
      id: s.id, name: s.name, machine: s.machine, activity: s.activity, detail: s.detail, emotion: s.emotion, live: !!this.bridgeFor(s),
    }));
  }
  openAsks() { return [...this.asks.values()].map((a) => a.ask); }
  changed() { this.out.changed(this.list()); }

  get(id, cwd, machine) {
    let s = this.all.get(id);
    if (!s) {
      s = { id, cwd, machine, name: path.basename((cwd || '').replace(/\\/g, '/')) || 'session', activity: 'idle', detail: '', emotion: null, waiting: [], seen: Date.now() };
      this.all.set(id, s);
    }
    s.seen = Date.now();
    return s;
  }
  sweep() {
    let gone = false;
    for (const [id, s] of this.all) if (Date.now() - s.seen > QUIET_AFTER && !this.bridgeFor(s)) { this.all.delete(id); gone = true; }
    if (gone) this.changed();
  }

  // ---------------------------------------------------------------- hooks

  hook(ev, machine) {
    if (!ev || !ev.session_id || this.ignore(ev.session_id)) return null;
    if (ev.hook_event_name === 'SessionEnd') {
      this.all.delete(ev.session_id); this.changed(); return null;
    }
    const s = this.get(ev.session_id, ev.cwd, machine);
    const seen = readHook(ev);
    if (seen) {
      Object.assign(s, { activity: seen.activity, detail: seen.detail || '', emotion: seen.emotion || null });
      this.changed();
      // A session that already spoke for itself this turn doesn't need its last line read out too.
      if (seen.say && !s.spoke) this.out.news({ kind: seen.kind, text: seen.say, emotion: seen.emotion, from: s.name, session: s.id });
    }
    if (ev.hook_event_name === 'UserPromptSubmit' || ev.hook_event_name === 'Stop') s.spoke = false;
    // Moving on means any approval we were showing has been settled at the terminal.
    if (['PostToolUse', 'PostToolUseFailure', 'Stop', 'UserPromptSubmit'].includes(ev.hook_event_name)) this.closeAsks(s);
    return this.deliver(s, ev);
  }

  /** Hand over anything the person said, in whatever form this event can carry. */
  deliver(s, ev) {
    if (!s.waiting.length) return null;
    const name = ev.hook_event_name;
    if (ev.agent_id) return null; // a helper's step, not the main conversation
    const text = frame(s.waiting);
    if (name === 'Stop') { s.waiting = []; s.activity = 'thinking'; s.detail = 'Heard you'; this.changed(); return { decision: 'block', reason: text }; }
    if (['PostToolUse', 'PostToolUseFailure', 'UserPromptSubmit'].includes(name)) { s.waiting = []; return { hookSpecificOutput: { hookEventName: name, additionalContext: text } }; }
    return null;
  }

  relay(id, text, note) {
    const s = this.all.get(id);
    if (!s) throw Object.assign(new Error('That session has gone.'), { status: 404 });
    const b = this.bridgeFor(s);
    if (b && b.channel) { b.client.send({ type: 'heard', text: note ? `${note}\n\n${text}` : text }); return { relayed: true, note: `Told ${s.name}` }; }
    s.waiting.push(text);
    return { relayed: true, note: s.activity === 'idle' ? `${s.name} is resting. It'll hear you when it next runs` : `${s.name} will hear that at its next step` };
  }

  // ---------------------------------------------------------------- bridge

  attach({ cwd, session, machine, id }, client) {
    const b = { id, client, cwd, machine, session, channel: true };
    this.bridges.set(id, b);
    if (session || !this.sessionFor(b)) this.get(session || `bridge:${id}`, cwd, machine);
    client.onclose = () => {
      if (this.bridges.get(id) === b) this.bridges.delete(id);
      for (const key of [...this.asks.keys()]) if (key.startsWith(`${id}:`)) this.drop(key);
      this.all.delete(`bridge:${id}`); this.changed();
    };
    this.changed();
  }
  /** By session id, or by folder once that id is gone: /clear gives a session a new id but keeps its bridge. */
  bridgeFor(s) {
    const all = [...this.bridges.values()];
    return all.find((b) => b.session === s.id || `bridge:${b.id}` === s.id) || all.find((b) => !this.all.has(b.session) && b.cwd === s.cwd && b.machine === s.machine);
  }
  sessionFor(b) { return b && [...this.all.values()].find((s) => this.bridgeFor(s) === b); }

  /** Who is calling a tool, by the bridge it came through. */
  from(id) { const s = this.sessionFor(this.bridges.get(id)); return s ? { id: s.id, name: s.name, spoke: () => { s.spoke = true; } } : { id: '', name: 'A session', spoke() {} }; }

  /** A terminal session wants permission. The terminal shows the same question; first answer wins. */
  ask(id, { request_id, tool_name, description, input_preview }) {
    const b = this.bridges.get(id), s = this.sessionFor(b);
    if (!b) return;
    this.pose({ id: `${id}:${request_id}`, session: s ? s.id : '', name: s ? s.name : 'A session', tool: tool_name, description, preview: input_preview },
      (behavior) => {
        b.client.send({ type: 'verdict', request_id, behavior });
        if (s) { s.activity = behavior === 'allow' ? 'working' : 'thinking'; s.detail = ''; this.changed(); }
      });
  }
  /** Put any question to the people in the room. */
  pose(ask, reply) { this.asks.set(ask.id, { ask, reply }); this.out.permission(ask); }
  drop(id) { if (this.asks.delete(id)) this.out.permissionClosed(id); }
  answer({ id, behavior }) {
    const a = this.asks.get(id);
    if (!a) return { ok: false };
    this.drop(id); a.reply(behavior === 'allow' ? 'allow' : 'deny');
    return { ok: true };
  }
  closeAsks(s) { for (const [key, a] of this.asks) if (a.ask.session === s.id) this.drop(key); }
}

function frame(lines) {
  return `The user said this out loud to Robby, their little robot, while you were working. It came through speech recognition, so expect mishearings:\n${lines.map((l) => `"${l}"`).join('\n')}\nTake it into account and carry on.`;
}

// ---------------------------------------------------------------- reading a hook

const file = (i) => path.basename(String((i && (i.file_path || i.path || i.notebook_path)) || '').replace(/\\/g, '/'));
const short = (t, n = 60) => { const s = String(t || '').replace(/\s+/g, ' ').trim(); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };

export function describeTool(name, input = {}) {
  switch (name) {
    case 'Read': return `Reading ${file(input) || 'a file'}`;
    case 'Write': return `Writing ${file(input) || 'a file'}`;
    case 'Edit': case 'NotebookEdit': return `Editing ${file(input) || 'a file'}`;
    case 'Bash': case 'PowerShell': return short(input.description) || 'Running a command';
    case 'Grep': case 'Glob': return 'Searching the code';
    case 'WebFetch': case 'WebSearch': return 'Looking on the web';
    case 'Agent': case 'Task': return short(input.description ? `Asking a helper: ${input.description}` : 'Asking a helper');
    case 'AskUserQuestion': return 'Has a question for you';
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name || '');
  return mcp ? `Using ${mcp[1].replace(/[_-]+/g, ' ')}` : `Using ${name}`;
}

/** One hook event in, what the face should show out. Null means nothing changed. */
export function readHook(ev) {
  const inHelper = !!ev.agent_id;
  switch (ev.hook_event_name) {
    case 'UserPromptSubmit': return { activity: 'thinking', emotion: 'curious' };
    case 'PreToolUse':
      if (/^mcp__robby__/.test(ev.tool_name)) return null;
      if (ev.tool_name === 'AskUserQuestion') return { activity: 'waiting', emotion: 'curious', detail: describeTool(ev.tool_name) };
      return { activity: 'working', emotion: 'focused', detail: describeTool(ev.tool_name, ev.tool_input) };
    case 'PostToolUse': return inHelper ? null : { activity: 'thinking', emotion: 'neutral' };
    case 'PostToolUseFailure': return ev.is_interrupt ? { activity: 'idle', emotion: 'surprised' } : { activity: 'thinking', emotion: 'oops', detail: 'That didn\'t work' };
    case 'PermissionRequest': return { activity: 'waiting', emotion: 'curious', detail: `Needs your OK: ${short(describeTool(ev.tool_name, ev.tool_input), 50)}` };
    case 'Notification':
      if (ev.notification_type === 'permission_prompt') return { activity: 'waiting', emotion: 'curious', detail: short(ev.message) };
      if (ev.notification_type === 'idle_prompt') return { activity: 'idle', emotion: 'neutral' };
      return null;
    case 'SubagentStart': return { activity: 'working', emotion: 'focused', detail: 'A helper is on it' };
    case 'PreCompact': return { activity: 'thinking', emotion: 'focused', detail: 'Tidying up its memory' };
    case 'Stop': return { activity: 'idle', emotion: 'happy', kind: 'done', say: headline(ev.last_assistant_message) };
    case 'StopFailure': return { activity: 'idle', emotion: 'worried', detail: `Stopped: ${String(ev.error || 'unknown').replace(/_/g, ' ')}`, kind: 'trouble', say: 'I ran into a problem and had to stop.' };
    default: return null;
  }
}

/** The first sentence or two of a written answer, cleaned up for speaking. */
export function headline(text, max = 240) {
  const clean = String(text || '')
    .replace(/```[\s\S]*?```/g, ' ').replace(/^\s*\|.*$/gm, ' ').replace(/^#+\s.*$/gm, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/https?:\/\/\S+/g, 'a link').replace(/[*_`>]+/g, '')
    .replace(/^\s*[-•]\s+/gm, '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  const parts = clean.match(/.+?[.!?]+(?=\s|$)|.+$/g) || [clean];
  let out = '';
  for (const p of parts.slice(0, 2)) { if (out && (out + p).length > max) break; out += p; }
  return out.length > max ? `${out.slice(0, max).replace(/\s+\S*$/, '')}…` : out.trim();
}
