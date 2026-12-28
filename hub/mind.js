// Robby's mind: one Claude Code session that this program starts and keeps, with all its usual powers.
// It runs on this computer, or on another over ssh. Either way his memories stay here.

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import readline from 'node:readline';
import { persona } from '../web/persona.js';
import { describeTool } from './sessions.js';

/** What he may do when nobody has asked him to: look and learn, never change anything. */
const LOOKING = /^(Read|Glob|Grep|LS|NotebookRead|WebSearch|WebFetch|ToolSearch|TodoWrite|Task(Create|Update|List|Get)|(List|Read)McpResource\w*|mcp__robby__\w+)$/;
export const harmless = (tool) => LOOKING.test(tool || '');
const quote = (s) => `'${String(s).replace(/'/g, "'\\''")}'`;

export class ClaudeCodeMind {
  /** Quick enough to talk with, and clever enough to be worth talking to. */
  constructor({ port, token, memory, on, model = 'claude-sonnet-5-6', effort = 'medium', mode, folder, host }) {
    Object.assign(this, { port, token, memory, on, model, effort, mode, folder, host });
    this.asked = false; this.busy = false;
    this.name = host ? `Claude Code on ${host}` : 'Claude Code on this computer';
    this.note = `${this.name}, in ${folder || 'its home folder'}, using ${model} at ${effort} effort`;
  }

  start() {
    // Over ssh, the far end reaches back to this program through the same connection.
    const port = this.host ? crypto.randomInt(41000, 60000) : this.port;
    const url = `http://localhost:${port}`;
    const headers = { Authorization: `Bearer ${this.token}`, 'X-Robby-Role': 'mind' };
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--append-system-prompt', persona({ folder: this.folder || 'your home folder', self: this.memory.self() }),
      '--mcp-config', JSON.stringify({ mcpServers: { robby: { type: 'http', url: `${url}/mcp`, headers, alwaysLoad: true } } }), // his body and memory, at hand from the first word
      '--permission-prompt-tool', 'mcp__robby__approve',
      '--allowedTools', 'WebSearch,mcp__robby__express,mcp__robby__look,mcp__robby__listen,mcp__robby__manners,mcp__robby__remember,mcp__robby__recall,mcp__robby__revise,mcp__robby__forget',
      '--disallowedTools', 'AskUserQuestion',
      // Checked before every tool, whatever the permission mode. If the check can't be made, the tool doesn't run.
      '--settings', JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'http', url: `${url}/may`, headers, timeout: 10, onFailure: 'block' }] }] } })];
    args.push('--model', this.model, '--effort', this.effort);
    if (this.mode) args.push('--permission-mode', this.mode);
    if (this.session) args.push('--resume', this.session); else args.push('--session-id', (this.session = crypto.randomUUID()));

    const far = `${this.folder ? `cd ${quote(this.folder)} && ` : ''}exec "$SHELL" -lc ${quote(['exec claude', ...args.map(quote)].join(' '))}`;
    this.proc = this.host
      ? spawn('ssh', ['-T', '-o', 'BatchMode=yes', '-o', 'ExitOnForwardFailure=yes', '-o', 'ServerAliveInterval=30', '-R', `${port}:localhost:${this.port}`, this.host, far], { stdio: 'pipe' })
      : spawn('claude', args, { cwd: this.folder, stdio: 'pipe' });

    let errs = '';
    this.proc.stderr.on('data', (d) => { errs = (errs + d).slice(-800); });
    this.proc.stdin.on('error', () => {});
    readline.createInterface({ input: this.proc.stdout }).on('line', (l) => { let e; try { e = JSON.parse(l); } catch (x) { return; } this.read(e); });
    const me = this.proc;
    const gone = (why) => { if (this.proc !== me) return; this.proc = null; if (this.busy) { this.busy = false; this.asked = false; this.on({ type: 'failed', message: why }); } };
    this.proc.on('error', (e) => gone(e.code === 'ENOENT' ? (this.host ? 'This computer has no ssh.' : 'Claude Code isn\'t installed on this computer.') : e.message));
    this.proc.on('exit', () => gone(errs.trim().split('\n').pop() || 'Claude Code stopped.'));
  }

  read(e) {
    if (e.type === 'system' && e.subtype === 'init' && e.session_id) this.session = e.session_id;
    const helper = !!e.parent_tool_use_id; // a subagent's words aren't his to say
    if (e.type === 'stream_event' && !helper) {
      const s = e.event;
      if (s.type === 'message_start') { this.busy = true; this.on({ type: 'doing', activity: 'thinking' }); if (this.said) this.on({ type: 'text', text: '\n' }); }
      if (s.type === 'content_block_delta' && s.delta.type === 'text_delta') { this.said = true; this.on({ type: 'text', text: s.delta.text }); }
    } else if (e.type === 'assistant') {
      for (const b of (e.message && e.message.content) || []) if (b.type === 'tool_use' && !/^mcp__robby__/.test(b.name)) this.on({ type: 'doing', activity: 'working', detail: describeTool(b.name, b.input) });
    } else if (e.type === 'result') {
      this.busy = false; this.asked = false; this.said = false;
      if (e.is_error && !this.stopped) this.on({ type: 'failed', message: String(e.result || (e.errors && e.errors[0]) || 'Claude Code hit a problem.') });
      else this.on({ type: 'rest' });
      this.stopped = false;
    }
  }

  /** Claude Code takes a message at any time. Mid-task, it reads it at the next step and carries on. */
  tell({ text, note, image, how }) {
    if (!this.proc) this.start();
    if (how === 'reply') this.asked = true;
    this.busy = true;
    const content = [];
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } });
    content.push({ type: 'text', text: `${note || ''}\n\n${text || '(No one has said anything.)'}`.trim() });
    this.proc.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  }

  /** The check before each tool. */
  may(tool) {
    if (this.asked || harmless(tool)) return {};
    return { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Nobody asked you to do this. On your own you can look, read, search and remember. If you think it\'s worth doing, ask someone first.' } };
  }

  stop() {
    if (!this.proc || !this.busy) return;
    this.stopped = true;
    this.proc.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: `stop-${Date.now()}`, request: { subtype: 'interrupt' } })}\n`);
  }
  close() { if (this.proc) this.proc.kill(); }
  /** Start over with the next message, after signing in. */
  fresh() { const old = this.proc; this.proc = null; this.session = null; this.busy = false; this.asked = false; if (old) old.kill(); }
}

/** Scripted, so the body can be tried without an account. */
export class DemoMind {
  constructor({ on }) { this.on = on; this.i = 0; this.name = 'Demo'; this.note = 'Demo: replies are scripted. Install Claude Code for the real thing.'; }
  may() { return {}; }
  async tell({ image, how }) {
    const run = (this.run = {});
    const lines = [
      '[happy] Hello! [oops] These lines are scripted, though. [curious] Give me Claude Code and I\'ll answer for real.',
      `${image ? '[surprised] A photo came through. That blink was me looking.' : '[curious] No photo with that one, so my eyes must be off.'} [wink] Everything's wired up.`,
    ];
    const text = how === 'reply' ? lines[this.i++ % lines.length] : '[curious] [quiet]';
    this.on({ type: 'doing', activity: 'thinking' });
    await wait(900);
    for (const bit of text.match(/.{1,8}/g)) { if (this.run !== run) return; this.on({ type: 'text', text: bit }); await wait(25); }
    this.on({ type: 'rest' });
  }
  stop() { this.run = null; }
  close() {}
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
