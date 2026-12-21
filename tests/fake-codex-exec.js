#!/usr/bin/env node
// Stand-in for `codex exec --json` in tests (never the real Codex). Logs its arguments to <CC_HOME>/codex-exec-args.log
// (or the folder of CC_FAKE_EXEC_LOG) and prints JSON lines like codex-cli 0.179 in exec mode:
//   thread.started, turn.started, one search_papers MCP call, an agent message, turn.completed.
// The prompt (the last argument) chooses the run:
//   - "fail": the tool call fails, then turn.failed, exit 1
//   - "error": an error line on stdout and a message on stderr, exit 1
//   - "wait": stops after turn.started and waits until it is killed
// `exec ... resume <id> -- <prompt>` keeps the session id <id>.
'use strict';
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const log = process.env.CC_FAKE_EXEC_LOG || path.join(process.env.CC_HOME || process.cwd(), 'codex-exec-args.log');
fs.appendFileSync(log, JSON.stringify(args) + '\n');
const at = args.indexOf('exec');
if (at < 0) { console.error('fake-codex-exec: not an exec call'); process.exit(2); }
const after = args.slice(at + 1);
const r = after.indexOf('resume');
const sid = r >= 0 ? after[r + 1] : crypto.randomUUID();
const prompt = args.includes('--') ? args[args.lastIndexOf('--') + 1] || '' : '';
const out = (/** @type {any} */ o) => process.stdout.write(JSON.stringify(o) + '\n');

out({ type: 'thread.started', thread_id: sid });
out({ type: 'turn.started' });
if (/wait/.test(prompt)) {
  setInterval(() => {}, 1000);
} else if (/error/.test(prompt)) {
  out({ type: 'error', message: 'Not signed in. Run codex login.' });
  process.stderr.write('fatal: not signed in\n');
  process.exitCode = 1;
} else {
  const call = { id: 'item_1', type: 'mcp_tool_call', server: 'helmio', tool: 'search_papers', arguments: { query: 'low-rank adaptation' }, result: null, error: null, status: 'in_progress' };
  out({ type: 'item.started', item: call });
  out({ type: 'item.completed', item: { id: 'item_0', type: 'reasoning', text: 'Thinking.' } });
  if (/fail/.test(prompt)) {
    out({ type: 'item.completed', item: { ...call, status: 'failed', error: { message: 'Paper search failed.' } } });
    out({ type: 'turn.failed', error: { message: 'The model stopped.' } });
    process.exitCode = 1;
  } else {
    out({ type: 'item.completed', item: { ...call, status: 'completed', result: { content: [] } } });
    out({ type: 'item.completed', item: { id: 'item_2', type: 'agent_message', text: `Done: ${prompt}` } });
    out({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } });
  }
}
