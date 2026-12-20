import { z } from 'zod';
import type { PluginRuntimeContext, PluginRuntimeManager } from '@quiai/loom-protocol';
import type { LocalPluginStorage, LocalSettings } from './storage.js';

const text = z.string().trim().max(512);
const sentry = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), baseUrl: text.url(), orgSlug: text.min(1), projectSlug: text.min(1),
    authToken: z.string().trim().max(8192), environment: text }),
  z.object({ action: z.literal('list'), status: z.enum(['unresolved', 'resolved', 'ignored']).optional(), period: z.enum(['24h', '7d', '14d', '30d']), environment: text }),
  z.object({ action: z.literal('issue'), issueId: z.string().regex(/^\d+$/), environment: text }),
]);
const database = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), name: text.min(1).max(80), dsn: z.string().trim().max(16384),
    timeout: z.number().int().min(1).max(120000), schema: text }),
  z.object({ action: z.literal('test'), dsn: z.string().trim().max(16384),
    timeout: z.number().int().min(1).max(120000) }),
  z.object({ action: z.literal('switch'), name: text.min(1) }),
  z.object({ action: z.literal('tables') }),
  z.object({ action: z.literal('preview'), table: text.min(1), schema: text.min(1), name: text.min(1) }),
]);
type Sentry = { desktopIssues(ctx: PluginRuntimeContext, input: Record<string, string>): Promise<unknown> };
type Bridge = typeof import('../../../plugins/dbhub/src/bridge.mjs');

function connections({ databaseProfiles, values }: LocalSettings) {
  const active = databaseProfiles?.active ?? '默认连接';
  const current = values.dsn ? [{ name: active, schema: databaseProfiles?.schema ?? '',
    dsn: String(values.dsn), timeout: Number(values.queryTimeoutMs ?? 10000) }] : [];
  return [...current, ...(databaseProfiles?.others ?? [])];
}

// The renderer only receives labels and non-secret fields. A failed test
// leaves the last working connection (including the active CLI DSN) intact.
export async function desktopData(runtime: PluginRuntimeManager, storage: LocalPluginStorage, id: unknown,
  raw: unknown, loadSentry: () => Promise<Sentry>, loadBridge: () => Promise<Bridge>) {
  if (id !== 'dbhub' && id !== 'sentry-observability' || !runtime.enabled(id)) throw new Error();
  const pluginId = id;
  const stored = storage.read(pluginId, false);
  const { values } = stored;
  const profiles = connections(stored);
  if (z.object({ action: z.literal('settings') }).safeParse(raw).success) {
    if (id === 'dbhub') return { profiles: profiles.map(({ name, schema, timeout }) => ({ name, schema, timeout })) };
    const { baseUrl, orgSlug, projectSlug, environment } = values;
    return { baseUrl, orgSlug, projectSlug, environment, configured: Boolean(baseUrl && orgSlug && projectSlug && (values.authToken || process.env.SENTRY_AUTH_TOKEN)) };
  }
  const db = id === 'dbhub' ? database.parse(raw) : undefined;
  const request = id === 'sentry-observability' ? sentry.parse(raw) : undefined;
  const source = db?.action === 'test'
    ? { ...db, name: profiles[0]?.name ?? '', schema: '' }
    : db?.action === 'save' ? db
    : db?.action === 'switch' ? profiles.find(p => p.name === db.name) : profiles[0];
  const save = db?.action === 'save' || db?.action === 'switch' || request?.action === 'save';
  return runtime.execute(id, db ? 'desktop_preview' : 'desktop_issues', 'desktop', async ctx => {
    function commit(next: LocalSettings) {
      ctx.signal.throwIfAborted();
      if (JSON.stringify(storage.read(pluginId, false)) !== JSON.stringify(stored)) throw new Error();
      storage.write(pluginId, next);
    }
    if (!db) {
      const adapter = await loadSentry();
      if (!request) throw new Error();
      if (request.action !== 'save') {
        const { action: _action, ...input } = request;
        return adapter.desktopIssues(ctx, input);
      }
      const { baseUrl, orgSlug, projectSlug, environment, authToken } = request;
      if (!authToken && baseUrl !== values.baseUrl) throw new Error();
      const config = { baseUrl, orgSlug, projectSlug, environment, authToken: authToken || String(values.authToken || '') };
      const issues = await adapter.desktopIssues({ ...ctx, config }, { period: '7d', environment });
      commit({ ...stored, values: config });
      return issues;
    }
    if (!source || (db.action === 'preview' && db.name !== source.name)) throw new Error();
    const { name, schema, timeout } = source;
    const dsn = source.dsn || profiles.find(p => p.name === name)?.dsn;
    if (!dsn) throw new Error();
    const config = { dsn, queryTimeoutMs: timeout, readonly: true };
    const bridge = await loadBridge();
    const result = await bridge.previewDatabase({ ...ctx, config }, db.action === 'preview' ? db : {});
    if (save) commit({ ...stored, values: config, databaseProfiles: { active: name, schema, others: profiles.filter(p => p.name !== name) } });
    return result;
  }, { testingConfig: save || db?.action === 'test', timeoutMs: db ? source?.timeout : undefined, countFailure: () => false });
}
