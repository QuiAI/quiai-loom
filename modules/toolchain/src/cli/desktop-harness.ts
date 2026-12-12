// Private desktop bridge. Keep the public harness command and its report unchanged.
import { harnessHost, loadAiHarness, requireHarnessPlugin } from '../plugins/ai-harness-adapter.js';

const [, , action, project, binary, disabled, detected] = process.argv;
if (action !== 'status' && action !== 'sync' && action !== 'on' && action !== 'off') {
  throw new Error('未知的接入操作');
}
if (project) requireHarnessPlugin(project);
const adapter = await loadAiHarness();
const report = await adapter.configureHarness({ ...await harnessHost(), desktopAgents: JSON.parse(detected) },
  action, project, binary, disabled.split(',').filter(Boolean));
console.log(JSON.stringify(report));
