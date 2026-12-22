import assert from 'node:assert/strict';
import test from 'node:test';
import { TelemetryTracker } from '../src/telemetry/tracker.js';

test('records tool calls with caller, duration, status and files', () => {
  const tracker = new TelemetryTracker();
  const ok = tracker.record({ caller: 'codex', tool: 'get_project_context', durationMs: 5 });
  assert.equal(ok.status, 'ok');
  assert.equal(ok.caller, 'codex');
  const errors = tracker.record({ caller: 'cursor', tool: 'pull_source', durationMs: 12, errorCount: 2, files: ['a.ts'] });
  assert.equal(errors.status, 'errors');
  assert.deepEqual(errors.files, ['a.ts']);
  const blocked = tracker.record({ tool: 'plugin_command', durationMs: 1, blocked: true });
  assert.equal(blocked.status, 'blocked');
  const snapshot = tracker.getSnapshot();
  assert.equal(snapshot.totalCalls, 3);
  assert.equal(snapshot.byCaller.codex, 1);
  assert.equal(snapshot.byCaller.cursor, 1);
  assert.equal(snapshot.byCaller.unknown, 1);
  assert.equal(snapshot.recentEvents[0].tool, 'plugin_command');
  assert.ok(!('estimatedTokensSaved' in snapshot));
});
