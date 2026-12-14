import { DatabaseSync } from 'node:sqlite';
import { parentPort, workerData } from 'node:worker_threads';
import { pathToFileURL } from 'node:url';
import { existsSync } from 'node:fs';

const { file, schema, table, timeout } = workerData;
// Immutable snapshots never create a journal, WAL or shared-memory sidecar.
// Do not offer an inconsistent snapshot of an active WAL database.
if (existsSync(file + '-wal')) throw Object.assign(new Error('Active SQLite WAL'), { code: 'SQLITE_ACTIVE_WAL' });
if (file === ':memory:' || existsSync(file + '-journal')) throw new Error('Busy database');
const db = new DatabaseSync(pathToFileURL(file).href + '?mode=ro&immutable=1', {
  readOnly: true, allowExtension: false, timeout,
});
try {
  db.exec('PRAGMA query_only=ON; PRAGMA trusted_schema=OFF; PRAGMA temp_store=MEMORY');
  const tables = db.prepare("SELECT schema, name AS 'table' FROM pragma_table_list WHERE schema='main' AND type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name").all();
  if (!table) parentPort.postMessage({ tables });
  else {
    if (schema !== 'main' || !tables.some(t => t.table === table)) throw new Error('Unknown table');
    const fields = db.prepare('SELECT * FROM pragma_table_xinfo(?) WHERE hidden<>1 ORDER BY cid').all(table);
    const columns = fields.map(c => ({ name: c.name, type: c.type || '—', nullable: !c.notnull && !c.pk, primary: !!c.pk }));
    const statement = db.prepare('SELECT * FROM main."' + table.replaceAll('"', '""') + '" LIMIT 20');
    statement.setReadBigInts(true);
    const rows = statement.all().map(row => columns.map(({ name }) => {
      const value = row[name];
      return value instanceof Uint8Array ? '[' + value.length + ' 字节]' : value === null ? null : String(value).slice(0, 512);
    }));
    parentPort.postMessage({ columns, rows });
  }
} finally { db.close(); }
