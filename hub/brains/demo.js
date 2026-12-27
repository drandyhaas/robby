/** Scripted replies, so everything but the thinking can be tried without an account. */
export class DemoBrain {
  constructor() { this.label = 'Demo'; this.note = 'Demo mode: replies are scripted. Install Claude Code or set ANTHROPIC_API_KEY for the real thing.'; this.i = 0; }
  async ask({ image }, { delta, doing }) {
    const lines = [
      '[happy] Hello from the hub! [oops] These lines are scripted, though. [curious] Give me a brain and I\'ll answer for real.',
      `${image ? '[surprised] A photo came through. That blink was the shutter.' : '[curious] No photo with that one, so my eyes must be off.'} [wink] Everything's wired up.`,
    ];
    const text = lines[this.i++ % lines.length];
    this.dead = false;
    doing('thinking', '');
    await wait(900);
    for (const bit of text.match(/.{1,8}/g)) { if (this.dead) return; delta(bit); await wait(25); }
  }
  stop() { this.dead = true; }
  close() {}
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
