// Private desktop bridge. Keep the public harness command and its report unchanged.
import { harnessHost, loadAiHarness, requireHarnessPlugin } from '../plugins/ai-harness-adapter.js';

const [, , request, project, binary, disabled, detected] = process.argv;
const selected = /^(disconnect|connect):([a-z-]+)$/.exec(request);
const action = selected ? (selected[1] === 'disconnect' ? 'sync' : 'on') : request;
if (action !== 'status' && action !== 'sync' && action !== 'on' && action !== 'off') {
  throw new Error('未知的接入操作');
}
if (project) requireHarnessPlugin(project);
const adapter = await loadAiHarness();
const report = await adapter.configureHarness({ ...await harnessHost(), desktopAgents: JSON.parse(detected),
  desktopClient: selected ? { agent: selected[2], disconnect: selected[1] === 'disconnect' } : undefined },
  action, project || undefined, binary, disabled ? disabled.split(',').filter(Boolean) : undefined);
console.log(JSON.stringify(report));
