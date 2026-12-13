#!/usr/bin/env node
// bcdp-readonly-mcp.mjs -- a READ-ONLY MCP stdio entry for the browser half.
//
// WHY THIS EXISTS. The desktop plugin can drive a window but knows nothing about the page; the browser
// plugin knows the page but nothing about the desktop. The first cross-layer question either side ever
// asks is "what did the OTHER side just do?" -- and until now that question had no answer a process could
// get without a Cordis host, a subprocess service and a browser.
//
// WHAT IT DELIBERATELY IS NOT. It is not a second browser plugin: it exposes NO page action, no click, no
// navigate, nothing that writes. Everything below reads files the running plugin already writes. That is
// the whole reason the surface can be given to another process at all -- if this entry could act, every
// consumer of it would need the policy ladder, the approval seam and the audit that the plugin half owns.
// The test that pins this ("tools/list is the read-only set, verbatim") is the guard: adding a mutating
// tool here means it stops passing, which is the conversation worth having.
//
// TRANSPORT. Newline-delimited JSON-RPC over stdio -- the same wire the desktop plugin's server uses, for
// the same reason: a stray console.log is a protocol corruption you can see, not a mystery.
//
// ONE JSON MESSAGE PER LINE ON STDOUT. Diagnostics go to stderr. A tool failure is a tool result with
// isError, never a thrown protocol error: the caller branches on the text.
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';

const HERE = dirname(fileURLToPath(import.meta.url));
const PKG_ROOT = resolve(HERE, '..');
const SERVER_NAME = 'bcdp-readonly';
const PROTOCOL_VERSIONS = ['2025-06-18', '2024-11-05'];

/** Everything this server may read. Adding a path here is the read surface growing, so it is one list. */
export function stateFiles(env = process.env) {
  const home = env.USERPROFILE || env.HOME || homedir();
  const dsh = env.DSH_HOME || join(home, '.dsh');
  return {
    audit: join(dsh, 'cache', 'dsh-browser-cdp', 'panel-audit.log'),
    stats: join(dsh, 'bcdp-panel-stats.json'),
    buildLog: join(dsh, 'bcdp-panel-build.log'),
  };
}

function version() {
  try {
    const pkg = JSON.parse(readFileSync(join(PKG_ROOT, 'package.json'), 'utf8'));
    return { name: pkg.name, version: pkg.version };
  } catch {
    return { name: 'dsh-browser-cdp', version: 'unknown' };
  }
}

/** Last `limit` non-empty lines of a JSONL file, parsed when possible. */
export function tailJsonl(file, limit) {
  if (!existsSync(file)) return { ok: true, file, rows: [], missing: true };
  const lines = readFileSync(file, 'utf8').split('\n').filter((l) => l.trim() !== '');
  const slice = lines.slice(Math.max(0, lines.length - Math.max(1, Math.min(500, limit))));
  const rows = slice.map((line) => {
    try { return JSON.parse(line); } catch { return { unparsed: line.slice(0, 300) }; }
  });
  return { ok: true, file, rows, total: lines.length };
}

const TOOLS = [
  {
    name: 'bcdp_audit_tail',
    description:
      'Read the last N rows of the browser plugin\'s panel audit log (one JSON object per row: ts, tool, action, level, door, effect, reason). Read-only. When the file does not exist yet the answer says so instead of inventing rows.',
    inputSchema: {
      type: 'object',
      properties: {
        limit: { type: 'integer', minimum: 1, maximum: 500, default: 50, description: 'How many trailing rows to return.' },
      },
      additionalProperties: false,
    },
    run: (args) => tailJsonl(stateFiles().audit, Number(args?.limit ?? 50)),
  },
  {
    name: 'bcdp_panel_stats',
    description:
      'Read the browser panel\'s published stats JSON (frame timing, link kind, capture source) when the panel has written one. Read-only; an absent file is reported as `missing`, not as zeroes.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => {
      const file = stateFiles().stats;
      if (!existsSync(file)) return { ok: true, file, missing: true };
      try {
        return { ok: true, file, stats: JSON.parse(readFileSync(file, 'utf8')) };
      } catch (err) {
        return { ok: false, file, error: String(err?.message ?? err) };
      }
    },
  },
  {
    name: 'bcdp_version',
    description:
      'Report the browser plugin\'s package version and which of its state files exist. Read-only; this is the cheapest way for another layer to confirm it is talking to an installed plugin rather than a stale copy.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => {
      const files = stateFiles();
      return {
        ok: true,
        ...version(),
        files: Object.fromEntries(Object.entries(files).map(([k, f]) => [k, { path: f, exists: existsSync(f) }])),
      };
    },
  },
];

export const TOOL_NAMES = TOOLS.map((t) => t.name);

/** Write one JSON line. Nothing else may write to stdout. */
function reply(msg) {
  process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`);
}

function replyResult(id, result) {
  reply({ id, result });
}

function replyError(id, code, message) {
  reply({ id, error: { code, message } });
}

async function callTool(id, params) {
  const name = String(params?.name ?? '');
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) return replyError(id, -32602, `unknown tool '${name}' -- this server exposes: ${TOOL_NAMES.join(', ')}`);
  let out;
  try {
    out = await tool.run(params?.arguments ?? {});
  } catch (err) {
    out = { ok: false, error: String(err?.message ?? err) };
  }
  return replyResult(id, {
    content: [{ type: 'text', text: JSON.stringify(out, null, 2) }],
    structuredContent: out,
    isError: out?.ok === false,
  });
}

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', (line) => {
  const trimmed = line.trim();
  if (!trimmed) return;
  let msg;
  try { msg = JSON.parse(trimmed); } catch {
    replyError(null, -32700, 'Parse error: the line was not JSON');
    return;
  }
  const id = msg.id;
  if (msg.method === undefined) return; // a response, not a request: this server never sends requests
  if (id === undefined) return; // a notification: initialized/cancelled -- silent by protocol
  switch (msg.method) {
    case 'initialize': {
      const asked = String(msg.params?.protocolVersion ?? '');
      replyResult(id, {
        protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: SERVER_NAME, version: version().version },
        instructions:
          'Read-only views of the browser plugin\'s own state files. Nothing here can drive the page; use the plugin\'s tools for that.',
      });
      return;
    }
    case 'ping': return replyResult(id, {});
    case 'tools/list':
      return replyResult(id, {
        tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })),
      });
    case 'tools/call': return void callTool(id, msg.params);
    default:
      return replyError(id, -32601, `Method not found: ${msg.method} (this server implements initialize, ping, tools/list, tools/call)`);
  }
});
rl.on('close', () => { process.exitCode = 0; });
process.stdin.on('error', () => { process.exitCode = 0; });
