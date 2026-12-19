import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { setTimeout as delay } from 'node:timers/promises';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolRequest, type ListToolsRequest } from '@modelcontextprotocol/sdk/types.js';
import { connectPluginDaemon } from '../cli/plugin-cli.js';
import { mcpCaller } from './caller.js';
import { ShadowWorkspace } from '../workspace/shadow-workspace.js';

const [id, project, agent] = process.argv.slice(2);
const workspace = new ShadowWorkspace(project);
const server = new Server({ name: id, version: '1' }, { capabilities: { tools: {} } });
async function forward(request: CallToolRequest | ListToolsRequest) {
  const caller = mcpCaller(agent, server.getClientVersion()?.name);
  const client = await connectPluginDaemon(workspace);
  const invoke = () => client.call<{ ok: boolean; result: Record<string, unknown>; code?: string; message?: string }>(
    'plugin_command', { command: 'plugin_mcp', id, request, caller }, 32_000);
  let reply = await invoke();
  // PLUGIN_BUSY is rejected before dispatch. Never retry an executed call or a timeout.
  for (const ms of [150, 350, 750, 1500]) {
    if (id !== 'context7' || reply.ok || reply.code !== 'PLUGIN_BUSY') break;
    await delay(ms);
    reply = await invoke();
  }
  if (!reply.ok) throw new Error(reply.code + ': ' + reply.message);
  return reply.result;
}
server.setRequestHandler(ListToolsRequestSchema, forward);
server.setRequestHandler(CallToolRequestSchema, forward);
await server.connect(new StdioServerTransport());
