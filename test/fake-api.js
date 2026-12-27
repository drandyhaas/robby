// A stand-in for the Claude API, so the real Claude Code can be driven in tests with no account.
// Scripted by the last user message: "RUN: cmd" makes Claude call Bash, 'CALL: tool {"json"}' makes it
// call that tool, and anything else gets a sentence.
import http from 'node:http';

export function fakeApi(port = 0) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (!req.url.startsWith('/v1/messages') || req.url.includes('count_tokens')) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ input_tokens: 1, data: [] })); }
      const b = JSON.parse(raw || '{}'); seen.push(b);
      const flat = (m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text || (c.type === 'tool_result' ? 'TOOL_RESULT' : c.type)).join('\n'));
      const users = b.messages.filter((m) => m.role === 'user');
      const last = users.length ? flat(users[users.length - 1]) : '';
      const call = /CALL: (\w+) (\{.*\})/.exec(last), run = /RUN: (.+)/.exec(last);
      const image = JSON.stringify(b.messages[b.messages.length - 1] || '').includes('"image"');
      const use = call ? { name: call[1], input: JSON.parse(call[2]) } : run ? { name: 'Bash', input: { command: run[1], description: 'Running the tests' } } : null;
      const canRun = use && !last.includes('TOOL_RESULT') && (b.tools || []).some((t) => t.name === use.name);
      const heard = /said this out loud[^"]*"([^"]+)"/s.exec(last);
      const text = heard ? `Heard you: ${heard[1]}.` : `[happy] All done here. ${image ? '[surprised] I saw a photo.' : '[curious] No photo.'}`;
      const send = (t, d) => res.write(`event: ${t}\ndata: ${JSON.stringify({ type: t, ...d })}\n\n`);
      if (!b.stream) { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ id: 'm', type: 'message', role: 'assistant', model: b.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', usage: { input_tokens: 1, output_tokens: 1 } })); }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      send('message_start', { message: { id: `m${seen.length}`, type: 'message', role: 'assistant', model: b.model, content: [], stop_reason: null, usage: { input_tokens: 1, output_tokens: 1 } } });
      if (canRun) {
        send('content_block_start', { index: 0, content_block: { type: 'tool_use', id: `toolu_${seen.length}`, name: use.name, input: {} } });
        send('content_block_delta', { index: 0, delta: { type: 'input_json_delta', partial_json: JSON.stringify(use.input) } });
      } else {
        send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        for (const bit of text.match(/.{1,7}/g)) send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: bit } });
      }
      send('content_block_stop', { index: 0 });
      send('message_delta', { delta: { stop_reason: canRun ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 5 } });
      send('message_stop', {});
      return res.end();
    });
  });
  return new Promise((done) => server.listen(port, '127.0.0.1', () => done({ server, seen, url: `http://127.0.0.1:${server.address().port}` })));
}
