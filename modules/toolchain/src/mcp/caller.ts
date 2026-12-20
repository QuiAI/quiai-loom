import type { AgentCaller } from '@quiai/loom-protocol';

// Only known client IDs enter telemetry. Never use the daemon's own environment
// or a request's tool arguments to guess the client behind a plugin bridge.
export function clientIdentity(value: unknown): AgentCaller | undefined {
  if (typeof value !== 'string') return;
  const identity = value.trim();
  if (/^(?:openai[ ._-])?codex(?:[ ._-](?:cli|desktop|app[ ._-]server|mcp[ ._-]client|cli[ ._-]rs))?$/i.test(identity)) return 'codex';
  if (/^claude[ ._-]code(?:[ ._-]cli)?$/i.test(identity)) return 'claude-code';
  if (/^cursor(?:[ ._-](?:ide|agent|mcp[ ._-]client))?$/i.test(identity)) return 'cursor';
  if (/^(?:(?:google[ ._-])?antigravity(?:[ ._-](?:ide|client|cli|mcp[ ._-]client))?|agy)$/i.test(identity)) return 'antigravity';
  if (/^workbuddy$/i.test(identity)) return 'workbuddy';
  if (/^(?:dsh|deepseek(?:[ ._-]harness)?)$/i.test(identity)) return 'deepseek';
}

export function mcpCaller(explicit?: string, clientName?: string): AgentCaller {
  return clientIdentity(explicit) ?? clientIdentity(process.env.SHADOW_AGENT)
    ?? clientIdentity(process.env.SHADOW_CALLER) ?? clientIdentity(clientName) ?? 'unknown';
}
