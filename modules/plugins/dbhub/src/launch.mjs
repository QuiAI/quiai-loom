import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [mode, entry, rawTimeout, config, view] = process.argv.slice(2);
const timeout = Number(rawTimeout);
if (mode !== '--readonly' || !entry || !config || !process.env.LOOM_DBHUB_DSN ||
    !Number.isInteger(timeout) || timeout < 1 || timeout > 120_000) {
  process.exitCode = 1;
} else {
  // DBHub 2.x applies read-only restrictions through its TOML tool allowlist.
  // CLI/MCP stay search-only. The desktop uses a separate capped reader.
  const toml = [
    '[[sources]]',
    'id = "loom"',
    'dsn = "\x24{LOOM_DBHUB_DSN}"',
    'query_timeout = ' + Math.ceil(timeout / 1000),
    '[[tools]]',
    ...(view === 'preview'
      ? ['name = "execute_sql"', 'readonly = true', 'max_rows = 1000']
      : ['name = "search_objects"']),
    'source = "loom"',
    '',
  ].join('\n');
  try {
    writeFileSync(config, toml, { flag: 'wx', mode: 0o600 });
    process.argv = [process.execPath, entry, '--transport', 'stdio', '--config', config];
    await import(pathToFileURL(entry).href);
  } catch {
    process.exitCode = 1;
  }
}
