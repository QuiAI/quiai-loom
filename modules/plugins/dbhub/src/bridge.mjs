import { existsSync, mkdtempSync, rmSync, rmdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { managedResourceRoot } from '../../../toolchain/runtime/plugin-resources.mjs';
import { installedNodeBin, resolveNodeBin } from '../../../toolchain/runtime/managed-node-bin.mjs';
import { defaultTimeoutMs, dsnStatus, redactSchema, validTimeout } from './config.mjs';

const require = createRequire(new URL('../../../toolchain/package.json', import.meta.url));
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StdioClientTransport } = require('@modelcontextprotocol/sdk/client/stdio.js');
const { PluginError } = await import(pathToFileURL(require.resolve('@quiai/loom-protocol')).href);
// Resolve alongside the daemon, including when plugins are bundled as sibling resources.
const launcher = fileURLToPath(new URL('./launch.mjs', import.meta.url));
export const version = '2.1.0';

// Client.connect starts closing asynchronously on handshake failure. Wait for
// that same close before releasing the cache directory, especially on Windows.
class BridgeTransport extends StdioClientTransport {
  close() {
    this.closing ??= super.close();
    return this.closing;
  }
}

function dbhubEntry(cachePath) {
  const pkg = '@bytebase/dbhub';
  const local = resolveNodeBin(path.join(cachePath, 'runtime'), pkg, 'dbhub', version);
  if (local) return local;
  const names = process.platform === 'win32' ? ['dbhub.cmd', 'dbhub.exe'] : ['dbhub'];
  for (const candidate of (process.env.PATH ?? '').split(path.delimiter)) {
    const dir = candidate.replace(/^"|"$/g, '');
    if (!path.isAbsolute(dir) || !names.some(name => existsSync(path.join(dir, name)))) continue;
    const existing = installedNodeBin(dir, pkg, 'dbhub', version);
    if (existing) return existing;
  }
  return resolveNodeBin(managedResourceRoot('dbhub'), pkg, 'dbhub', version);
}

function nodeSupported() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  return major > 22 || (major === 22 && minor >= 5);
}

export async function doctor(ctx) {
  const status = dsnStatus(ctx.config);
  const hasRuntime = Boolean(dbhubEntry(ctx.cachePath));
  return [
    nodeSupported() ? { key: 'node', label: 'Node.js', status: 'pass', version: process.versions.node } : {
      key: 'node', label: 'Node.js', status: 'fail', missingRequired: 'component', detail: 'DBHub 需要 Node.js 22.5 或更高版本。',
    },
    hasRuntime ? { key: 'dbhub', label: '@bytebase/dbhub', status: 'pass', version } : {
      key: 'dbhub', label: '@bytebase/dbhub', status: 'fail', missingRequired: 'component',
      detail: '未找到 DBHub ' + version + '，请在插件市场下载运行资源。',
    },
    { key: 'dsn', label: 'DSN', status: status === 'valid' ? 'pass' : 'fail',
      ...(status === 'missing' && { missingRequired: 'configuration' }),
      detail: {
        valid: '已从连接串识别数据库类型。',
        missing: '请提供只读数据库连接串（DSN）。',
        invalid: '请填写与数据库类型匹配的连接地址（DSN）。',
        'sqlite-missing': '请选择已有的 SQLite 数据库文件。',
      }[status] },
    validTimeout(ctx.config.queryTimeoutMs ?? defaultTimeoutMs)
      ? { key: 'timeout', label: 'Query timeout', status: 'pass' }
      : { key: 'timeout', label: 'Query timeout', status: 'fail', detail: '请输入 1 到 120000 之间的整数，单位为毫秒。' },
  ];
}

export function buildBridgeArgs(entry, timeoutMs, configPath) {
  return [launcher, '--readonly', entry, String(timeoutMs), configPath];
}

async function withBridge(ctx, preview, operation) {
  const timeout = ctx.config.queryTimeoutMs ?? defaultTimeoutMs;
  if (dsnStatus(ctx.config) !== 'valid' || !validTimeout(timeout)) {
    throw new PluginError('PLUGIN_CONFIG_INVALID', 'DBHub configuration is incomplete or invalid.');
  }
  const entry = dbhubEntry(ctx.cachePath);
  if (!entry || !nodeSupported()) throw new PluginError('PLUGIN_RUNTIME_UNAVAILABLE', 'Run the DBHub doctor to check runtime dependencies.');
  const directory = mkdtempSync(path.join(ctx.cachePath, 'probe-'));
  const transport = new BridgeTransport({
    command: process.execPath,
    args: [...buildBridgeArgs(entry, timeout, path.join(directory, 'dbhub.toml')), ...(preview ? ['preview'] : [])],
    cwd: directory,
    env: { LOOM_DBHUB_DSN: ctx.config.dsn },
    stderr: 'ignore',
    maxBufferSize: 1024 * 1024,
  });
  const client = new Client({ name: 'loom-dbhub', version: '1' });
  const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(timeout)]);
  let exited = false;
  client.onclose = () => { exited = true; };
  try {
    await client.connect(transport, { signal, timeout });
    return await operation(client, { signal, timeout });
  } catch {
    if (signal.aborted) throw new PluginError('PLUGIN_TIMEOUT', 'DBHub Schema probe timed out.');
    if (exited || !transport.pid) throw new PluginError('PLUGIN_PROCESS_EXIT', 'DBHub exited before completing the Schema probe.');
    throw new PluginError('PLUGIN_CALL_FAILED', 'DBHub could not complete the Schema probe.');
  } finally {
    await transport.close().catch(() => {});
    try { rmSync(path.join(directory, 'dbhub.toml'), { force: true }); } catch { /* Allow cache clear to clean up. */ }
    try { rmdirSync(directory); } catch { /* Allow cache clear to clean up. */ }
  }
}

export async function probeSchema(ctx, input = {}) {
  return withBridge(ctx, false, async (client, options) => {
    const response = await client.callTool({
      name: 'search_objects',
      arguments: {
        object_type: input.objectType ?? 'table', pattern: input.pattern ?? '%',
        detail_level: 'names', limit: 100,
      },
    }, undefined, options);
    if (response.isError) throw new Error();
    const data = response.structuredContent ?? JSON.parse(response.content?.[0]?.text ?? '{}');
    if (data.success !== true || !Array.isArray(data.data?.results)) throw new Error();
    return redactSchema(data.data, ctx.config.dsn);
  });
}

// This path is private to the desktop. Neither a statement nor a row limit
// comes from the caller. Only base tables from the current catalog are eligible.
export async function previewDatabase(ctx, request) {
  const { parseDsn } = await import('./config.mjs');
  const parsed = parseDsn(ctx.config.dsn);
  if (!parsed || dsnStatus(ctx.config) !== 'valid' || !validTimeout(ctx.config.queryTimeoutMs)) throw new Error('Invalid connection');
  const { schema, table } = request;
  if (parsed.type === 'sqlite') {
    const { Worker } = await import('node:worker_threads');
    return new Promise((resolve, reject) => {
      ctx.signal.throwIfAborted();
      const worker = new Worker(new URL('./sqlite-preview.mjs', import.meta.url), {
        workerData: { file: parsed.file, schema, table, timeout: ctx.config.queryTimeoutMs },
        execArgv: [], resourceLimits: { maxOldGenerationSizeMb: 64 },
      });
      const signal = AbortSignal.any([ctx.signal, AbortSignal.timeout(ctx.config.queryTimeoutMs)]);
      const cancel = () => { void worker.terminate(); reject(new Error('Read timed out')); };
      signal.addEventListener('abort', cancel, { once: true });
      worker.once('message', resolve);
      worker.once('error', error => reject(error.code === 'SQLITE_ACTIVE_WAL'
        ? new PluginError('PLUGIN_SQLITE_ACTIVE_WAL', 'Active SQLite WAL')
        : new Error('Cannot open database')));
      worker.once('exit', () => {
        signal.removeEventListener('abort', cancel);
        reject(new Error('Read interrupted'));
      });
    });
  }
  return withBridge(ctx, true, async (client, options) => {
    async function read(sql) {
      const result = await client.callTool({ name: 'execute_sql', arguments: { sql } }, undefined, options);
      if (result.isError) throw new Error('Read failed');
      const body = result.structuredContent ?? JSON.parse(result.content[0].text);
      const rows = body.data?.statements?.[0]?.rows;
      if (!body.success || !Array.isArray(rows)) throw new Error('Invalid response');
      return rows;
    }
    const mysql = parsed.type === 'mysql';
    const mssql = parsed.type === 'sqlserver';
    const list = await read("SELECT table_schema AS owner_name, table_name AS object_name FROM information_schema.tables WHERE table_type='BASE TABLE' AND table_schema NOT IN ('pg_catalog','information_schema','mysql','performance_schema','sys') ORDER BY table_schema, table_name");
    const tables = list.map(row => ({ schema: row.owner_name, table: row.object_name }));
    if (!table) return { tables };
    if (!tables.some(t => t.schema === schema && t.table === table) ||
      ![schema, table].every(part => typeof part === 'string' && /^[\p{L}\p{N}_ $-]+$/u.test(part))) throw new Error('Invalid table');
    // PostgreSQL hides information_schema.table_constraints from SELECT-only
    // roles. Resolve keys and comments from its catalog without elevated access.
    const columns = parsed.type === 'postgres' ? await read(`SELECT a.attname AS field_name,
      pg_catalog.format_type(a.atttypid, a.atttypmod) AS field_type,
      CASE WHEN a.attnotnull THEN 'NO' ELSE 'YES' END AS nullable_flag,
      CASE WHEN EXISTS (SELECT 1 FROM pg_catalog.pg_constraint k WHERE k.conrelid=r.oid
        AND k.contype='p' AND a.attnum=ANY(k.conkey)) THEN 1 ELSE 0 END AS primary_flag,
      pg_catalog.col_description(r.oid,a.attnum) AS field_comment
      FROM pg_catalog.pg_attribute a JOIN pg_catalog.pg_class r ON a.attrelid=r.oid
      JOIN pg_catalog.pg_namespace n ON n.oid=r.relnamespace
      WHERE n.nspname='${schema}' AND r.relname='${table}' AND a.attnum>0 AND NOT a.attisdropped ORDER BY a.attnum`)
      : await read(`SELECT c.column_name AS field_name, c.data_type AS field_type, c.is_nullable AS nullable_flag,
      CASE WHEN EXISTS (SELECT 1 FROM information_schema.table_constraints t JOIN information_schema.key_column_usage k
      ON k.constraint_name=t.constraint_name AND k.table_schema=t.table_schema AND k.table_name=t.table_name
      WHERE t.constraint_type='PRIMARY KEY' AND t.table_name=c.table_name AND t.table_schema=c.table_schema AND k.column_name=c.column_name)
      THEN 1 ELSE 0 END AS primary_flag${mysql ? ', c.column_comment AS field_comment' :
        `, (SELECT CAST(ep.value AS NVARCHAR(4000)) FROM sys.extended_properties ep
          WHERE ep.class=1 AND ep.name='MS_Description' AND ep.major_id=OBJECT_ID('${schema}.${table}')
          AND ep.minor_id=COLUMNPROPERTY(ep.major_id,c.column_name,'ColumnId')) AS field_comment`}
      FROM information_schema.columns c WHERE c.table_schema='${schema}' AND c.table_name='${table}' ORDER BY c.ordinal_position`);
    const quote = name => mysql ? '`' + name + '`' : mssql ? '[' + name + ']' : '"' + name + '"';
    const rows = await read(`SELECT ${mssql ? 'TOP (20) ' : ''}* FROM ${quote(schema)}.${quote(table)}${mssql ? '' : ' LIMIT 20'}`);
    return { columns: columns.map(c => ({ name: c.field_name, type: c.field_type,
      nullable: c.nullable_flag === 'YES', primary: Number(c.primary_flag) === 1, comment: c.field_comment })),
      rows: rows.slice(0, 20).map(row => columns.map(c => row[c.field_name])) };
  });
}
