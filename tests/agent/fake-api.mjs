// A stand-in for Anthropic's API on 127.0.0.1, so Lumen's tests can drive the real `claude`
// without an account, a cost or the internet. It plays a script: the n-th answer of a
// conversation is `script[n]`, a list of content blocks, or `{ "error": 401 }`. `{{plan}}` in it
// becomes the plan file that Claude Code names in its request.
//
// node tests/agent/fake-api.mjs <script.json> [log.jsonl]   → prints the port it listens on
import { appendFileSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';

const [, , scriptPath, logPath] = process.argv;
const script = JSON.parse(readFileSync(scriptPath, 'utf8'));
const log = (entry) => logPath && appendFileSync(logPath, `${JSON.stringify(entry)}\n`);

const usage = { input_tokens: 1200, output_tokens: 40, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

/** The answer to a request: the next step of the script, or a short text for side requests. */
function answer(body) {
  const main = (body.tools ?? []).some((t) => t.name === 'Edit' || t.name === 'Read');
  if (!main) return [{ type: 'text', text: 'ok' }];
  const step = body.messages.filter((m) => m.role === 'assistant').length;
  const plan = /[^"\s`]*\/plans\/[\w-]+\.md/.exec(JSON.stringify(body))?.[0] ?? '';
  const next = script[step] ?? [{ type: 'text', text: 'Done.' }];
  return JSON.parse(JSON.stringify(next).replaceAll('{{plan}}', plan));
}

function* events(body, content) {
  const id = `msg_${Math.random().toString(36).slice(2)}`;
  const stop = content.some((b) => b.type === 'tool_use') ? 'tool_use' : 'end_turn';
  const message = { id, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage };
  yield { type: 'message_start', message };
  for (const [index, block] of content.entries()) {
    if (block.type === 'text') {
      yield { type: 'content_block_start', index, content_block: { type: 'text', text: '' } };
      for (const text of block.text.match(/[\s\S]{1,12}/g) ?? []) {
        yield { type: 'content_block_delta', index, delta: { type: 'text_delta', text } };
      }
    } else {
      yield { type: 'content_block_start', index, content_block: { ...block, id: `toolu_${id.slice(4)}${index}`, input: {} } };
      yield { type: 'content_block_delta', index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(block.input) } };
    }
    yield { type: 'content_block_stop', index };
  }
  yield { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 40 } };
  yield { type: 'message_stop' };
}

const server = createServer((req, res) => {
  let raw = '';
  req.on('data', (part) => (raw += part));
  req.on('end', () => {
    const path = req.url.split('?')[0];
    const body = raw.startsWith('{') ? JSON.parse(raw) : {};
    log({ method: req.method, path, model: body.model, tools: (body.tools ?? []).map((t) => t.name), system: body.system, messages: body.messages });
    const json = (status, value) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(value));
    };
    if (path === '/v1/messages/count_tokens') return json(200, { input_tokens: 1200 });
    if (path !== '/v1/messages') return json(404, { type: 'error', error: { type: 'not_found_error', message: path } });
    const content = answer(body);
    if (content.error) return json(content.error, { type: 'error', error: { type: 'api_error', message: 'Scripted error' } });
    const all = [...events(body, content)];
    if (body.stream) {
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      for (const e of all) res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`);
      return res.end();
    }
    json(200, { ...all[0].message, content, stop_reason: 'end_turn' });
  });
});
server.listen(0, '127.0.0.1', () => console.log(server.address().port));
