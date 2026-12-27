import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { parse as parseToml } from 'smol-toml';
import { parse as parseYaml } from 'yaml';
import { parse as parseJsonc } from 'jsonc-parser';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { clientIdentity } from '../src/mcp/caller.js';
import { editConfig } from '../../plugins/ai-harness/src/harness-config.js';

test('MCP handshake identifies known clients without attributing arbitrary client names', () => {
  for (const name of ['codex', 'Codex CLI', 'codex-mcp-client', 'codex_cli_rs', 'codex-app-server']) {
    assert.equal(clientIdentity(name), 'codex');
  }
  assert.equal(clientIdentity('Claude Code'), 'claude-code');
  assert.equal(clientIdentity('Google Antigravity'), 'antigravity');
  assert.equal(clientIdentity('third-party-codex-helper'), undefined);
  assert.equal(clientIdentity('desktop'), undefined);
});

test('managed file edits preserve user settings and stop at collisions', () => {
  const mcp = { command: 'node', args: ['managed.js'] };
  for (const [format, original] of [['json','{\n // keep\n "mcpServers": {"other": {}}\n}'], ['toml','# keep\n[user]\nname = "me"\n'],
    ['dsh','# keep\n- id: personal\n  disabled: false\n']] as const) {
    const desired = format === 'dsh' ? { mcp: { insert: [{ id: 'quiteer-loom', config: { serverName: 'loom' } }] } } : { mcp };
    const first = editConfig(format, original, {}, desired);
    assert.deepEqual(first.conflicts, []);
    assert.equal(editConfig(format, first.text, first.claims, desired).text, first.text);
    const off = editConfig(format, first.text, first.claims, {});
    assert.match(off.text, /keep/);
    const decode = (text: string) => format === 'dsh' ? parseYaml(text) : format === 'json' ? parseJsonc(text) : parseToml(text);
    assert.deepEqual(decode(off.text), decode(original));
  }
  const existing = '{"mcpServers":{"shadow-toolchain":{"command":"mine"}}}';
  assert.equal(editConfig('json', existing, {}, { mcp }).text, existing);
  assert.throws(() => editConfig('json', '{bad', {}, { mcp }));
  assert.throws(() => editConfig('toml', '[[', {}, { mcp }));
});

test('startup installs six clients, off survives another startup, and an open MCP session detaches and reattaches', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-attach-'));
  const client = new Client({ name:'hotplug-test', version:'1' });
  const stale = new Client({ name: 'other-workspace', version: '1' });
  let stopDaemon: (() => Promise<unknown>) | undefined;
  t.after(async () => {
    try {
      await Promise.all([client.close(), stale.close(), stopDaemon?.()]);
    } finally {
      fs.rmSync(home, { recursive: true, force: true });
    }
  });
  for (const dir of ['.codex','.claude','.cursor','.gemini','.dsh','.workbuddy','project','other']) fs.mkdirSync(path.join(home,dir));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home,'.codex'),
    DSH_HOME: path.join(home,'.dsh'), CLAUDE_CONFIG_DIR: path.join(home,'.claude'), SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home,'cache') } as Record<string,string>;
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const root = path.join(home, 'project');
  const exec = promisify(execFile);
  const plugin = async (...args: string[]) => JSON.parse((await exec(process.execPath,
    [script, 'plugin', ...args, '--project', root, '--json'], { env })).stdout);
  stopDaemon = () => exec(process.execPath, [script, 'stop', '--project', root], { env }).catch(() => {});
  const run = async (action: string, project = 'project', ...extra: string[]) => JSON.parse((await promisify(execFile)(process.execPath,
    [script, 'harness', action, '--project', path.join(home,project), '--sidecar', process.execPath, ...extra], { env })).stdout);
  const buddy = path.join(home, '.workbuddy', 'mcp.json');
  const original = { mcpServers: { personal: { command: 'other' } }, theme: 'dark' };
  fs.writeFileSync(buddy, JSON.stringify(original));
  assert.equal((await run('sync')).agents.length, 6);
  const installed = JSON.parse(fs.readFileSync(buddy, 'utf8'));
  assert.equal(installed.mcpServers['shadow-toolchain'].args.at(-1), 'workbuddy');
  const agyHooks = JSON.parse(fs.readFileSync(path.join(home, '.gemini/config/hooks.json'), 'utf8'));
  assert.equal(agyHooks.hooks, undefined);
  const managedHooks = agyHooks['quiteer-loom'];
  assert.equal(managedHooks.SessionStart.length, 1);
  assert.equal(managedHooks.SessionStart[0].type, 'command');
  assert.match(managedHooks.SessionStart[0].command, /bootstrap --agent antigravity --loom-managed/);
  assert.match(managedHooks.PreToolUse[0].matcher, /run_command/);
  assert.match(managedHooks.PreToolUse[0].matcher, /edit_file/);
  assert.equal(managedHooks.PostToolUse, undefined);
  assert.equal(managedHooks.UserPromptSubmit, undefined);
  assert.deepEqual(installed.mcpServers.personal, original.mcpServers.personal);
  assert.deepEqual(fs.readdirSync(path.dirname(buddy)).filter(file => file.endsWith('hooks.json')), []);
  const cursor = path.join(home,'.cursor','mcp.json');
  const state = path.join(home, '.config/quiteer-loom/harness/state.json');
  const before = [state, cursor].map(file => fs.readFileSync(file));
  for (const target of ['missing', '.cursor/mcp.json']) {
    await assert.rejects(run('sync', target), /项目目录无效/);
    assert.deepEqual([state, cursor].map(file => fs.readFileSync(file)), before);
  }
  const config = JSON.parse(fs.readFileSync(cursor,'utf8'));
  const command = config.mcpServers['shadow-toolchain'];
  config.mcpServers.personal = { command: 'other' };
  fs.writeFileSync(cursor, JSON.stringify(config));
  fs.mkdirSync(path.join(home, 'project', '.git'));
  await client.connect(new StdioClientTransport({ ...command, env, cwd: path.join(home, 'project') }));
  assert.ok((await client.listTools()).tools.some(x => x.name === 'list_sources'));
  const list = await plugin('list');
  const harness = list.result.find((item: { manifest: { id: string } }) => item.manifest.id === 'ai-harness');
  assert.equal(harness.category, 'ai-knowledge');
  assert.equal(harness.enabled, true);
  const checks = (await plugin('doctor', 'ai-harness')).result.checks;
  assert.deepEqual(checks.map((check: { key: string; status: string }) => [check.key, check.status]),
    ['codex', 'claude-code', 'cursor', 'antigravity', 'deepseek', 'workbuddy'].map(id => [id, 'pass']));
  const toolsBefore = await client.listTools();
  assert.equal((await plugin('disable', 'ai-harness')).result.status, 'disabled');
  assert.equal((await plugin('status')).result.plugins.find((item: { id: string }) => item.id === 'ai-harness').status, 'disabled');
  assert.deepEqual((await client.listTools()).tools, []);
  await assert.rejects(run('sync'), /已停用 AI 接入插件/);
  assert.equal((await run('status')).enabled, true);
  assert.ok((await plugin('doctor', 'ai-harness')).result.checks.every((check: { status: string }) => check.status === 'warn'));
  assert.equal((await plugin('enable', 'ai-harness')).result.status, 'idle');
  assert.deepEqual(await client.listTools(), toolsBefore);
  assert.equal((await plugin('config', 'set', 'ai-harness', '--key', 'deepseekProjectOverlay', '--value', 'false')).result.values.deepseekProjectOverlay, false);
  const overlay = () => exec(process.execPath, [script, 'setup', 'deepseek', '--project', root, '--json'], { env });
  await assert.rejects(overlay(), /已关闭 DeepSeek 项目启动配置/);
  assert.equal((await plugin('config', 'set', 'ai-harness', '--key', 'deepseekProjectOverlay', '--value', 'true')).result.values.deepseekProjectOverlay, true);
  assert.equal(JSON.parse((await overlay()).stdout).ok, true);
  assert.ok((await plugin('logs', 'ai-harness')).result.some((entry: { message: string }) => entry.message === 'Plugin disabled.'));
  assert.equal((await plugin('recover', 'ai-harness')).result.status, 'idle');
  await run('sync', 'project', '--disable=todos,plugins');
  assert.ok(!(await client.listTools()).tools.some(x => ['list_sources', 'add_todo'].includes(x.name)));
  await assert.rejects(client.callTool({ name:'list_sources',arguments:{} }), /关闭/);
  assert.deepEqual((await client.listPrompts()).prompts, []);
  await run('sync', 'project', '--disable=');
  assert.ok((await client.listTools()).tools.some(x => x.name === 'list_todos'));
  await run('off');
  assert.equal((await run('sync')).enabled, false);
  assert.deepEqual(JSON.parse(fs.readFileSync(buddy, 'utf8')), original);
  assert.deepEqual(JSON.parse(fs.readFileSync(cursor,'utf8')).mcpServers, { personal: { command: 'other' } });
  assert.deepEqual((await client.listTools()).tools, []);
  await assert.rejects(client.callTool({ name:'list_sources',arguments:{} }), /关闭|断开/);
  assert.deepEqual((await run('on')).errors, []);
  assert.ok((await client.listTools()).tools.length);
  await run('sync', 'other');
  assert.deepEqual((await client.listTools()).tools, []);
  await stale.connect(new StdioClientTransport({ ...command, env, cwd: path.join(home, 'project') }));
  assert.deepEqual((await stale.listTools()).tools, []);
  const registry = path.join(home, '.config', 'quiteer-loom', 'workspaces.json');
  fs.writeFileSync(registry, JSON.stringify([{ path: path.join(home, 'other'), folders: [root] }]));
  assert.ok((await stale.listTools()).tools.some(tool => tool.name === 'get_project_context'));
  fs.writeFileSync(registry, '[]');
  assert.deepEqual((await stale.listTools()).tools, []);
  assert.deepEqual(fs.readdirSync(path.join(home,'project')), ['.git']);
  assert.deepEqual(fs.readdirSync(path.join(home,'other')), []);
});

test('enabled contributions reconcile on explicit sync across six hosts and a live skill session', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-contributions-'));
  const project = path.join(home, 'project');
  for (const dir of ['project', '.codex', '.claude', '.gemini', '.cursor', '.dsh', '.workbuddy']) fs.mkdirSync(path.join(home, dir));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), DSH_HOME: path.join(home, '.dsh') } as Record<string, string>;
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const exec = promisify(execFile);
  const run = (...args: string[]) => exec(process.execPath, [script, ...args, '--project', project, '--json'], { env });
  const client = new Client({ name: 'governance-test', version: '1' });
  const proxy = new Client({ name: 'proxy-test', version: '1' });
  t.after(async () => {
    // Both clients hold the project as their working directory on Windows.
    await Promise.all([proxy.close(), client.close()]);
    await run('stop').catch(() => {});
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  for (const id of ['alpha', 'beta']) {
    const dir = path.join(home, '.config/quiteer-loom/plugins', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'example.js'), `
      const rl = require('node:readline').createInterface({ input: process.stdin });
      rl.on('line', line => {
        const { id, method, params } = JSON.parse(line);
        if (id === undefined) return;
        const result = method === 'initialize' ? { protocolVersion: params.protocolVersion,
          capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '1' } }
          : method === 'tools/list' ? { tools: [{ name: 'echo', inputSchema: { type: 'object' } }] }
          : { content: [{ type: 'text', text: 'ok' }] };
        console.log(JSON.stringify({ jsonrpc: '2.0', id, result }));
      });
    `);
    fs.writeFileSync(path.join(dir, 'plugin.json'), JSON.stringify({
      manifestVersion: 1, id, name: id, version: '1.0.0', description: id, category: 'ai-knowledge',
      tags: [], recommendedForStacks: [], runtimeMode: 'mcp-bridge', uiSurface: 'toggle',
      mcpServer: { command: 'node', args: ['example.js'] },
      skills: [{ name: id + '_read', description: 'Read', instructions: id + ' instructions' }],
    }));
  }
  const files = ['.claude/.claude.json', '.gemini/config/mcp_config.json', '.cursor/mcp.json', '.codex/config.toml', '.dsh/cordis.patch.yml', '.workbuddy/mcp.json'];
  const read = (file: string) => fs.readFileSync(path.join(home, file), 'utf8');
  await run('harness', 'sync', '--sidecar', process.execPath);
  const baseline = files.map(read);
  assert.ok(baseline.every(text => !text.includes('loom-alpha') && !text.includes('loom-beta')));
  await run('plugin', 'enable', 'beta');
  await run('plugin', 'enable', 'alpha');
  assert.deepEqual(files.map(read), baseline, 'toggling plugins must not rewrite Harness files');
  await run('harness', 'sync', '--sidecar', process.execPath);
  const before = files.map(read);
  assert.ok(before.every(text => text.includes('loom-alpha') && text.includes('loom-beta')));
  await run('harness', 'sync', '--sidecar', process.execPath);
  assert.deepEqual(files.map(read), before);
  const launcher = JSON.parse(read('.cursor/mcp.json')).mcpServers['shadow-toolchain'];
  await client.connect(new StdioClientTransport({ ...launcher, env, cwd: project }));
  assert.ok((await client.listPrompts()).prompts.some(entry => entry.name === 'alpha_read'));
  await proxy.connect(new StdioClientTransport({ ...JSON.parse(read('.cursor/mcp.json')).mcpServers['loom-alpha'], env, cwd: project }));
  assert.deepEqual((await proxy.listTools()).tools.map(tool => tool.name), ['alpha_echo']);
  const echo = await proxy.callTool({ name: 'alpha_echo', arguments: {} });
  assert.ok(Array.isArray(echo.content));
  assert.equal(echo.content[0].text, 'ok');
  const codex = (parseToml(read('.codex/config.toml')).mcp_servers as Record<string, { command: string; args: string[] }>)['loom-alpha'];
  assert.equal(codex.args.at(-1), 'codex');
  const codexClient = new Client({ name: 'anonymous', version: '1' });
  try {
    await codexClient.connect(new StdioClientTransport({ ...codex, env, cwd: project }));
    await codexClient.listTools();
    await codexClient.callTool({ name: 'alpha_echo', arguments: {} });
  } finally { await codexClient.close(); }
  const calls = JSON.parse((await run('plugin', 'status')).stdout).result.recentInvocations;
  for (const caller of ['cursor', 'codex']) {
    for (const toolName of ['tools/list', 'alpha_echo']) {
      assert.ok(calls.some((event: { caller: string; toolName: string }) => event.caller === caller && event.toolName === toolName));
    }
  }
  const disabled = JSON.parse((await run('plugin', 'disable', 'alpha')).stdout);
  assert.deepEqual(disabled.toggle, { workspaceUpdated: true, enabled: false, harnessSync: 'not_required' });
  await assert.rejects(proxy.callTool({ name: 'alpha_echo', arguments: {} }), /PLUGIN_DISABLED/);
  assert.deepEqual(files.map(read), before, 'disabling must wait for an explicit Harness sync');
  assert.ok((await client.listPrompts()).prompts.some(entry => entry.name === 'alpha_read'),
    'Harness state refreshes on explicit sync');
  await run('harness', 'sync', '--sidecar', process.execPath);
  assert.ok(files.map(read).every(text => !text.includes('loom-alpha') && text.includes('loom-beta')));
  assert.ok(!(await client.listPrompts()).prompts.some(entry => entry.name === 'alpha_read'));
  const prompt = (await client.getPrompt({ name: 'beta_read' })).messages[0].content;
  assert.equal(prompt.type, 'text');
  assert.equal(prompt.text, 'beta instructions');
  const cursor = JSON.parse(read('.cursor/mcp.json'));
  cursor.mcpServers['loom-beta'].command = 'my-custom-launcher';
  fs.writeFileSync(path.join(home, '.cursor/mcp.json'), JSON.stringify(cursor));
  const disabledBeta = JSON.parse((await run('plugin', 'disable', 'beta')).stdout);
  assert.deepEqual(disabledBeta.toggle, { workspaceUpdated: true, enabled: false, harnessSync: 'not_required' });
  // A stale entry the user edited is never rewritten during an explicit sync either.
  await run('harness', 'sync', '--sidecar', process.execPath);
  const list = JSON.parse((await run('plugin', 'list')).stdout);
  assert.equal(list.result.find((item: any) => item.manifest.id === 'beta').enabled, false);
  assert.deepEqual(JSON.parse(read('.cursor/mcp.json')).mcpServers['loom-beta'], cursor.mcpServers['loom-beta']);
});

test('WorkBuddy manual setup merges user MCP entries and stays outside the project', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-workbuddy-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const project = path.join(home, 'app');
  const file = path.join(home, '.workbuddy', 'mcp.json');
  fs.mkdirSync(project);
  fs.mkdirSync(path.dirname(file));
  const personal = { command: 'custom' };
  fs.writeFileSync(file, JSON.stringify({ mcpServers: { personal }, theme: 'light' }));
  const env = { ...process.env, HOME: home, USERPROFILE: home, SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const script = fileURLToPath(new URL('../dist/cli/daemon-cli.js', import.meta.url));
  const setup = () => promisify(execFile)(process.execPath, [script, 'setup', 'workbuddy', '--project', project], { env });
  await setup();
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(profile.theme, 'light');
  assert.deepEqual(profile.mcpServers.personal, personal);
  assert.deepEqual(profile.mcpServers['shadow-toolchain'].args.slice(-4), ['--project', fs.realpathSync(project), '--agent', 'workbuddy']);
  assert.deepEqual(fs.readdirSync(project), []);
  fs.writeFileSync(file, '{"mcpServers":false}');
  await assert.rejects(setup(), /mcpServers/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{"mcpServers":false}');
});

test('sync replaces Loom launchers and hooks once while preserving unrelated settings', () => {
  const mcp = { command: 'node', args: ['/new/mcp/managed.js', 'codex'] };
  const old = { command: 'node', args: ['/old/mcp/server.js', '--project', 'old'] };
  const toml = '[mcp_servers.shadow-toolchain]\ncommand = "node"\nargs = ["/old/mcp/server.js"]\n' +
    '[mcp_servers.shadow-toolchain.tools.foo]\napproval_mode = "prompt"\n';
  const personal = { command: 'echo keep' };
  const cases = [
    ['toml', toml, { mcp }],
    ['json', JSON.stringify({ mcpServers: { 'shadow-toolchain': old, personal } }), { mcp }],
    ['hooks', JSON.stringify({ hooks: { SessionStart: [{ hooks: [personal, { command: 'shadow-check --fresh' }] }] } }), { SessionStart: { hooks: [{ command: 'shadow-check bootstrap --agent codex --loom-managed' }] } }],
    ['dsh', JSON.stringify([{ insert: [{ id: 'quiteer-loom', config: { serverName: 'loom', ...old } }] }]),
      { mcp: { insert: [{ id: 'quiteer-loom', config: { serverName: 'loom', ...mcp } }] } }],
  ] as const;
  for (const [format, original, desired] of cases) {
    const first = editConfig(format, original, {}, desired);
    assert.deepEqual(first.conflicts, []);
    assert.doesNotMatch(first.text, /old\/mcp/);
    assert.equal(first.text.match(/managed\.js|shadow-check/g)?.length, 1);
    if (format === 'toml') assert.match(first.text, /approval_mode = "prompt"/);
    if (format === 'hooks' || format === 'json') assert.match(first.text, /echo keep/);
    assert.equal(editConfig(format, first.text, first.claims, desired).text, first.text);
  }
});

test('Antigravity hooks migrate legacy wrapper and remove only managed entries', () => {
  const desired = {
    SessionStart: { type: 'command', command: '"C:\\bin\\shadow-check.exe" bootstrap --agent antigravity --loom-managed' },
    PreToolUse: { matcher: 'Bash|run_command', hooks: [{ type: 'command', command: '"C:\\bin\\shadow-check.exe" guard --agent antigravity --loom-managed' }] },
  };
  const legacy = JSON.stringify({
    hooks: {
      SessionStart: [{ hooks: [{ type: 'command', command: desired.SessionStart.command }] }],
      PreToolUse: [{ matcher: 'x', hooks: [{ type: 'command', command: desired.PreToolUse.hooks[0].command }] }],
      PostToolUse: [{ hooks: [{ type: 'command', command: 'shadow-check --fresh --agent antigravity' }] }],
    },
    personal: { SessionStart: [{ type: 'command', command: 'echo keep' }] },
  });
  const first = editConfig('agy-hooks', legacy, {}, desired);
  assert.deepEqual(first.conflicts, []);
  const doc = JSON.parse(first.text);
  assert.equal(doc.hooks, undefined);
  assert.deepEqual(doc.personal, { SessionStart: [{ type: 'command', command: 'echo keep' }] });
  assert.deepEqual(Object.keys(doc['quiteer-loom']), ['SessionStart', 'PreToolUse']);
  const stale = editConfig('agy-hooks', JSON.stringify({ 'quiteer-loom': { PostToolUse: [desired.SessionStart] } }), {}, desired);
  assert.equal(JSON.parse(stale.text)['quiteer-loom'].PostToolUse, undefined);
  assert.equal(editConfig('agy-hooks', first.text, first.claims, desired).text, first.text);
  const restored = JSON.parse(editConfig('agy-hooks', first.text, first.claims, {}).text);
  assert.equal(restored['quiteer-loom'], undefined);
  assert.deepEqual(restored.personal, { SessionStart: [{ type: 'command', command: 'echo keep' }] });
  const fresh = editConfig('agy-hooks', '', {}, desired);
  const named = editConfig('agy-hooks', JSON.stringify({ custom: { Stop: [{ type: 'command', command: 'echo bye' }] } }), {}, desired);
  assert.equal(JSON.parse(named.text).custom.Stop[0].command, 'echo bye');
  assert.equal(JSON.parse(fresh.text)['quiteer-loom'].SessionStart[0].command, desired.SessionStart.command);
});

test('desktop verifies complete clients, skips personal settings and only updates missing files', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-desktop-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const root = path.join(home, 'project');
  for (const dir of ['project', '.codex', '.cursor', '.claude', '.gemini']) fs.mkdirSync(path.join(home, dir));
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), DSH_HOME: path.join(home, '.dsh'),
    SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') };
  const script = fileURLToPath(new URL('../dist/cli/desktop-harness.js', import.meta.url));
  const run = async (action: string) => JSON.parse((await promisify(execFile)(process.execPath,
    [script, action, root, process.execPath, '', JSON.stringify({ codex: true, cursor: true, 'claude-code': true, antigravity: false })], { env })).stdout);
  const claude = path.join(home, '.claude/.claude.json');
  const personal = '{"mcpServers":{"shadow-toolchain":{"command":"shadow-mcp","env":{"CUSTOM":"yes"}}}}';
  fs.writeFileSync(claude, personal);
  const cursor = path.join(home, '.cursor/mcp.json');
  assert.deepEqual((await run('status')).agents, []);
  assert.equal(fs.existsSync(cursor), false);
  const first = await run('on');
  assert.deepEqual(first.agents.sort(), ['codex', 'cursor']);
  assert.match(first.errors[0], /claude-code .*已有个人配置/);
  assert.equal(fs.readFileSync(claude, 'utf8'), personal);
  assert.equal(fs.existsSync(path.join(home, '.claude/settings.json')), false);
  const before = fs.statSync(cursor).mtimeMs;
  fs.unlinkSync(path.join(home, '.codex/hooks.json'));
  assert.deepEqual((await run('status')).agents, ['cursor']);
  fs.writeFileSync(claude, '{}');
  assert.deepEqual((await run('sync')).agents.sort(), ['claude-code', 'codex', 'cursor']);
  assert.equal(fs.statSync(cursor).mtimeMs, before);
  assert.deepEqual(fs.readdirSync(path.join(home, '.gemini')), []);
  assert.deepEqual((await run('disconnect:codex')).agents.sort(), ['claude-code', 'cursor']);
  assert.equal(fs.existsSync(path.join(home, '.codex/config.toml')), false);
  assert.equal(fs.existsSync(path.join(home, '.codex/hooks.json')), false);
  assert.deepEqual((await run('sync')).agents.sort(), ['claude-code', 'cursor']);
  assert.equal(fs.existsSync(path.join(home, '.codex/config.toml')), false);
  assert.ok((await run('connect:codex')).agents.includes('codex'));
  await run('disconnect:claude-code');
  assert.equal(fs.readFileSync(claude, 'utf8'), '{}');
  assert.equal(fs.existsSync(path.join(home, '.claude/settings.json')), false);
  const changed = JSON.parse(fs.readFileSync(cursor, 'utf8'));
  changed.personal = 'keep';
  fs.writeFileSync(cursor, JSON.stringify(changed));
  await run('disconnect:cursor');
  assert.equal(JSON.parse(fs.readFileSync(cursor, 'utf8')).personal, 'keep');
  assert.doesNotMatch(fs.readFileSync(cursor, 'utf8'), /shadow-toolchain/);
  assert.deepEqual(fs.readdirSync(root), []);
});

test('desktop startup connects initialized clients once and follows the calling Git repository without a workspace', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'loom-auto-'));
  const root = path.join(home, 'project');
  const sub = path.join(root, 'src');
  const cursor = path.join(home, '.cursor/mcp.json');
  const hooks = path.join(home, '.codex/hooks.json');
  const script = fileURLToPath(new URL('../dist/cli/desktop-harness.js', import.meta.url));
  const daemon = path.join(path.dirname(script), 'daemon-cli.js');
  const env = { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: path.join(home, '.codex'),
    CLAUDE_CONFIG_DIR: path.join(home, '.claude'), DSH_HOME: path.join(home, '.dsh'),
    SHADOW_TOOLCHAIN_CACHE_DIR: path.join(home, 'cache') } as Record<string, string>;
  const exec = promisify(execFile);
  const run = async (action: string, disabled = '') => JSON.parse((await exec(process.execPath,
    [script, action, '', process.execPath, disabled, JSON.stringify({ codex: true, cursor: true })], { env })).stdout);
  const client = new Client({ name: 'cursor', version: '1' });
  const outside = new Client({ name: 'cursor', version: '1' });
  t.after(async () => {
    await Promise.all([client.close(), outside.close()]);
    await exec(process.execPath, [daemon, 'stop', '--project', root], { env }).catch(() => {});
    fs.rmSync(home, { recursive: true, force: true });
  });
  for (const dir of [root, sub, path.join(root, '.git'), env.CODEX_HOME, env.CLAUDE_CONFIG_DIR, path.dirname(cursor)]) {
    fs.mkdirSync(dir);
  }
  const personal = '{"theme":"light","mcpServers":{"personal":{"command":"other"}}}';
  fs.writeFileSync(cursor, personal);
  const first = await run('sync', 'todos');
  assert.equal(first.project, '');
  assert.equal(first.followCwd, true);
  assert.deepEqual(first.agents.sort(), ['codex', 'cursor']);
  assert.deepEqual(first.errors, []);
  assert.match(fs.readFileSync(hooks, 'utf8'), /bootstrap --agent codex --loom-managed/);
  assert.deepEqual(fs.readdirSync(env.CLAUDE_CONFIG_DIR), []);
  const modified = () => [cursor, hooks].map(file => fs.statSync(file).mtimeMs);
  const before = modified();
  assert.deepEqual((await run('sync')).disabled, ['todos']);
  assert.deepEqual((await run('status')).agents.sort(), ['codex', 'cursor']);
  assert.deepEqual(modified(), before);
  const config = JSON.parse(fs.readFileSync(cursor, 'utf8'));
  assert.equal(config.mcpServers.personal.command, 'other');
  const command = config.mcpServers['shadow-toolchain'];
  await client.connect(new StdioClientTransport({ ...command, env, cwd: sub }));
  const tools = (await client.listTools()).tools.map(tool => tool.name);
  assert.ok(tools.includes('get_project_context'));
  assert.ok(!tools.includes('list_todos'));
  await outside.connect(new StdioClientTransport({ ...command, env, cwd: home }));
  assert.deepEqual((await outside.listTools()).tools, []);
  await run('disconnect:codex');
  assert.deepEqual((await run('sync')).agents, ['cursor']);
  assert.equal(fs.existsSync(hooks), false);
  await run('off');
  assert.equal((await run('sync')).enabled, false);
  assert.equal(fs.readFileSync(cursor, 'utf8'), personal);
  assert.deepEqual((await client.listTools()).tools, []);
  await exec(process.execPath, [daemon, 'harness', 'on', '--project', root, '--sidecar', process.execPath], { env });
  assert.equal((await run('sync')).project, root);
  assert.equal((await run('on')).followCwd, true);
  env.CODEX_HOME = path.join(root, '.codex');
  fs.mkdirSync(env.CODEX_HOME);
  assert.match((await run('connect:codex')).errors[0], /Git 仓库内/);
  assert.deepEqual(fs.readdirSync(env.CODEX_HOME), []);
  assert.deepEqual(fs.readdirSync(root).sort(), ['.codex', '.git', 'src']);
});
