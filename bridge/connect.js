#!/usr/bin/env node
// Lets Robby watch, and be used by, the Claude Code sessions people run at a terminal on this machine.
//
//   node bridge/connect.js http://localhost:4747 TOKEN            show what would change
//   node bridge/connect.js http://localhost:4747 TOKEN --write    add it to ~/.claude/settings.json
//   node bridge/connect.js --remove                          take it out again

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const flag = (f) => process.argv.includes(`--${f}`);
const [hub, token] = args;
const dir = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
const file = path.join(dir, 'settings.json');
const machine = os.hostname().split('.')[0];

// SessionStart can't use web hooks, so a session shows up at its first prompt instead.
const EVENTS = ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PermissionRequest', 'Notification', 'SubagentStart', 'PreCompact', 'Stop', 'StopFailure', 'SessionEnd'];

export function hooksFor(hubUrl, tok, name) {
  const hook = { type: 'http', url: `${hubUrl.replace(/\/$/, '')}/hook`, timeout: 2, headers: { Authorization: `Bearer ${tok}`, 'X-Robby-Machine': name } };
  return Object.fromEntries(EVENTS.map((e) => [e, [{ hooks: [hook] }]]));
}
/** Lets sessions use Robby's body and memory without asking each time. It covers his tools and nothing else. */
const RULE = 'mcp__robby';
const ours = (h) => h.type === 'http' && h.headers && 'X-Robby-Machine' in h.headers;

/** Remove earlier Robby hooks and leave everyone else's alone. */
export function without(settings) {
  const out = { ...settings, hooks: {} };
  for (const [ev, groups] of Object.entries(settings.hooks || {})) {
    const kept = groups.map((g) => ({ ...g, hooks: (g.hooks || []).filter((h) => !ours(h)) })).filter((g) => g.hooks.length);
    if (kept.length) out.hooks[ev] = kept;
  }
  if (!Object.keys(out.hooks).length) delete out.hooks;
  if (out.permissions && out.permissions.allow) {
    const allow = out.permissions.allow.filter((r) => r !== RULE);
    out.permissions = { ...out.permissions, allow };
    if (!allow.length) delete out.permissions.allow;
    if (!Object.keys(out.permissions).length) delete out.permissions;
  }
  return out;
}
export function withHooks(settings, hooks) {
  const out = without(settings);
  out.hooks = out.hooks || {};
  for (const [ev, groups] of Object.entries(hooks)) out.hooks[ev] = [...(out.hooks[ev] || []), ...groups];
  out.permissions = { ...out.permissions, allow: [...((out.permissions || {}).allow || []), RULE] };
  return out;
}

function save(settings) {
  fs.mkdirSync(dir, { recursive: true });
  const had = fs.existsSync(file);
  if (had) fs.copyFileSync(file, `${file}.before-robby`);
  fs.writeFileSync(file, `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  return had;
}

async function main() {
  let settings = {};
  if (fs.existsSync(file)) {
    try { settings = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { console.error(`${file} isn't valid JSON, so I left it alone. Fix it and run this again.`); process.exit(1); }
  }
  if (flag('remove')) {
    save(without(settings));
    console.log(`Removed Robby from ${file}. If you added the bridge, also run: claude mcp remove --scope user robby`);
    return;
  }
  if (!hub || !token) { console.error('Usage: node bridge/connect.js http://localhost:4747 TOKEN [--write]\nStart Robby with --connect and he prints this line, filled in.'); process.exit(1); }

  const hooks = hooksFor(hub, token, machine);
  const reach = await fetch(`${hub.replace(/\/$/, '')}/api/hello`, { headers: { authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(4000) }).then((r) => r.status).catch(() => 0);
  console.log(reach === 200 ? `Reached Robby at ${hub}.` : reach === 401 ? `Found Robby at ${hub}, but he refused the token.` : `Couldn't reach ${hub} yet. The settings will work once he's up.`);

  if (flag('write')) {
    const had = save(withHooks(settings, hooks));
    console.log(`\nStep 1 done: Robby will notice every Claude Code session on ${machine}.\n  (Changed ${file}${had ? '; the old copy is beside it as settings.json.before-robby' : ''})`);
  } else {
    console.log(`\nStep 1. Let Robby notice what sessions are doing. Run this again with --write to add these hooks to ${file}:\n`);
    console.log(JSON.stringify({ hooks: { Stop: hooks.Stop } }, null, 2).replace(token, `${token.slice(0, 4)}…`));
    console.log(`  ...and the same for ${EVENTS.length - 1} more events, plus permission to use Robby's own tools (${RULE}) without asking.`);
  }
  const bridge = path.join(path.dirname(fileURLToPath(import.meta.url)), 'bridge.js');
  console.log(`\nStep 2, optional. Let sessions speak and look through him, and let you talk to them:\n
  claude mcp add --scope user robby -e ROBBY_HUB=${hub} -e ROBBY_TOKEN=${token} -e ROBBY_MACHINE=${machine} -- node ${JSON.stringify(bridge)}

Then start sessions with:

  claude --dangerously-load-development-channels server:robby

That flag is how Claude Code runs a home-made channel while channels are in preview. Without it,
the session can still use him; what you say just waits for its next step.`);
}
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
