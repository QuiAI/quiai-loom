import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import type { PluginRuntimeContext } from '@quiai/loom-protocol';
import { PluginError } from '@quiai/loom-protocol';

export type PluginMcpToolsCache = Map<string, Record<string, unknown>>;

function toolsCacheKey(id: string, server: { command: string; args: string[] }): string {
  return id + '\0' + server.command + '\0' + JSON.stringify(server.args);
}

export async function invokePluginMcp(
  id: string, server: { command: string; args: string[] }, raw: unknown, ctx: PluginRuntimeContext,
  cache?: PluginMcpToolsCache,
) {
  const call = CallToolRequestSchema.safeParse(raw);
  const list = ListToolsRequestSchema.safeParse(raw);
  const prefix = id + '_';
  if ((!call.success && !list.success) || (call.success && !call.data.params.name.startsWith(prefix))) {
    throw new PluginError('INVALID_PLUGIN_REQUEST', 'Invalid namespaced MCP request.');
  }
  const key = toolsCacheKey(id, server);
  if (list.success && cache?.has(key)) return structuredClone(cache.get(key)!);
  const client = new Client({ name: 'quiteer-loom', version: '1' });
  const transport = new StdioClientTransport({ ...server, cwd: ctx.cachePath, stderr: 'ignore',
    env: { TMPDIR: ctx.cachePath, TMP: ctx.cachePath, TEMP: ctx.cachePath, QUITEER_PLUGIN_CACHE_DIR: ctx.cachePath } });
  const close = () => { void transport.close().catch(() => {}); };
  ctx.signal.throwIfAborted();
  ctx.signal.addEventListener('abort', close, { once: true });
  try {
    await client.connect(transport, { signal: ctx.signal });
    if (call.success) {
      const result = await client.callTool({ ...call.data.params, name: call.data.params.name.slice(prefix.length) }, undefined, { signal: ctx.signal });
      if (result.isError) throw new PluginError('PLUGIN_CALL_FAILED', 'Plugin MCP tool failed.');
      return result;
    }
    const result = await client.listTools(list.success ? list.data.params : undefined, { signal: ctx.signal });
    const names = new Set<string>();
    for (const tool of result.tools) {
      if (!/^[A-Za-z0-9_-]+$/.test(tool.name) || names.has(tool.name)) throw new Error('Invalid upstream tool name.');
      names.add(tool.name);
    }
    const response = { ...result, tools: result.tools.map(tool => ({ ...tool, name: prefix + tool.name })) };
    if (list.success && cache) {
      // Discovery is metadata-only and spawns a fresh stdio server each call; cache it for the daemon lifetime.
      if (cache.size >= 64) cache.clear();
      cache.set(key, structuredClone(response));
    }
    return response;
  } finally {
    ctx.signal.removeEventListener('abort', close);
    await transport.close();
  }
}
