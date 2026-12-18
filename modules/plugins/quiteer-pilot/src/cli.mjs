#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { doctor, resolveQpilotBinary, runQpilotAction } from './doctor.mjs';

const execFileAsync = promisify(execFile);
const args = process.argv.slice(2);
const cmd = args[0] || 'doctor';

async function main() {
  if (cmd === 'doctor') {
    const checks = await doctor({}, {});
    if (args.includes('--checks')) {
      process.stdout.write(JSON.stringify(checks));
      return;
    }
    const status = checks.some((c) => c.status === 'fail') ? 'fail' : checks.some((c) => c.status === 'warn') ? 'warn' : 'pass';
    process.stdout.write(JSON.stringify({ id: 'quiteer-pilot', status, checks }, null, 2));
    return;
  }

  if (cmd === 'upgrade' || cmd === 'install-skill') {
    const res = await runQpilotAction({}, cmd, {});
    process.stdout.write(JSON.stringify(res, null, 2));
    return;
  }

  const bin = resolveQpilotBinary({});
  const passthrough = args.filter((a, idx) => a !== '--project' && args[idx - 1] !== '--project');
  const { stdout, stderr } = await execFileAsync(bin, passthrough, {
    timeout: 30_000,
    windowsHide: true,
  });
  if (stdout) process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr);
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
