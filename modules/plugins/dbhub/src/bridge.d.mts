import type { PluginDoctorCheck, PluginRuntimeContext } from '@quiai/loom-protocol';

export function doctor(ctx: PluginRuntimeContext): Promise<PluginDoctorCheck[]>;
export function buildBridgeArgs(entry: string, timeoutMs: number, configPath: string): string[];
export function probeSchema(ctx: PluginRuntimeContext, input?: {
  objectType?: string;
  pattern?: string;
}): Promise<{ results: Record<string, string>[]; truncated: boolean }>;
export function previewDatabase(ctx: PluginRuntimeContext, input: { schema?: string; table?: string }): Promise<unknown>;
