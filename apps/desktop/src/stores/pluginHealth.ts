import type { PluginDoctorResult } from '@quiai/loom-protocol';
import { create } from 'zustand';
import { pluginsBridge, type MarketplacePlugin } from '@/bridge/plugins';

export type Health = { pending?: boolean; report?: PluginDoctorResult; error?: string };
type Snapshot = { root: string; byId: Record<string, Health> };

// Keep only the active workspace in memory. A pending entry is also the
// ownership token for its result, so a late check cannot undo a newer report.
export const usePluginHealth = create<Snapshot>(() => ({ root: '', byId: {} }));
const pending = new Map<string, Promise<PluginDoctorResult>>();

export function readDoctor(root: string, id: string) {
  const scope = id === 'sentry-observability' ? '' : root;
  const key = JSON.stringify([scope, id]);
  let request = pending.get(key);
  if (!request) {
    request = pluginsBridge.doctor(scope, id).finally(() => pending.delete(key));
    pending.set(key, request);
  }
  return request;
}

function publish(root: string, id: string, health: Health, expected?: Health) {
  usePluginHealth.setState(state => {
    if (root !== state.root || (expected && state.byId[id] !== expected)) return state;
    return { byId: { ...state.byId, [id]: health } };
  });
}

export function recordDoctor(root: string, id: string, report: PluginDoctorResult) {
  publish(root, id, { report });
}

async function inspect(root: string, id: string, ticket: Health) {
  try {
    const report = await readDoctor(root, id);
    publish(root, id, { report }, ticket);
  } catch (error) {
    publish(root, id, { error: error instanceof Error ? error.message : String(error) }, ticket);
  }
}

export async function recheckPlugin(root: string, id: string) {
  const ticket = { pending: true };
  publish(root, id, ticket);
  await inspect(root, id, ticket);
}

export function scanEnabled(root: string, plugins: MarketplacePlugin[], fresh: boolean) {
  const previous = usePluginHealth.getState();
  const byId: Record<string, Health> = {};
  const queue: string[] = [];
  for (const { id, enabled } of plugins) {
    if (!enabled) continue;
    const cached = previous.root === root && !fresh ? previous.byId[id] : undefined;
    if (cached && !cached.pending) byId[id] = cached;
    else {
      byId[id] = { pending: true };
      queue.push(id);
    }
  }
  usePluginHealth.setState({ root, byId });
  async function worker() {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const ticket = byId[id];
      if (usePluginHealth.getState().byId[id] !== ticket) continue;
      await inspect(root, id, ticket);
    }
  }
  const workers = Math.min(3, queue.length);
  for (let i = 0; i < workers; i++) void worker();
}
