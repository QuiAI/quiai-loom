import fs from 'node:fs';
import { feishuTaskMethods, feishuTaskTool } from '@quiai/loom-protocol';
import path from 'node:path';
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, GetPromptRequestSchema, ListPromptsRequestSchema, ListToolsRequestSchema, ToolListChangedNotificationSchema } from '@modelcontextprotocol/sdk/types.js';
import { createShadowMcpServer, mcpCaller } from './server.js';
import { harnessPluginSettings, harnessPluginSettingsFile, loadAiHarness } from '../plugins/ai-harness-adapter.js';
import { liveSourceRule } from '../tools/source-awareness.js';

const { activeHarnessProject, harnessStateFile, readHarnessState, harnessProjectForRepository, workspaceRegistryFile } = await loadAiHarness();

const server = new Server({ name: 'quiteer-loom', version: '0.5.0' }, {
  capabilities: { tools: { listChanged: true }, prompts: { listChanged: true } }, instructions: liveSourceRule,
});
// Some clients start stdio servers in their own installation directory. When they
// supply a Git working directory, also require the active project to belong to it.
function clientRepository() {
  let dir = fs.realpathSync(process.cwd());
  while (!fs.existsSync(path.join(dir, '.git'))) {
    const parent = path.dirname(dir);
    if (parent === dir) return '';
    dir = parent;
  }
  return dir;
}
const repository = clientRepository();
function resolveProject() {
  try {
    const state = readHarnessState();
    if (!state.enabled) return '';
    if (state.followCwd && !state.project) return repository;
    return harnessProjectForRepository(repository, state.project);
  } catch { return ''; }
}
let bound = resolveProject();
let connection: Promise<Client> | undefined;
const active = () => {
  const project = resolveProject();
  if (!project) return false;
  try {
    if (!harnessPluginSettings(project).enabled) return false;
  } catch { return false; }
  // A live agent must never inherit another project's data when the desktop switches folders.
  bound ||= project;
  return path.relative(bound, project) === '';
};
async function connect() {
  const inner = createShadowMcpServer(bound, mcpCaller(process.argv[2], server.getClientVersion()?.name));
  const client = new Client({ name: 'loom-managed-session', version: '1' });
  const [frontend, backend] = InMemoryTransport.createLinkedPair();
  client.setNotificationHandler(ToolListChangedNotificationSchema, () => server.sendToolListChanged());
  await inner.connect(backend);
  await client.connect(frontend);
  return client;
}
function session() {
  if (!active()) throw new Error('Loom 自动接入已关闭，或当前项目已切换。切换项目后请重连 MCP。');
  connection ??= connect().catch(error => { connection = undefined; throw error; });
  return connection;
}
const skills = () => path.relative(bound, activeHarnessProject()) === ''
  ? Object.values(readHarnessState().contributions ?? {}).flatMap(item => item.skills) : [];
const groups: Record<string, string[]> = {
  diagnostics: ['get_telemetry'], 'repo-map': ['get_repo_map', 'read_code_skeleton'],
  'ipc-impact': ['get_file_impact', 'check_ipc_bridge'], snapshots: ['git-safety_create_snapshot'],
  todos: ['list_todos', 'add_todo', 'update_todo', 'delete_todo', 'update_todo_status'],
  plugins: ['dbhub_schema', 'list_sources', 'pull_source', 'report_back_source', 'get_task_packet', 'manage_task_version', 'summarize_feishu_table', ...Object.values(feishuTaskMethods).map(feishuTaskTool)],
};
function disabledNames() {
  const state = readHarnessState();
  const excluded = new Set((state.disabled || []).flatMap(group => groups[group] || []));
  if (state.project && state.contributions && !path.relative(bound, state.project)) {
    const enabled = new Set(Object.values(state.contributions).flatMap(item => item.tools));
    for (const tool of groups.plugins) {
      if ((tool.startsWith('quiteer-plugin-feishu-tables_') ||
        tool === 'dbhub_schema') && !enabled.has(tool)) excluded.add(tool);
    }
  }
  return excluded;
}
server.setRequestHandler(ListToolsRequestSchema, async req => {
  if (!active()) return { tools: [] };
  const result = await (await session()).listTools(req.params);
  const excluded = disabledNames();
  return { ...result, tools: result.tools.filter(t => !excluded.has(t.name)) };
});
server.setRequestHandler(ListPromptsRequestSchema, async req => {
  if (!active() || disabledNames().has('summarize_feishu_table')) return { prompts: [] };
  const result = await (await session()).listPrompts(req.params);
  return { ...result, prompts: [...result.prompts, ...skills().map(({ name, description }) => ({ name, description }))] };
});
server.setRequestHandler(CallToolRequestSchema, async (req, extra) => {
  const client = await session();
  if (disabledNames().has(req.params.name)) throw new Error('这项 Loom 能力已关闭。');
  const result = await client.callTool(req.params, undefined, { timeout: 310_000, signal: extra.signal });
  if (!active()) throw new Error('Loom 已断开本次会话。');
  return result;
});
server.setRequestHandler(GetPromptRequestSchema, async (req, extra) => {
  const client = await session();
  if (disabledNames().has(req.params.name)) throw new Error('这项 Loom 能力已关闭。');
  const skill = !disabledNames().has('summarize_feishu_table') && skills().find(item => item.name === req.params.name);
  if (skill) return { messages: [{ role: 'user', content: { type: 'text', text: skill.instructions } }] };
  const result = await client.getPrompt(req.params, { timeout: 310_000, signal: extra.signal });
  if (!active()) throw new Error('Loom 已断开本次会话。');
  return result;
});
const advertisedState = () => active() ? JSON.stringify([[...disabledNames()].sort(), skills()]) : 'off';
let advertised = advertisedState();
const changed = () => {
  const next = advertisedState();
  if (next === advertised) return;
  advertised = next;
  void Promise.all([server.sendToolListChanged(), server.sendPromptListChanged()]).catch(() => {});
};
const watchOptions = { interval: 250, persistent: false };
let watchedSettings = '';
function onChange() {
  const project = resolveProject();
  const next = project ? harnessPluginSettingsFile(project) : '';
  if (next !== watchedSettings) {
    if (watchedSettings) fs.unwatchFile(watchedSettings, onChange);
    watchedSettings = next;
    if (next) fs.watchFile(next, watchOptions, onChange);
  }
  changed();
}
server.oninitialized = () => {
  fs.watchFile(harnessStateFile(), watchOptions, onChange);
  fs.watchFile(workspaceRegistryFile(), watchOptions, onChange);
  onChange();
};
server.onclose = () => {
  fs.unwatchFile(harnessStateFile(), onChange);
  fs.unwatchFile(workspaceRegistryFile(), onChange);
  if (watchedSettings) fs.unwatchFile(watchedSettings, onChange);
  void connection?.then(client => client.close()).catch(() => {});
};
await server.connect(new StdioServerTransport());
