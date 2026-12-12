import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mainTabs, sectionFor, validPins } from '../modules/navigation';
import { usePluginMarketplace } from '../composables/usePluginMarketplace';

test('legacy destinations keep their primary section', () => {
  assert.deepEqual(mainTabs.map(tab => tab.label), ['工作台', '待办', '资料', '工具', '监控']);
  for (const id of ['sources-feishu', 'sources-other', 'feishu-cli']) assert.equal(sectionFor(id), 'library');
  for (const id of ['runtime', 'cockpit']) assert.equal(sectionFor(id), 'cockpit');
  for (const id of ['setup', 'skills-hub', 'plugins-hub', 'plugin/custom']) assert.equal(sectionFor(id), 'tools');
});

test('restored pins and manual pinning share a three-item limit', () => {
  const ids = ['dbhub', 'sentry-observability', 'plugin/custom', 'setup'];
  assert.deepEqual(validPins(['feishu-cli', null, 'toolchain', ...ids]), ids.slice(0, 3));
  assert.deepEqual(validPins({}), []);
  const market = usePluginMarketplace(() => undefined);
  for (const id of ids) market.arrange(id, 'pin');
  assert.deepEqual(market.pins.value, ids.slice(0, 3).reverse());
  market.arrange('sentry-observability', 'pin');
  market.arrange('setup', 'pin');
  assert.deepEqual(market.pins.value, ['setup', 'plugin/custom', 'dbhub']);
});
