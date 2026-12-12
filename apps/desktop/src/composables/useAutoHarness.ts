import { computed, onUnmounted, ref, watch, type Ref } from 'vue';
import { configureHarness, detectInstalledAgents, isTauriRuntime, type HarnessReport } from './useShadowBridge';
import { clientSummary } from '../modules/desktopFeedback';

export function useAutoHarness(project: Ref<string>, disabled: Ref<string>, enabled: Readonly<Ref<boolean>>) {
  const report = ref<HarnessReport | null>(null);
  const error = ref('');
  const busy = ref(false);
  const installed = ref<Record<string, boolean>>({});
  const clients = computed(() => clientSummary(installed.value, report.value));
  let started = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue = Promise.resolve();
  let latest = 0;
  function run(action: 'connect' | Parameters<typeof configureHarness>[0]) {
    if (!isTauriRuntime() || !enabled.value) return;
    const target = project.value.trim();
    if (!target) return;
    const groups = disabled.value;
    const generation = ++latest;
    busy.value = true;
    queue = queue.then(async () => {
      try {
        if (!enabled.value || generation !== latest || target !== project.value.trim()) return;
        const detected = await detectInstalledAgents();
        if (generation !== latest || target !== project.value.trim()) return;
        const operation = action === 'connect' ? (report.value?.enabled === false ? 'on' : 'sync') : action;
        const result = await configureHarness(operation, target, groups);
        if (generation === latest) {
          installed.value = detected;
          report.value = result;
          error.value = '';
        }
      } catch (e) { if (generation === latest) { report.value = null; error.value = String(e); } }
      finally { if (generation === latest) busy.value = false; }
    });
    return queue;
  }
  watch([project, disabled, enabled], ([target, , isEnabled], [previous]) => {
    clearTimeout(timer);
    if (!isEnabled || target !== previous) {
      latest++;
      report.value = null;
      installed.value = {};
      error.value = '';
      busy.value = false;
    }
    if (started && isEnabled) timer = setTimeout(() => run('sync'), 200);
  }, { flush: 'sync' });
  onUnmounted(() => { started = false; clearTimeout(timer); });
  const details = computed(() => {
    if (busy.value) return '正在检查本机 AI 工具…';
    if (error.value) return '无法确认接入状态，请重新检查。';
    if (!report.value) return '尚未检查本机 AI 工具。';
    if (!report.value.enabled && Object.values(installed.value).some(Boolean)) return '一键接入会同时开启启动时自动接入。';
    return clients.value.summary;
  });
  function stop() {
    started = false;
    clearTimeout(timer);
    latest++;
    report.value = null;
    busy.value = false;
  }
  return { stop, installed, clients, error, report, busy, details, run, start() { started = true; run('sync'); } };
}
