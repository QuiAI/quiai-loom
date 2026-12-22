import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { TelemetrySnapshot } from '@quiai/loom-protocol';
import { ShadowToolchainDaemon } from '../src/daemon/daemon.js';
import { IpcClient } from '../src/ipc/client.js';
import { createShadowMcpServer } from '../src/mcp/server.js';

test('IPC rejects disconnected and mismatched replies', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-ipc-client-'));
  const address = process.platform === 'win32'
    ? '\\\\.\\pipe\\' + path.basename(root)
    : path.join(root, 'client.sock');
  let reply = '{"ok":';
  const server = net.createServer(socket => socket.once('data', () => socket.end(reply)));
  try {
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(address, resolve));
    const client = new IpcClient(address);
    await assert.rejects(client.health(), /closed before a complete response/);
    reply = JSON.stringify({ id: 'unrelated', ok: true, result: {} }) + '\n';
    await assert.rejects(client.health(), /response ID mismatch/);
  } finally {
    if (server.listening) await new Promise<void>(resolve => server.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ShadowToolchainDaemon IPC health stays isolated from the host repository', async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'shadow-ipc-e2e-'));
  const hostRepo = path.join(tmpRoot, 'app');
  const cacheDir = path.join(tmpRoot, 'cache');
  fs.mkdirSync(hostRepo, { recursive: true });

  const daemon = new ShadowToolchainDaemon({ projectRoot: hostRepo, cacheBaseDir: cacheDir });
  await daemon.start();

  try {
    const client = new IpcClient(daemon.workspace.paths.socketPath);
    const health = await client.health();
    assert.equal(health.projectHash, daemon.workspace.paths.projectHash);
    assert.equal(health.scope, 'project');
    assert.equal(health.projectRoot, daemon.workspace.paths.projectRoot);
    // 确认宿主目录依然 0 污染
    assert.deepEqual(fs.readdirSync(hostRepo), []);
  } finally {
    await daemon.stop();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test('MCP stdio returns complete multiline todo records on request', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-mcp-todo-'));
  const host = path.join(root, 'host');
  fs.mkdirSync(host);
  const cache = path.join(root, 'cache');
  const daemon = new ShadowToolchainDaemon({ projectRoot: host, cacheBaseDir: cache });
  await daemon.start();
  const client = new Client({ name: 'qa', version: '1' });
  t.after(async () => {
    try { await client.close(); } finally {
      await daemon.stop();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  await client.connect(new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', fileURLToPath(new URL('../src/mcp/server.ts', import.meta.url)), '--project', host],
    env: { SHADOW_TOOLCHAIN_CACHE_DIR: cache },
  }));
  const listed = await client.listTools();
  assert.ok(listed.tools.some(tool => tool.name === 'get_telemetry'));
  assert.ok(!listed.tools.some(tool => tool.name === 'get_diagnostics'));
  assert.ok(!listed.tools.some(tool => tool.name === 'format_files'));
  const note = '中文 😀 "A" \\first\n\n' + 'second '.repeat(30).trim();
  const html = '<p>one</p><p>two</p>';
  const ipc = new IpcClient(daemon.workspace.paths.socketPath);
  await ipc.call('add_todo', { title: 'multiline', note, contentHtml: html });
  const result = await client.callTool({ name: 'list_todos', arguments: { includeDetails: true } });
  assert.equal(result.isError, undefined);
  const records = result.structuredContent as { todos: Array<{note: string; contentHtml: string}> };
  assert.equal(records.todos[0].note, note);
  assert.equal(records.todos[0].contentHtml, html);
  assert.deepEqual(JSON.parse((result.content as Array<{text: string}>)[0].text), records);
});

test('MCP telemetry matches daemon IPC snapshots', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-mcp-telemetry-'));
  const host = path.join(root, 'host');
  fs.mkdirSync(host);
  const cache = path.join(root, 'cache');
  const daemon = new ShadowToolchainDaemon({ projectRoot: host, cacheBaseDir: cache });
  const client = new Client({ name: 'qa', version: '1' });
  t.after(async () => {
    try { await client.close(); } finally {
      await daemon.stop();
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
  await daemon.start();
  const [frontend, backend] = InMemoryTransport.createLinkedPair();
  await createShadowMcpServer(host, 'codex', cache).connect(backend);
  await client.connect(frontend);

  const ipc = new IpcClient(daemon.workspace.paths.socketPath);
  await ipc.call('get_project_context', { caller: 'codex' });
  const snapshot = await ipc.call<TelemetrySnapshot>('get_telemetry', {});
  const result = await client.callTool({ name: 'get_telemetry' });
  assert.deepEqual(result.structuredContent, snapshot);
  assert.deepEqual(JSON.parse((result.content as Array<{ text: string }>)[0].text), snapshot);
  assert.ok(snapshot.totalCalls >= 1);
});
