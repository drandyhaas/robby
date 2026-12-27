import { PERSONA } from '../../web/reply.js';

/** Straight to the Claude API. Fastest to start talking; billed to your API key. */
export class ApiBrain {
  constructor({ key, model }) {
    this.key = key; this.model = model || 'claude-sonnet-5-6'; this.history = [];
    this.base = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/$/, '');
    this.label = 'Claude'; this.note = `Claude API, ${this.model}. Billed to your API key.`;
  }

  async ask({ text, image }, { delta }) {
    const content = [];
    if (image) content.push({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: image } });
    content.push({ type: 'text', text });
    this.abort = new AbortController();
    const res = await fetch(`${this.base}/v1/messages`, {
      method: 'POST', signal: this.abort.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': this.key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model: this.model, max_tokens: 1500, stream: true, system: PERSONA, messages: [...this.history, { role: 'user', content }] }),
    });
    if (!res.ok) { const e = await res.json().catch(() => ({})); throw new Error((e.error && e.error.message) || `The API answered ${res.status}.`); }
    let reply = '', buf = '';
    const dec = new TextDecoder();
    for await (const chunk of res.body) {
      buf += dec.decode(chunk, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const e = JSON.parse(line.slice(5));
        if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') { reply += e.delta.text; delta(e.delta.text); }
        if (e.type === 'error') throw new Error(e.error.message);
      }
    }
    // Keep the words, not the photo: old frames cost tokens on every later turn.
    this.history.push({ role: 'user', content: image ? `${text}\n(You saw a webcam photo here.)` : text }, { role: 'assistant', content: reply || '[neutral] Hm.' });
    this.history = this.history.slice(-40);
  }
  stop() { if (this.abort) this.abort.abort(); }
  close() { this.stop(); }
}
