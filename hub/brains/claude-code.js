import { spawn } from 'node:child_process';
import os from 'node:os';
import readline from 'node:readline';
import { PERSONA } from '../../web/reply.js';
import { describeTool } from '../sessions.js';

/** One long-lived `claude -p` process that we stream turns through. Uses your Claude Code login. */
export class ClaudeCodeBrain {
  constructor({ model, tools }) {
    this.model = model; this.tools = tools; this.turn = null;
    this.label = 'Claude'; this.note = `Claude Code on this laptop${model ? `, ${model}` : ''}. ${tools ? `May use ${tools}.` : 'Conversation only, no tools.'}`;
  }

  start() {
    const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--include-partial-messages',
      '--system-prompt', PERSONA, '--tools', this.tools, '--strict-mcp-config', '--setting-sources', '']; // no hooks: the face must not watch itself
    if (this.tools) args.push('--allowedTools', this.tools);
    if (this.model) args.push('--model', this.model);
    if (this.session) args.push('--resume', this.session);
    this.proc = spawn('claude', args, { cwd: os.homedir(), stdio: ['pipe', 'pipe', 'pipe'], shell: false });
    let errs = '';
    this.proc.stderr.on('data', (d) => { errs = (errs + d).slice(-600); });
    this.proc.stdin.on('error', () => {});
    readline.createInterface({ input: this.proc.stdout }).on('line', (l) => { let e; try { e = JSON.parse(l); } catch (x) { return; } this.read(e); });
    const gone = (why) => { this.proc = null; if (this.turn) { const t = this.turn; this.turn = null; t.fail(new Error(why)); } };
    this.proc.on('error', (e) => gone(e.code === 'ENOENT' ? 'Claude Code isn\'t installed on this laptop.' : e.message));
    this.proc.on('exit', () => gone(errs.trim().split('\n').pop() || 'Claude Code stopped.'));
  }

  read(e) {
    if (e.session_id) this.session = e.session_id;
    const t = this.turn;
    if (!t) return;
    if (e.type === 'stream_event') {
      const s = e.event;
      if (s.type === 'content_block_delta' && s.delta.type === 'text_delta') { t.said = true; t.hooks.delta(s.delta.text); }
      if (s.type === 'message_start' && t.said) t.hooks.delta('\n');
    } else if (e.type === 'assistant') {
      for (const b of (e.message && e.message.content) || []) if (b.type === 'tool_use') t.hooks.doing('working', describeTool(b.name, b.input));
    } else if (e.type === 'user') t.hooks.doing('thinking', '');
    else if (e.type === 'result') {
      this.turn = null;
      if (e.is_error && !t.stopped) t.fail(new Error(String(e.result || (e.errors && e.errors[0]) || 'Claude Code hit a problem.')));
      else t.done();
    }
  }

  ask({ text, image }, hooks) {
    if (!this.proc) this.start();
    const content = [];
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } });
    content.push({ type: 'text', text });
    return new Promise((done, fail) => {
      const send = () => {
        this.turn = { hooks, done, fail };
        this.proc.stdin.write(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
      };
      // An interrupted turn takes a moment to wind down. Wait for it, so replies never mix.
      if (this.turn) { const old = this.turn; const next = () => { if (!this.proc) this.start(); send(); }; const d = old.done, f = old.fail; old.done = () => { d(); next(); }; old.fail = (e) => { f(e); next(); }; } else send();
    });
  }

  stop() {
    if (!this.turn || !this.proc) return;
    this.turn.stopped = true;
    this.turn.hooks = { delta() {}, doing() {} };
    this.proc.stdin.write(`${JSON.stringify({ type: 'control_request', request_id: `stop-${Date.now()}`, request: { subtype: 'interrupt' } })}\n`);
  }
  close() { if (this.proc) this.proc.kill(); }
}
