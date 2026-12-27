import { spawnSync } from 'node:child_process';
import { ApiBrain } from './api.js';
import { ClaudeCodeBrain } from './claude-code.js';
import { DemoBrain } from './demo.js';

/** Claude Code first (it runs on the plan you already have), then an API key, then the demo. */
export function pickBrain({ brain, model, tools }) {
  const key = process.env.ANTHROPIC_API_KEY;
  const name = typeof brain === 'string' ? brain : hasClaude() ? 'claude-code' : key ? 'api' : 'demo';
  if (name === 'claude-code') return new ClaudeCodeBrain({ model, tools: typeof tools === 'string' ? tools : '' });
  if (name === 'api') {
    if (!key) { console.error('The api brain needs ANTHROPIC_API_KEY set.'); process.exit(1); }
    return new ApiBrain({ key, model });
  }
  if (name === 'demo') return new DemoBrain();
  console.error(`No brain called "${name}". Use claude-code, api or demo.`);
  process.exit(1);
}
function hasClaude() { return spawnSync('claude', ['--version'], { stdio: 'ignore', shell: process.platform === 'win32' }).status === 0; }
