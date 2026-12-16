<script setup lang="ts">
import { pluginPaletteCommands } from './modules/pluginPaletteCommands';
import type { DaemonHealthResult, GetDiagnosticsResult, TelemetrySnapshot } from '@shadow/protocol';
import { usePluginMarketplace } from './composables/usePluginMarketplace';
import { createPluginMarketplaceApi } from './services/pluginMarketplaceApi';
import { watchDisabledPlugin } from './composables/useShadowBridge';
import { useRoleOnboarding } from './composables/useRoleOnboarding';
import { mainTabs, monitorTabs, sectionFor, validPins, pinLimit } from './modules/navigation';
import { type RolePreset, metaFor } from './modules/pluginCatalogMeta';
import SourceLibraryPage from './components/SourceLibraryPage.vue';
import { sourcePages } from './modules/source-pages';
import { enterPopover } from './popover-focus';
import { SAlert, SIcon, SPopover, SButton, SCard, SClipboard, SConfigProvider, SDialog, SEmpty, SInput, SLabel, SList, SListItem, SScrollArea, SSegment, SSelect, SSeparator, SSwitch, STable, STag, toast, type TableColumn } from '@vean/ui';
import { computed, defineAsyncComponent, nextTick, onMounted, onUnmounted, ref, watch, type Ref } from 'vue';
import {
  createSafetySnapshot,
  configureDeepSeek,
  isTauriRuntime,
  killProcessByPid,
  listGitWorktrees,
  listSafetySnapshots,
  hideMainToTray,
  listenTrayEvents,
  notifyDesktop,
  queryDaemonHealth,
  queryTelemetry,
  queryDiagnostics,
  readProjectRules,
  runProjectPreflight,
  scanListeningPorts,
  startManagedDaemon,
  manageLanhuCatalog,
  stopManagedDaemon,
  syncProjectRules,
  triggerIncrementalLint,
  updateTrayStatus,
  writeAgentConfig,
  type GitWorktreeEntry,
  type ListeningPortEntry,
  type PreflightReport,
  type ProjectRulesState,
  type SafetySnapshotEntry,
  queryAllTodos,
  type TodoGroup,
  createWorkspaceTodo,
  editWorkspaceTodoItem,
  removeWorkspaceTodoItem,
  detectRuntimePrereqs,
  runStartupSelfCheck,
  openWorkspaceSourceLink,
  saveWorkspaceSource,
  removeWorkspaceSource,
  type WorkspaceSourceItem,
  pickWorkspaceDirectory,
  loadWorkspacesRegistry,
  saveWorkspacesRegistry,
  type RegisteredWorkspace,
  getFeishuSessionStatus,
  manageFeishuCli,
  startRealFeishuQrLogin,
  logoutFeishu,
  type FeishuSessionState,
  type FeishuProgress,
  queryFileLocks,
  unlockFileLock,
  queryBranchOverlaps,
  type FileLockEntry,
  type BranchOverlapEntry,
  dbGetAllSettings,
  dbSetSetting,
  dbSyncTelemetry,
  dbQueryTelemetryHistory,
  dbSyncTodos,
  type RuntimePrereqs,
  type StartupSelfCheckResult,
  type TodoAttachmentItem,
} from './composables/useShadowBridge';
import { buildAgentAdapterGuides, computeDisabledCapabilities, DEFAULT_AGENT_BUNDLE_OPTIONS, selectExternalMcp, type AgentAdapterId } from './modules/agent-adapters';
import { DESKTOP_MODULES } from './modules/registry';
import SentryBinding from './components/plugins/SentryBinding.vue';
import SentryPage from './components/plugins/SentryPage.vue';
import DatabasePage from './components/plugins/DatabasePage.vue';
import SkillsLibrary from './components/SkillsLibrary.vue';
import GlobalOverview from './components/GlobalOverview.vue';
import FeishuTasksCard from './components/FeishuTasksCard.vue';
import FeishuConnection, { type FeishuAction } from './components/FeishuConnection.vue';
import { desktopRead } from './modules/desktopRead';
import ConfirmActionDialog, { type ConfirmationRequest } from './components/ConfirmActionDialog.vue';
import { defaultDesktopTheme, storedDesktopTheme, themeKey } from './desktop-theme';
import { plainText } from './modules/desktopFeedback';
import { recoveryNotice } from './components/plugins/pluginHealth';
import { useAutoHarness } from './composables/useAutoHarness';
import DesktopThemeControls from './components/DesktopThemeControls.vue';
import DesktopUpdater from './components/DesktopUpdater.vue';
import DesktopPageHeader from './components/DesktopPageHeader.vue';
import DesktopShell from './components/DesktopShell.vue';
import OnboardingModal from './components/OnboardingModal.vue';
import DesktopSettings from './components/DesktopSettings.vue';
import type { PaletteCommand } from './components/CommandPalette.vue';
import DesktopMetrics from './components/DesktopMetrics.vue';
import DesktopDiagnostics from './components/DesktopDiagnostics.vue';
import { pluginIcon } from './components/plugins/pluginIcons';
import { navigationIcon } from './components/navigationIcons';
import { formatBytes, lanhuLocalOnly, lanhuStorageError, marketState } from './modules/pluginMarketplace';
import CockpitPanel from './components/CockpitPanel.vue';
import { canCreateGitSnapshot, normalizeWorkspacePath } from './modules/snapshot-availability';
import WorkspaceOverview from './components/WorkspaceOverview.vue';
import { formatTokens } from './modules/telemetry-display';
import type { TodoSubmission } from './components/TodoComposerModal.vue';
import { availableTodoScope } from './components/todoScope';
import WorkspaceTodoList, { type ScopedTodo, type TodoViewMode } from './components/WorkspaceTodoList.vue';

const urlParams = new URLSearchParams(window.location.search);
const PluginMarketplace = defineAsyncComponent(() => import('./components/plugins/PluginMarketplace.vue'));
const TodoComposerModal = defineAsyncComponent(() => import('./components/TodoComposerModal.vue'));
const startup = defineProps<{ hadPreferences: boolean }>();
const themeOpen = ref(false);
const activeTab = ref('overview');
const desktopVersion = import.meta.env.DEV ? 'v0.4.5 开发版' : 'v0.4.5';
const activeAgent = ref<AgentAdapterId>('claude-code');
// Only an explicit launch target selects a workspace. Never fall back to cwd or the first registry entry.
const projectRoot = ref(urlParams.get('project') || '');
const currentWorkspaceKey = 'quiteer-loom:current-workspace-folder';
const notificationsEnabled = ref(localStorage.getItem('quiteer_notify') !== '0');
const shortcutsEnabled = ref(true);
const aiView = ref('clients');

const health = ref<DaemonHealthResult | null>(null);
const folderHealthMap = ref<Record<string, DaemonHealthResult | null>>({});
const diagResult = ref<GetDiagnosticsResult | null>(null);
const preflight = ref<PreflightReport | null>(null);
const telemetry = ref<TelemetrySnapshot | null>(null);
let pollTimer: number | null = null;
let pollInFlight = false;
const scanning = ref(false);
const lintError = ref('');
let observingDaemon = false;

const diagnosticNotice = computed(() => {
  if (!health.value) return loading.value ? '正在连接本地服务' : '未连接本地服务';
  if (scanning.value) return '正在扫描代码';
  if (lintError.value) return '代码扫描未完成，请重试。';
  const result = diagResult.value;
  if (!result?.engineStatus) return '尚未取得诊断结果';
  if (result.typecheckFreshness?.status === 'not_covered') return '部分文件暂未纳入检查';
  if (result.typecheckFreshness && !['complete', 'not_applicable'].includes(result.typecheckFreshness.status)) return '类型检查尚未完成，请重试。';
  if (result.lintFailure) return '代码扫描未完成，请重试。';
  for (const engine of [result.engineStatus.lint, result.engineStatus.typecheck]) {
    if (!engine.active || engine.status === 'error' || engine.status === 'disabled') {
      return engine.status === 'disabled' ? '部分检查未启用' : '检查工具暂不可用，请重新扫描。';
    }
    if (engine.status === 'running' || engine.status === 'idle') return `等待 ${engine.name} 完成检查`;
  }
  if (!result.engineStatus.typecheck.hasVerifiedResult) return '尚无已确认的类型检查结果';
  return '';
});
let lastErrorCount: number | null = null;
let lastLoopSignature = '';
const ports = ref<ListeningPortEntry[]>([]);
const rulesState = ref<ProjectRulesState>({ content: '', files: [] });
const selectedRuleTargets = ref<string[]>(['~/.codex/AGENTS.md', '~/.gemini/config/rules/quiteer-loom.md', '~/.claude/CLAUDE.md']);
const worktrees = ref<GitWorktreeEntry[]>([]);
const snapshots = ref<SafetySnapshotEntry[]>([]);
const snapshotLabel = ref('before-ai-edit');
// Keep the sidebar and runtime bound to the working directory while browsing another scope.
const pluginApi = createPluginMarketplaceApi();
const marketplace = usePluginMarketplace(() => projectRoot.value, pluginApi);
const marketScopeKey = 'quiteer-loom:market-scope';
const marketRoot = ref('');
function rememberedMarket() {
  const saved = localStorage.getItem(marketScopeKey);
  if (saved && workspaces.value.some(ws => workspaceFolders(ws).includes(saved))) return saved;
  if (saved && registryReady.value) localStorage.removeItem(marketScopeKey);
  return '';
}
const separateMarket = computed(() => activeTab.value === 'plugins-hub' && marketRoot.value !== projectRoot.value);
const otherMarket = usePluginMarketplace(() => separateMarket.value ? marketRoot.value : undefined, pluginApi);
const displayedMarket = computed(() => separateMarket.value ? otherMarket : marketplace);
const localOverrides = computed(() => marketplace.plugins.value.filter(plugin => plugin.toggleScope === 'override').map(plugin => plugin.id));
const detailId = ref('');
const enabledPlugins = computed(() => marketplace.runtimePlugins.value.filter(p => p.enabled));
const enabled = (id: string) => enabledPlugins.value.some(p => p.id === id);
const frontendDiagnosticsEnabled = computed(() => enabled('frontend-diagnostics'));
const tools = computed(() => enabledPlugins.value
  .filter(plugin => metaFor(plugin.id)?.page || plugin.navSlot)
  .map(plugin => {
    const meta = metaFor(plugin.id);
    const id = meta?.page ?? (plugin.navSlot ? 'plugin/' + plugin.navSlot.route : 'detail:' + plugin.id);
    return { id, label: meta?.label ?? plugin.navSlot?.title ?? plugin.name, state: marketState(plugin) };
  }));
const background = computed(() => enabledPlugins.value.filter(plugin => metaFor(plugin.id)?.surface === 'detail-only'));
const pinnedTools = computed(() => marketplace.pins.value.flatMap(id => {
  const tool = tools.value.find(item => item.id === id);
  return tool ? [{ id, label: tool.label, notice: tool.state.attention ? tool.state.label : undefined }] : [];
}));
function pluginForPage(id: string) {
  const route = sourcePages.find(page => page.id === id)?.pluginPage ?? id;
  return marketplace.runtimePlugins.value.find(p =>
    (metaFor(p.id)?.page ?? (p.navSlot && 'plugin/' + p.navSlot.route)) === route);
}
const activePlugin = computed(() => pluginForPage(activeTab.value));
const gitSafetyEnabled = computed(() => marketplace.runtimePlugins.value.some(plugin => plugin.id === 'git-safety' && plugin.enabled && plugin.status !== 'circuit_open' && !plugin.conflictNotice));
const portRadarEnabled = computed(() =>
  marketplace.runtimePlugins.value.some(plugin => plugin.id === 'port-radar' && plugin.enabled && plugin.status !== 'circuit_open' && !plugin.conflictNotice));
const snapshotReady = computed(() => canCreateGitSnapshot(
  projectRoot.value, health.value?.projectRoot, gitSafetyEnabled.value, loading.value,
));

const loading = ref(false);
const errorMsg = ref<string | null>(null);
const copiedKey = ref<string | null>(null);
const copyConfigIcon = {
  width: 24,
  height: 24,
  body: '<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></g>',
};
const copiedConfigIcon = {
  width: 24,
  height: 24,
  body: '<path d="m5 12 4 4L19 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
};
const desktopUpdater = ref<InstanceType<typeof DesktopUpdater> | null>(null);
let unlistenTray: (() => void) | null = null;

const activeModule = computed(
  () => DESKTOP_MODULES.find((m) => m.id === activeTab.value) ?? DESKTOP_MODULES[0],
);
watch(projectRoot, () => {
  observingDaemon = false;
  rulesState.value = { content: '', files: [] };
  lintError.value = '';
  scanning.value = false;
  worktrees.value = [];
  snapshots.value = [];
  shieldRefresh = undefined;
  lockReadError.value = '';
  fileLocks.value = [];
  branchOverlaps.value = [];
  overlapWarnings.value = [];
  ports.value = [];
  void refreshGitSafety();
  loading.value = false;
  health.value = null;
  telemetry.value = null;
  diagResult.value = null;
  preflight.value = null;
  lightboxSrc.value = null;
  pendingConfirmation.value = null;
  lastErrorCount = null;
  lastLoopSignature = '';
}, { flush: 'sync' });
const INTEGRATION_SWITCHES: Array<{ key: keyof typeof DEFAULT_AGENT_BUNDLE_OPTIONS; label: string; desc: string; tag: string }> = [
  { key: 'enableDiagnostics', label: '实时检查代码', desc: '检查代码规范和类型错误', tag: '核心' },
  { key: 'enableRepoMap', label: '了解项目结构', desc: '快速查看目录和主要代码定义', tag: 'Rust' },
  { key: 'enableIpcAndImpact', label: '分析改动影响', desc: '找出受改动影响的调用位置', tag: '静态' },
  { key: 'enableWorkspaceTodos', label: '工作区待办队列', desc: '记录图文待办，检查通过后提醒', tag: '协作' },
  { key: 'enableGitSnapshots', label: 'Git 安全快照', desc: '创建可恢复的备份，不改变当前分支', tag: '安全' },
  { key: 'enablePluginsHub', label: '插件', desc: '飞书 / 蓝湖原型等插件', tag: '扩展' },
  { key: 'includeChromeDevTools', label: 'Chrome DevTools MCP', desc: '让 Agent 直接读取控制台、DOM 与网络请求', tag: '推荐' },
  { key: 'includeModernWebGuidance', label: 'Modern Web Guidance', desc: 'Chrome 官方现代 Web 平台最佳实践 Skill', tag: 'Skill' },
  { key: 'includeWindowsMcp', label: 'Windows 桌面操控 (Windows-MCP)', desc: 'CursorTouch/Windows-MCP · 基于 UIA 无障碍树精准操作 Win 窗口', tag: 'Win' },
  { key: 'includeMacPeekaboo', label: 'macOS 桌面操控 (Peekaboo)', desc: 'openclaw/Peekaboo · 24 个原生 macOS 无障碍与截图操控工具', tag: 'macOS' },
];
const runtimePrereqs = ref<RuntimePrereqs>({ node: true, npx: true, uvx: false, bundledSidecar: true });
const selfCheckError = ref('');
const selfCheck = ref<StartupSelfCheckResult | null>(null);
const pendingConfirmation = ref<ConfirmationRequest | null>(null);

function requestConfirm(request: ConfirmationRequest): void {
  pendingConfirmation.value = request;
}

function dismissConfirmDialog(): void {
  pendingConfirmation.value = null;
}

async function acceptConfirmDialog(): Promise<void> {
  const request = pendingConfirmation.value;
  dismissConfirmDialog();
  try { await request?.onConfirm(); }
  catch (err) { showToast(String(err)); }
}
async function triggerSelfCheck(manual = false): Promise<void> {
  if (!isTauriRuntime()) return;
  selfCheckError.value = '';
  try { selfCheck.value = await runStartupSelfCheck(); }
  catch (err) { selfCheck.value = null; selfCheckError.value = String(err); return; }
  if (manual) showToast(selfCheck.value.items.length
    ? `启动自检完成：${selfCheck.value.items.filter((i) => i.ok).length}/${selfCheck.value.items.length} 项通过`
    : '请在桌面端运行环境自检');
}
const isWindows = /Windows/i.test(navigator.userAgent);
const isMac = /Macintosh/i.test(navigator.userAgent);
const nativeMcpAvailable = isWindows || isMac;
const integrationToggles = ref<typeof DEFAULT_AGENT_BUNDLE_OPTIONS>({
  ...DEFAULT_AGENT_BUNDLE_OPTIONS,
  includeWindowsMcp: isWindows,
  includeMacPeekaboo: isMac,
});
const visibleIntegrationSwitches = INTEGRATION_SWITCHES
  .filter(item => item.key !== (isMac ? 'includeWindowsMcp' : 'includeMacPeekaboo'))
  .map(item => item.key === 'includeWindowsMcp' && !nativeMcpAvailable
    ? { ...item, label: '桌面原生操控 MCP', desc: '支持 Windows 与 macOS。', tag: '平台', unavailable: true }
    : { ...item, unavailable: false });
const disabledCapabilities = computed(() => computeDisabledCapabilities(integrationToggles.value).join(','));
const dshExternalMcp = computed(() => Object.keys(selectExternalMcp({
  ...integrationToggles.value,
  includeWindowsMcp: isWindows && integrationToggles.value.includeWindowsMcp,
  includeMacPeekaboo: isMac && integrationToggles.value.includeMacPeekaboo,
  externalMcp: runtimePrereqs.value.externalMcp,
})).join(','));
const dshCommand = ref('');
const dshError = ref('');
const dshBusy = ref(false);
watch([projectRoot, disabledCapabilities, dshExternalMcp], () => { dshCommand.value = ''; dshError.value = ''; });
async function generateDshSetup() {
  const project = projectRoot.value;
  const disabled = disabledCapabilities.value;
  const externalMcp = dshExternalMcp.value;
  if (!project || dshBusy.value) return;
  dshBusy.value = true;
  dshCommand.value = '';
  dshError.value = '';
  try {
    const command = await configureDeepSeek(project, disabled, externalMcp);
    if (project === projectRoot.value && disabled === disabledCapabilities.value && externalMcp === dshExternalMcp.value) {
      dshCommand.value = command;
    }
  } catch (error) {
    if (project === projectRoot.value && disabled === disabledCapabilities.value && externalMcp === dshExternalMcp.value) {
      dshError.value = String(error);
    }
  } finally { dshBusy.value = false; }
}
const enabledIntegrationCount = computed(
  () => visibleIntegrationSwitches.filter(s => !s.unavailable && integrationToggles.value[s.key]).length,
);
function toggleIntegration(key: keyof typeof DEFAULT_AGENT_BUNDLE_OPTIONS): void {
  integrationToggles.value[key] = !integrationToggles.value[key];
}
function enableAllIntegrations(): void {
  for (const item of visibleIntegrationSwitches) {
    if (!item.unavailable) integrationToggles.value[item.key] = true;
  }
  showToast('已开启当前工具的全部集成能力');
}
const autoHarness = useAutoHarness(projectRoot, disabledCapabilities, computed(() => enabledPlugins.value.some(p => p.id === 'ai-harness' && p.status !== 'circuit_open')));
const agentGuides = computed(() =>
  buildAgentAdapterGuides(projectRoot.value, {
    ...integrationToggles.value,
    externalMcp: runtimePrereqs.value.externalMcp,
    mcpCommand: runtimePrereqs.value.mcpCommand || undefined,
    mcpPrefixArgs: runtimePrereqs.value.mcpServerPath ? [runtimePrereqs.value.mcpServerPath] : undefined,
  }),
);
const currentAgentGuide = computed(
  () => agentGuides.value.find((g) => g.id === activeAgent.value) ?? agentGuides.value[0],
);
const clientGuides = computed(() => (['codex', 'claude-code', 'cursor', 'antigravity', 'deepseek', 'workbuddy'] as const)
  .flatMap(id => agentGuides.value.filter(guide => guide.id === id))
  .map(guide => ({
    ...guide,
    configPath: guide.id === 'deepseek' ? '~/.dsh/cordis.patch.yml'
      : guide.blocks.find(block => block.format === 'JSON' || block.format === 'TOML')?.targetPath,
  })));

const clientConfigPath = computed(() => clientGuides.value.find(g => g.id === activeAgent.value)?.configPath);
const { clients, installed: installedAgents } = autoHarness;
async function refreshClients() {
  const project = projectRoot.value;
  const checkOnly = !autoHarness.report.value || clients.value.ready || !Object.values(installedAgents.value).some(Boolean);
  await autoHarness.run(checkOnly ? 'status' : 'connect');
  if (project === projectRoot.value && !autoHarness.busy.value) showToast(autoHarness.details.value);
}

async function recoverPlugin(pluginId: string) {
  const project = projectRoot.value;
  const response = await marketplace.run({ action: 'recover', pluginId });
  if (project !== projectRoot.value) return;
  if (!response || response.warning) return showToast(marketplace.error.value || '恢复未完成，请重试。');
  const notice = recoveryNotice(response.snapshot.plugins.find(p => p.id === pluginId));
  showToast(response.source === 'mock' ? '演示 · ' + notice : notice);
}

async function changeClient(id: AgentAdapterId, disconnect: boolean) {
  const root = projectRoot.value;
  await autoHarness.run(disconnect ? `disconnect:${id}` : `connect:${id}`);
  if (root !== projectRoot.value) return;
  const verified = clients.value.verified.includes(id);
  if (autoHarness.error.value || clients.value.problems(id).length || verified === disconnect) {
    showToast('操作未完成，请查看配置并重试。');
  } else showToast(disconnect ? '已断开并恢复原配置' : '已接入');
}

async function showClientConfig(id: AgentAdapterId) {
  activeAgent.value = id;
  aiView.value = 'mcp';
  await nextTick();
  document.getElementById('client-configuration')?.focus();
}

function toggleNotifications(): void {
  notificationsEnabled.value = !notificationsEnabled.value;
  localStorage.setItem('quiteer_notify', notificationsEnabled.value ? '1' : '0');
  void dbSetSetting('notify', notificationsEnabled.value ? '1' : '0').catch(err => showToast(String(err)));
  showToast(notificationsEnabled.value ? '已开启桌面系统通知' : '已静音桌面系统通知');
}

function pushNotify(title: string, body: string): void {
  if (notificationsEnabled.value) {
    void notifyDesktop(title, body);
  }
}

function showToast(msg: string): void {
  toast(plainText(msg), { id: 'desktop-feedback', duration: 2600 });
}

const startingFolders = ref(new Set<string>());
const folderFailures = ref<Record<string, string>>({});
const probingFolders = new Map<string, symbol>();

async function startFolder(folder: string, inBackground = false): Promise<void> {
  if (startingFolders.value.has(folder)) return;
  if (folder === projectRoot.value) return connectAndStart();
  probingFolders.delete(folder);
  startingFolders.value.add(folder);
  delete folderFailures.value[folder];
  try {
    await startManagedDaemon(folder, inBackground);
    folderHealthMap.value[folder] = await queryDaemonHealth(folder);
  } catch (err) {
    folderHealthMap.value[folder] = null;
    folderFailures.value[folder] = String(err);
  } finally {
    startingFolders.value.delete(folder);
  }
}

function refreshWorkspaceFoldersHealth(ws?: RegisteredWorkspace): void {
  if (!ws || activeTab.value !== 'workspaces' || document.hidden) return;
  for (const folder of workspaceFolders(ws)) {
    if (startingFolders.value.has(folder) || probingFolders.has(folder) || (folder === projectRoot.value && loading.value)) continue;
    const probe = Symbol();
    probingFolders.set(folder, probe);
    void queryDaemonHealth(folder).then(result => {
      if (probingFolders.get(folder) !== probe) return;
      folderHealthMap.value[folder] = result;
      delete folderFailures.value[folder];
    }, err => {
      if (probingFolders.get(folder) !== probe) return;
      folderHealthMap.value[folder] = null;
      if (String(err).includes('不兼容')) folderFailures.value[folder] = String(err);
    }).finally(() => {
      if (probingFolders.get(folder) === probe) probingFolders.delete(folder);
    });
  }
}

async function waitForLocalService(root: string) {
  for (const delay of [0, 200, 400, 800, 1200]) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay));
    if (projectRoot.value !== root || !observingDaemon) throw new Error('项目已切换');
    try { return await desktopRead(measureDaemonHealth(root), '本地服务仍在启动', 1500); }
    catch (error) { if (delay === 1200) throw error; }
  }
  throw new Error('本地服务未连接');
}

async function connectAndStart(): Promise<void> {
  const targetRoot = projectRoot.value;
  if (!targetRoot) {
    showToast('请在「工作区管理」中选择工作区');
    return;
  }
  observingDaemon = true;
  probingFolders.delete(targetRoot);
  delete folderFailures.value[targetRoot];
  lintError.value = '';
  loading.value = true;
  errorMsg.value = null;
  try {
    try {
      await desktopRead(startManagedDaemon(targetRoot), '本地服务仍在启动', 6000).catch(error => {
        if (!/启动|连接|超时|timeout|timed out|ECONNREFUSED|IPC/i.test(String(error))) throw error;
      });
    } finally {
      const owner = activeWorkspace.value;
      if (targetRoot === projectRoot.value && owner) {
        for (const folder of workspaceFolders(owner)) {
          if (folder !== targetRoot) void startFolder(folder, true);
        }
      }
    }
    if (targetRoot !== projectRoot.value) return;
    const h = await waitForLocalService(targetRoot);
    if (!marketplace.result.value || marketplace.error.value) void marketplace.refresh();
    const [d, pf, tel] = await desktopRead(Promise.all([
      queryDiagnostics(targetRoot), runProjectPreflight(targetRoot), queryTelemetry(targetRoot),
    ]), '本地服务未响应，请重试。');
    if (targetRoot !== projectRoot.value) return;
    health.value = h;
    folderHealthMap.value = { ...folderHealthMap.value, [targetRoot]: h };
    diagResult.value = d;
    preflight.value = pf;
    telemetry.value = tel;
    if (tel?.recentEvents?.length) {
      void dbSyncTelemetry(targetRoot, tel.recentEvents);
    }
    lastErrorCount = diagnosticNotice.value ? null : h.summary.errorCount;
    await updateTrayStatus(
      diagnosticNotice.value || `${h.summary.errorCount} 错误 · ${h.summary.warningCount} 警告 (${h.projectHash})`,
    );

  } catch (err) {
    if (targetRoot !== projectRoot.value) return;
    health.value = null;
    diagResult.value = null;
    folderHealthMap.value = { ...folderHealthMap.value, [targetRoot]: null };
    errorMsg.value = err instanceof Error ? err.message : String(err);
    folderFailures.value[targetRoot] = errorMsg.value;
    await updateTrayStatus('未连接本地服务');
  } finally {
    if (targetRoot === projectRoot.value) loading.value = false;
  }
}

async function stopCurrentDaemon(): Promise<void> {
  observingDaemon = false;
  probingFolders.delete(projectRoot.value);
  try {
    const targets = [projectRoot.value];
    const stopped = await Promise.allSettled(targets.map(f => stopManagedDaemon(f)));
    const failures = stopped.flatMap((result, i) => result.status === 'rejected' ? [targets[i] + '：' + String(result.reason)] : []);
    if (failures.length) {
      observingDaemon = true;
      throw new Error('部分本地服务停止失败：' + failures.join('、'));
    }
    health.value = null;
    diagResult.value = null;
    const cleared: Record<string, DaemonHealthResult | null> = { ...folderHealthMap.value };
    for (const f of targets) cleared[f] = null;
    folderHealthMap.value = cleared;
    await updateTrayStatus('已停止');
    showToast(targets.length > 1 ? `已停止工作区全部 ${targets.length} 个本地服务` : '已停止当前项目的本地服务');
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

async function runLintNow(): Promise<void> {
  if (!projectRoot.value) { showToast('检查代码前，请在「工作区管理」中选择工作区'); return; }
  if (!frontendDiagnosticsEnabled.value || !health.value || scanning.value || loading.value) return;
  const project = projectRoot.value;
  scanning.value = true;
  lintError.value = '';
  try {
    await triggerIncrementalLint(project);
    const result = await queryDiagnostics(project);
    if (project !== projectRoot.value) return;
    diagResult.value = result;
  } catch (err) {
    if (project === projectRoot.value) lintError.value = String(err);
  } finally {
    if (project === projectRoot.value) scanning.value = false;
  }
  if (project !== projectRoot.value) return;
  const message = diagnosticNotice.value || `增量 Lint 扫描完成，${diagResult.value?.summary.errorCount} 个错误`;
  showToast(message);
  await updateTrayStatus(message);
}

const portFilterMode = ref<'dev' | 'all'>('all');
const portSearch = ref('');

type PortKind = 'dev' | 'app' | 'system';

const KNOWN_PORT_HINTS: Record<number, string> = {
  135: 'Windows RPC 终结点映射',
  445: 'Windows SMB 文件共享',
  1420: 'Vite / Tauri 前端开发服务',
  3000: 'Node / Web 开发服务',
  3001: 'Node / Web 开发服务',
  4173: 'Vite Preview 预览服务',
  5040: 'Windows Connected Devices 服务',
  5173: 'Vite 开发服务器',
  5174: 'Vite 开发服务器',
  5357: 'Windows WSD 网络发现',
  7680: 'Windows 更新传递优化',
  8000: '本地 HTTP / API 服务',
  8080: '本地 Web / 代理服务',
  41928: 'Quiteer 飞书 OAuth 本地回调',
};

function classifyPort(p: ListeningPortEntry): { kind: PortKind; label: string; hint: string } {
  const cmd = p.command.toLowerCase();
  const isSystemProc =
    p.pid <= 4 ||
    ['system', 'svchost.exe', 'lsass.exe', 'services.exe', 'wininit.exe', 'spoolsv.exe', 'dashost.exe', 'searchindexer.exe', 'smss.exe', 'csrss.exe'].includes(cmd) ||
    [135, 445, 5040, 5357, 7680].includes(p.port);
  const isDevProc =
    ['node.exe', 'node', 'vite', 'electron.exe', 'electron', 'python.exe', 'python3', 'python', 'bun.exe', 'bun', 'deno.exe', 'deno', 'go.exe', 'java.exe', 'javaw.exe', 'ruby.exe', 'php.exe', 'cargo.exe', 'quiteer-desktop.exe', 'caddy.exe', 'nginx.exe', 'redis-server.exe', 'mysqld.exe', 'postgres.exe'].some((k) => cmd.includes(k)) ||
    p.port === 1420 ||
    p.port === 41928 ||
    (p.port >= 3000 && p.port <= 3999) ||
    (p.port >= 5170 && p.port <= 5199) ||
    (p.port >= 8000 && p.port <= 8999) ||
    (p.port >= 9000 && p.port <= 9999);

  const kind: PortKind = isSystemProc ? 'system' : isDevProc ? 'dev' : 'app';
  const label = kind === 'dev' ? '开发进程' : kind === 'system' ? '系统进程' : '应用进程';
  const hint = KNOWN_PORT_HINTS[p.port] ?? (kind === 'system' && p.port >= 49152 ? 'Windows 动态 RPC 端口' : '');
  return { kind, label, hint };
}

const filteredPorts = computed(() => {
  const q = portSearch.value.trim().toLowerCase();
  return ports.value
    .map((port) => {
      const meta = classifyPort(port);
      return { ...port, meta, canTerminate: meta.kind !== 'system' };
    })
    .filter((p) => {
      if (portFilterMode.value === 'dev' && p.meta.kind !== 'dev') return false;
      if (!q) return true;
      return (
        String(p.port).includes(q) ||
        p.command.toLowerCase().includes(q) ||
        p.meta.hint.toLowerCase().includes(q) ||
        p.address.toLowerCase().includes(q) ||
        String(p.pid).includes(q)
      );
    });
});

const portsRead = ref(false);
const portsLoading = ref(false);
const portsError = ref('');
let portRequest = 0;
async function refreshPorts(): Promise<void> {
  if (!portRadarEnabled.value || portsLoading.value) return;
  const project = projectRoot.value;
  const request = ++portRequest;
  portsLoading.value = true;
  portsError.value = '';
  try {
    const result = await scanListeningPorts(project || undefined);
    if (request !== portRequest || project !== projectRoot.value || !portRadarEnabled.value) return;
    ports.value = result;
    portsRead.value = true;
  } catch (err) {
    if (request !== portRequest || project !== projectRoot.value) return;
    ports.value = [];
    portsRead.value = false;
    portsError.value = err instanceof Error ? err.message : String(err);
  } finally {
    if (request === portRequest) portsLoading.value = false;
  }
}

watch([projectRoot, portRadarEnabled], ([, available]) => {
  portRequest++;
  portsLoading.value = false;
  portsError.value = '';
  portsRead.value = false;
  ports.value = [];
  if (available && detailId.value === 'port-radar' && isTauriRuntime()) void refreshPorts();
});
watch(() => enabled('quiteer-plugin-feishu-tables'), async on => {
  if (on && isTauriRuntime()) feishuSession.value = await getFeishuSessionStatus();
});
async function handleKillPid(pid: number, project: string): Promise<void> {
  if (project !== projectRoot.value || !portRadarEnabled.value) return;
  try {
    await killProcessByPid(pid, project || undefined);
    showToast(`已终止进程 PID ${pid}`);
    pushNotify('端口雷达已释放进程', `已安全终止进程 PID ${pid}。`);
    await refreshPorts();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

const GOLDEN_RULES_TEMPLATE = `# Quiteer Loom 全局协作协议
- 查询项目链接：每次相关提问或追问都调用 pull_source 或 shadow-check pull，引用当次结果。蓝湖普通提问读取快照，只有用户明确说拉取时才联网。拉取失败时说明原因，历史包仅供人工查档。
- 待办队列：当用户询问「我还有待办不 / 还有什么待办 / 忘了什么 / 下一步做什么」或任务完成准备收尾时，必须优先调用 \`shadow-toolchain\` MCP 的 \`list_todos\` 工具读取 Quiteer Loom 待办队列并如实告知用户；完成后调用 \`update_todo\` 标记 \`done\`。
- 查栈：开局优先用 Quiteer Loom 的 \`get_project_context\`，少翻配置文件。
- 防改崩：动公共模块前跑 \`shadow-check impact <file>\`；多文件重构前先 \`shadow-check snapshot\`。
- 质检：改完 \`.ts/.vue\` 跑 \`shadow-check <files> --fresh\`（或 \`get_diagnostics\`），不跑冷启动全量 \`eslint\`/\`vue-tsc\`/\`prettier\`。
- 零侵入：绝不修改宿主 \`eslint\`/\`tsconfig\` 迁就 AI，不起阻塞的 \`dev\` 服务抢端口。
- 对齐与修 Bug：需求有歧义先给带默认项的选择题；修 Bug 先定位根因再改代码。
- 止损：同一文件同一错误连修 2 次未过，立刻暂停并汇报卡点，严禁原地打转。
`;

function applyGoldenRulesTemplate(): void {
  rulesState.value.content = GOLDEN_RULES_TEMPLATE;
  showToast('已载入全局工程纪律黄金模板');
}

async function loadRules(): Promise<void> {
  const root = projectRoot.value;
  if (!root) return;
  const result = await readProjectRules(root);
  if (root !== projectRoot.value) return;
  rulesState.value = result;
  if (!rulesState.value.content.trim()) {
    rulesState.value.content = GOLDEN_RULES_TEMPLATE;
  }
}

async function handleSyncRules(): Promise<void> {
  try {
    const synced = await syncProjectRules(
      projectRoot.value,
      rulesState.value.content,
      selectedRuleTargets.value,
    );
    await loadRules();
    showToast(`已同步规则到 ${synced.length} 个文件`);
    pushNotify('多端 AI 规则同步完成', `已写入：${synced.join('、')}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

async function refreshGitSafety(): Promise<void> {
  const project = projectRoot.value;
  if (!project) return;
  try {
    const [wt, snaps] = await Promise.all([
      listGitWorktrees(project),
      gitSafetyEnabled.value ? listSafetySnapshots(project) : Promise.resolve([]),
    ]);
    if (project !== projectRoot.value) return;
    worktrees.value = wt;
    snapshots.value = gitSafetyEnabled.value ? snaps : [];
  } catch (err) {
    if (project !== projectRoot.value) return;
    worktrees.value = [];
    snapshots.value = [];
    if (/not a git repository/i.test(String(err))) return;
    showToast(err instanceof Error ? err.message : String(err));
  }
}

async function handleCreateSnapshot(): Promise<void> {
  if (!snapshotReady.value) {
    showToast('连接当前工作区的本地服务并启用 Git 安全后才能创建快照。');
    return;
  }
  const project = projectRoot.value;
  try {
    const snap = await createSafetySnapshot(project, snapshotLabel.value || 'snapshot');
    if (project !== projectRoot.value) return;
    showToast(`快照已创建 (${snap.sha})` + (snap.untrackedOmitted ? '。未跟踪文件未备份。' : ''));
    pushNotify('Git 改前安全快照已创建', `标签 ${snap.label} (${snap.sha}) 已保存，未污染提交历史。`);
    await refreshGitSafety();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

async function copyText(key: string, text: string, hintLabel: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
    copiedKey.value = key;
    showToast(`已复制：${hintLabel}`);
    window.setTimeout(() => {
      if (copiedKey.value === key) copiedKey.value = null;
    }, 1800);
  } catch {
    showToast('复制失败，请手动选中复制');
  }
}

async function handleWriteConfig(targetPath: string, content: string): Promise<void> {
  try {
    const res = await writeAgentConfig(targetPath, content, projectRoot.value);
    const ruleTarget = targetPath.includes('.codex')
      ? '~/.codex/AGENTS.md'
      : targetPath.includes('.claude')
        ? '~/.claude/CLAUDE.md'
        : targetPath.includes('.gemini')
          ? '~/.gemini/config/rules/quiteer-loom.md'
          : null;
    if (ruleTarget) {
      await syncProjectRules(projectRoot.value, GOLDEN_RULES_TEMPLATE, [ruleTarget]);
    }
    const bakNote = res.backupPath ? '（旧文件已自动备份为 .bak）' : '';
    const ruleNote = ruleTarget ? `，并已同步待办规则至 ${ruleTarget}` : '';
    showToast(`已写入 ${res.writtenPath}${bakNote}${ruleNote}`);
    pushNotify('AI 工具配置写入成功', `${res.writtenPath}${bakNote}${ruleNote}`);
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err));
  }
}

// 工作区人类待办队列（独立 Tiptap 富文本弹窗 + 剪贴板贴图 + 草稿自动保存）
const globalOption = '__global__';
const todoGroups = ref<TodoGroup[]>([]);
const todoScope = ref(globalOption);
const todoScopeFilter = ref('all');
const todosLoaded = ref(false);
const todos = computed<ScopedTodo[]>(() => todoGroups.value.flatMap(group =>
  group.todos.map(todo => ({ ...todo, projectRoot: group.projectRoot, workspace: group.workspace }))));
const todoScopeItems = computed(() => {
  const items = [{ value: globalOption, label: '全局' }];
  const owners = todoGroups.value.length ? todoGroups.value.filter(g => !g.error && g.projectRoot)
    .map(g => ({ value: g.projectRoot, label: g.workspace })) : workspaces.value.map(w => ({ value: w.path, label: w.name }));
  for (const owner of owners) {
    const duplicate = owner.label === '全局' || owners.some(o => o.label === owner.label && o.value !== owner.value);
    items.push(duplicate ? { ...owner, label: owner.label + ' / ' + owner.value } : owner);
  }
  return items;
});
const todoFilter = ref<'all' | 'pending' | 'in-progress' | 'done'>('all');
const todoPriority = ref<'all' | 'high' | 'normal'>('all');
const todoSearch = ref('');
const todoViewKey = 'quiteer-loom:todo-view';
const todoView = ref<TodoViewMode>(localStorage.getItem(todoViewKey) === 'grid' ? 'grid' : 'table');
watch(todoView, view => localStorage.setItem(todoViewKey, view));
const todoModalOpen = ref(false);
const editingTodo = ref<ScopedTodo | null>(null);
const hasTodoDraft = ref(false);
const lightboxSrc = ref<string | null>(null);
const todoDraftKey = 'quiteer-loom:todo-draft:default';

const filteredTodos = computed(() => {
  const q = todoSearch.value.trim().toLowerCase();
  return todos.value.filter((t) => {
    if (todoScopeFilter.value !== 'all' && (t.projectRoot || globalOption) !== todoScopeFilter.value) return false;
    const okSt = todoFilter.value === 'all' || t.status === todoFilter.value;
    const okQ =
      !q ||
      t.workspace.toLowerCase().includes(q) ||
      t.title.toLowerCase().includes(q) ||
      (t.note ?? '').toLowerCase().includes(q) ||
      t.id.toLowerCase().includes(q);
    return okSt && okQ && (todoPriority.value === 'all' || t.priority === todoPriority.value);
  });
});

// 多工作区配置中心（支持选择目录新增工作区，每个工作区聚合多条飞书/蓝湖/MasterGo 链接及版本号备注）
const workspaces = ref<RegisteredWorkspace[]>([]);
const registryReady = ref(false);
const registryError = ref('');
let pendingRegistryRead: Promise<void> | null = null;
const selectedWorkspacePath = ref('');
const feishuSession = ref<FeishuSessionState>({ loggedIn: false });

const fileLocks = ref<FileLockEntry[]>([]);
const branchOverlaps = ref<BranchOverlapEntry[]>([]);
const overlapWarnings = ref<string[]>([]);
const lockReadError = ref('');
let shieldRefresh: Promise<void> | undefined;
async function refreshShieldState(): Promise<void> {
  const project = projectRoot.value;
  if (!project || !gitSafetyEnabled.value) return;
  if (shieldRefresh) return shieldRefresh;
  // Both reads use the same single-flight Git adapter. A parallel request is rejected as busy.
  const current = () => shieldRefresh === task && project === projectRoot.value && gitSafetyEnabled.value;
  const refresh = async () => {
    try {
      const locks = await queryFileLocks(project);
      if (!current()) return;
      fileLocks.value = locks;
      lockReadError.value = '';
    } catch (error) {
      if (!current()) return;
      fileLocks.value = [];
      lockReadError.value = String(error);
    }
    const overlaps = await queryBranchOverlaps(project);
    if (!current()) return;
    branchOverlaps.value = overlaps.files;
    overlapWarnings.value = overlaps.warnings;
  };
  const task = refresh();
  shieldRefresh = task;
  try { await task; }
  finally { if (shieldRefresh === task) shieldRefresh = undefined; }
}
function handleForceUnlock(file?: string, all = false): void {
  const project = projectRoot.value;
  if (!gitSafetyEnabled.value) return;
  requestConfirm({
    title: all ? '释放全部活跃文件锁？' : `强制解锁 ${file}？`,
    message: '解锁后其他并行 AI 会话可立即修改对应文件，请确认原会话已结束写入。',
    confirmLabel: all ? '全部解锁' : '确认解锁',
    danger: true,
    onConfirm: async () => {
      if (project !== projectRoot.value || !gitSafetyEnabled.value) return;
      await unlockFileLock(project, file, all);
      await refreshShieldState();
      showToast(all ? '已释放全部活跃文件锁' : `已强制解锁 ${file}`);
    },
  });
}
const feishuAction = ref<FeishuAction | null>(null);
const feishuProgress = ref<FeishuProgress | null>(null);
const feishuError = ref('');


async function runFeishuAction(action: FeishuAction, operation?: () => Promise<void>): Promise<void> {
  if (feishuAction.value) return;
  feishuAction.value = action;
  feishuError.value = '';
  try {
    await operation?.();
  } catch (err) {
    feishuError.value = err instanceof Error ? err.message : String(err);
  } finally {
    feishuProgress.value = null;
    feishuSession.value = await getFeishuSessionStatus();
    feishuAction.value = null;
  }
}

function handleStartFeishuQr(): Promise<void> {
  return runFeishuAction('bind', async () => {
    const session = await startRealFeishuQrLogin({ onProgress: step => { feishuProgress.value = step; } });
    showToast(`已绑定飞书账号 ${session.userName || ''}`.trim());
  });
}

function handleInstallFeishuCli(): void {
  requestConfirm({
    title: '安装飞书组件？', message: '将官方飞书组件安装到本机，之后可在这里卸载。', confirmLabel: '安装',
    onConfirm: () => runFeishuAction('install', async () => {
      await manageFeishuCli({ action: 'install' });
      showToast('飞书组件已就绪');
    }),
  });
}

function handleUninstallFeishuCli(): void {
  const target = feishuSession.value.cliInstallation;
  if (!target || target.source === 'external' || feishuAction.value) return;
  const info = target.source === 'npm' ? '这会移除 npm 全局安装的飞书组件，其他使用它的程序也会受到影响。' : '这会移除工作台安装的飞书组件。';
  requestConfirm({
    title: '卸载飞书组件？',
    message: info + '登录配置和已拉取的表格版本会保留，之后可在这里重新安装。',
    confirmLabel: '确认卸载',
    danger: true,
    onConfirm: () => runFeishuAction('uninstall', async () => {
      const result = await manageFeishuCli({ action: 'uninstall', expected: target.executable });
      showToast(result.removed ? '已卸载飞书组件' : '这份飞书组件已被移除');
    }),
  });
}

function handleLogoutFeishu(): void {
  requestConfirm({
    title: '退出飞书登录？',
    message: '将清除本地保存的飞书登录会话，退出后 AI 工具拉取或回填飞书表格前需要重新扫码。',
    confirmLabel: '确认退出',
    danger: true,
    onConfirm: () => runFeishuAction('logout', async () => {
      await logoutFeishu();
      showToast('已退出飞书登录');
    }),
  });
}
const selectedWorkspace = computed(
  () => workspaces.value.find((w) => w.path === selectedWorkspacePath.value) ?? workspaces.value[0],
);
function repositoryOptions(ws: RegisteredWorkspace) {
  const folders = workspaceFolders(ws);
  return folders.map(value => {
    const leaf = folderBasename(value);
    const unique = folders.filter(path => folderBasename(path) === leaf).length === 1;
    return { value, label: unique ? leaf : value };
  });
}
const workspaceSelectItems = computed(() => {
  const items = [{ value: globalOption, label: '全局' }];
  const seen = new Set<string>();
  for (const ws of workspaces.value) {
    const options = repositoryOptions(ws);
    for (const { value, label } of options) {
      if (seen.has(value)) continue;
      seen.add(value);
      items.push({ value, label: options.length === 1 ? ws.name : ws.name + ' / ' + label });
    }
  }
  if (projectRoot.value && !activeWorkspace.value) items.push({ value: projectRoot.value, label: folderBasename(projectRoot.value) });
  return items;
});
const activeWorkspace = computed(() =>
  workspaces.value.find((w) => workspaceFolders(w).includes(projectRoot.value)),
);
// Only notify live services. Keep sibling repositories active together.
const scheduledRoots = computed(() => {
  if (!projectRoot.value || !isTauriRuntime()) return [];
  const roots = activeWorkspace.value ? workspaceFolders(activeWorkspace.value) : [projectRoot.value];
  return roots.filter(root => root === projectRoot.value ? health.value?.projectRoot === root : !!folderHealthMap.value[root]);
});
const scopeChanges = new Map<string, Promise<void>>();
function setScheduleScope(root: string, active: boolean) {
  const previous = scopeChanges.get(root) ?? Promise.resolve();
  const change = previous.then(async () => {
    try { await manageLanhuCatalog(root, '', active ? 'resume-schedules' : 'pause-schedules'); }
    catch { /* Offline services have no active timer. */ }
  }).finally(() => { if (scopeChanges.get(root) === change) scopeChanges.delete(root); });
  scopeChanges.set(root, change);
}
watch(scheduledRoots, (roots, previous) => {
  for (const root of previous) if (!roots.includes(root)) setScheduleScope(root, false);
  for (const root of roots) if (!previous.includes(root)) setScheduleScope(root, true);
});
onUnmounted(() => { for (const root of scheduledRoots.value) setScheduleScope(root, false); });

const sidebarWorkspaces = computed(() => {
  const items = workspaces.value.map(ws => ({ value: workspaceFolders(ws)[0], label: ws.name }));
  if (projectRoot.value && !activeWorkspace.value) items.push({ value: projectRoot.value, label: folderBasename(projectRoot.value) });
  return [{ value: globalOption, label: '全局' }, ...items];
});
const repositoryItems = computed(() => activeWorkspace.value ? repositoryOptions(activeWorkspace.value) : []);
const currentScopeLabel = computed(() =>
  workspaceSelectItems.value.find(item => item.value === (projectRoot.value || globalOption))?.label ?? '全局');
watch([workspaces, registryReady], () => {
  if (!registryReady.value) return;
  rememberedMarket();
  if (!workspaceSelectItems.value.some(item => item.value === marketRoot.value)) marketRoot.value = '';
}, { deep: true });
const workspaceNameDraft = ref('');
watch(
  selectedWorkspace,
  (ws) => {
    workspaceNameDraft.value = ws?.name ?? '';
    refreshWorkspaceFoldersHealth(ws);
  },
  { immediate: true },
);

function workspaceFolders(ws: RegisteredWorkspace): string[] {
  const base = Array.isArray(ws.folders) ? ws.folders.filter(Boolean) : [];
  return base.includes(ws.path) ? base : [ws.path, ...base];
}

function isWorkspaceActive(ws: RegisteredWorkspace): boolean {
  const cur = projectRoot.value;
  return Boolean(cur) && workspaceFolders(ws).includes(cur);
}

function folderBasename(p: string): string {
  const windows = /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\');
  return p.split(windows ? /[\\/]/ : '/').filter(Boolean).pop() || p;
}

function initWorkspaces(): Promise<void> {
  return pendingRegistryRead ??= readWorkspaces().finally(() => { pendingRegistryRead = null; });
}

async function readWorkspaces(): Promise<void> {
  registryReady.value = false;
  registryError.value = '';
  let saved;
  try { saved = await desktopRead(loadWorkspacesRegistry(), '工作区暂时无法读取，请重试。'); }
  catch (err) { registryError.value = String(err); return; }
  workspaces.value = saved;
  registryReady.value = true;
  if (!saved.some(ws => ws.path === selectedWorkspacePath.value)) {
    selectedWorkspacePath.value = saved.find(isWorkspaceActive)?.path ?? saved.find(ws => ws.id === selectedWorkspacePath.value)?.path ?? saved[0]?.path ?? '';
  }
}

async function persistWorkspaces(): Promise<void> {
  try { workspaces.value = await saveWorkspacesRegistry(workspaces.value); void refreshTodos(); }
  catch (err) { await initWorkspaces(); showToast(`工作区保存失败，${String(err)}`); throw err; }
}

const newProjects = new Set<string>();
async function handlePickWorkspaceDir(): Promise<void> {
  const picked = await pickWorkspaceDirectory(projectRoot.value).catch(error => { showToast(String(error)); return null; });
  if (!picked || picked.cancelled || !picked.path) return;
  const existing = workspaces.value.find((w) => workspaceFolders(w).includes(picked.path!));
  if (existing) {
    selectedWorkspacePath.value = existing.path;
    showToast(`目录已属于工作区「${existing.name}」，已为你选中`);
    return;
  }
  const ws: RegisteredWorkspace = {
    id: `ws-${Date.now().toString(36)}`,
    name: picked.name || folderBasename(picked.path),
    path: picked.path,
    folders: [picked.path],
    sources: [],
  };
  workspaces.value.unshift(ws);
  selectedWorkspacePath.value = ws.path;
  await persistWorkspaces();
  newProjects.add(ws.path);
  showToast(`已创建工作区：${ws.name}`);
}

async function handleSaveWorkspaceName(): Promise<void> {
  const ws = selectedWorkspace.value;
  if (!ws) return;
  const nextName = workspaceNameDraft.value.trim();
  if (!nextName || nextName === ws.name) {
    workspaceNameDraft.value = ws.name;
    return;
  }
  workspaces.value = workspaces.value.map(item => item.path === ws.path ? { ...item, name: nextName } : item);
  await persistWorkspaces();
  showToast(`工作区名称已更新为「${nextName}」`);
}

async function handleAddWorkspaceFolder(): Promise<void> {
  const ws = selectedWorkspace.value;
  if (!ws) return;
  const picked = await pickWorkspaceDirectory(projectRoot.value).catch(error => { showToast(String(error)); return null; });
  if (!picked || picked.cancelled || !picked.path) return;
  const folders = workspaceFolders(ws);
  if (folders.includes(picked.path)) {
    showToast('该文件夹已在当前工作区中');
    return;
  }
  ws.folders = [...folders, picked.path];
  await persistWorkspaces();
  if (isWorkspaceActive(ws) && observingDaemon) void startFolder(picked.path, true);
  else refreshWorkspaceFoldersHealth(ws);
  showToast(`已添加源文件夹：${folderBasename(picked.path)}`);
}

function handleRemoveWorkspaceFolder(folderPath: string): void {
  const ws = selectedWorkspace.value;
  if (!ws) return;
  const folders = workspaceFolders(ws);
  if (folders.length <= 1) {
    showToast('工作区至少需要保留一个源文件夹，如需删除请移除整个工作区');
    return;
  }
  requestConfirm({
    title: `移除源文件夹「${folderBasename(folderPath)}」？`,
    message: '仅从当前工作区的源文件夹列表中移除，不会删除磁盘上的任何文件。',
    confirmLabel: '确认移除',
    danger: true,
    onConfirm: async () => {
      const remaining = folders.filter((f) => f !== folderPath);
      ws.folders = remaining;
      if (ws.path === folderPath) {
        ws.path = remaining[0];
      }
      await persistWorkspaces();
      selectedWorkspacePath.value = ws.path;
      if (projectRoot.value === folderPath) selectWorkspaceFolder(remaining[0]);
      showToast(`已移除源文件夹：${folderBasename(folderPath)}`);
    },
  });
}

function selectWorkspaceFolder(folderPath: string, rememberSelection = true): void {
  const target = folderPath === globalOption ? '' : folderPath;
  if (rememberSelection) {
    if (target) localStorage.setItem(currentWorkspaceKey, target);
    else localStorage.removeItem(currentWorkspaceKey);
  }
  if (projectRoot.value === target) return;
  projectRoot.value = target;
  detailId.value = '';
  onboardingOpen.value = newProjects.delete(target) && !pendingPreset.value;
  errorMsg.value = '';
  const owner = activeWorkspace.value;
  if (owner) selectedWorkspacePath.value = owner.path;
  if (!availableSection(activeTab.value) || activeTab.value.startsWith('plugin/')) switchTab('overview');
  if (!target) {
    void updateTrayStatus('全局');
    return;
  }
  void connectAndStart();
  void refreshShieldState();
  if (activeTab.value === 'setup') void loadRules();
}

function activateWorkspace(ws: RegisteredWorkspace): void {
  selectWorkspaceFolder(workspaceFolders(ws)[0]);
}

async function handleDeleteWorkspace(target: RegisteredWorkspace): Promise<void> {
  requestConfirm({
    title: `移除工作区「${target.name}」？`,
    message: `移除以下目录的工作区登记及关联链接，本地文件和待办将保留。\n${workspaceFolders(target).join('、')}`,
    confirmLabel: '确认移除',
    danger: true,
    onConfirm: async () => {
      workspaces.value = workspaces.value.filter((w) => w.path !== target.path);
      if (selectedWorkspacePath.value === target.path) {
        selectedWorkspacePath.value = workspaces.value[0]?.path ?? '';
      }
      await persistWorkspaces();
      if (isWorkspaceActive(target)) selectWorkspaceFolder('');
      showToast('已移除该工作区配置');
    },
  });
}

async function storeSource(ws: RegisteredWorkspace, item: WorkspaceSourceItem, previousAlias?: string): Promise<void> {
  const saved = await saveWorkspaceSource(ws.path, item, previousAlias);
  const owner = workspaces.value.find(workspace => workspace.path === ws.path);
  if (!owner) return;
  if (saved) { owner.sources = saved; return; }
  const index = owner.sources.findIndex(source => source.alias === (previousAlias ?? item.alias));
  if (index < 0) owner.sources.unshift(item);
  else owner.sources[index] = item;
  await persistWorkspaces();
}

async function deleteSource(ws: RegisteredWorkspace, alias: string): Promise<void> {
  await removeWorkspaceSource(ws.path, alias);
  const owner = workspaces.value.find(workspace => workspace.path === ws.path);
  if (!owner) return;
  owner.sources = owner.sources.filter(source => source.alias !== alias);
  if (!isTauriRuntime()) await persistWorkspaces();
}

const todoError = ref('');
const todoReadError = ref('');
let todoReadGeneration = 0;
async function refreshTodos(): Promise<void> {
  hasTodoDraft.value = Boolean(localStorage.getItem(todoDraftKey));
  const generation = ++todoReadGeneration;
  try {
    const result = await queryAllTodos();
    if (generation !== todoReadGeneration) return;
    todoGroups.value = result.groups;
    todoReadError.value = [result.error, ...result.groups.filter(g => g.error).map(g => g.workspace + ' · ' + g.error)].filter(Boolean).join(' / ');
    if (!availableTodoScope(todoScopeFilter.value, todoScopeItems.value)) todoScopeFilter.value = 'all';
    for (const group of result.groups) {
      if (!group.error && group.projectRoot) void dbSyncTodos(group.projectRoot, group.todos);
    }
  } catch (err) {
    if (generation !== todoReadGeneration) return;
    todoGroups.value = [];
    todoReadError.value = '待办读取失败，' + String(err);
  } finally {
    if (generation === todoReadGeneration) todosLoaded.value = true;
  }
}

function openCreateTodoModal(): void {
  todoError.value = '';
  editingTodo.value = null;
  todoScope.value = globalOption;
  todoModalOpen.value = true;
}

function openEditTodoModal(todo: ScopedTodo): void {
  todoError.value = '';
  editingTodo.value = todo;
  todoScope.value = todo.projectRoot || globalOption;
  todoModalOpen.value = true;
}

async function handleTodoModalSubmit(payload: TodoSubmission): Promise<boolean> {
  const previous = editingTodo.value;
  if ((payload.id && payload.id !== previous?.id) || !availableTodoScope(todoScope.value, todoScopeItems.value)) {
    todoError.value = '待办归属已改变，请重新选择。';
    return false;
  }
  const project = previous?.projectRoot ?? (todoScope.value === globalOption ? '' : todoScope.value);
  try {
    if (payload.id) {
      await editWorkspaceTodoItem(project, { ...payload, id: payload.id });
      showToast('已更新待办 ' + payload.id);
    } else {
      await createWorkspaceTodo(project, payload);
      showToast('已创建待办 · ' + todoScopeItems.value.find(item => item.value === todoScope.value)?.label);
    }
    await refreshTodos();
    return true;
  } catch (err) {
    todoError.value = '待办保存失败，' + String(err);
    return false;
  }
}

async function handleToggleTodoStatus(todo: ScopedTodo): Promise<void> {
  const status = todo.status === 'done' ? 'pending' : 'done';
  try {
    await editWorkspaceTodoItem(todo.projectRoot, { id: todo.id, expectedRevision: todo.revision, status });
    await refreshTodos();
  } catch (err) { showToast(String(err)); }
}

function handleDeleteTodo(todo: ScopedTodo): void {
  requestConfirm({
    title: '删除 ' + todo.workspace + ' 的待办 ' + todo.id + '？',
    message: '将移除「' + todo.title + '」，可以在操作记录中恢复。',
    confirmLabel: '确认删除',
    danger: true,
    onConfirm: async () => {
      await removeWorkspaceTodoItem(todo.projectRoot, todo.id);
      await refreshTodos();
      showToast('已删除待办 ' + todo.id);
    },
  });
}

const sourcePage = computed(() => sourcePages.find(page => page.id === (activeTab.value === 'feishu-cli' ? 'sources-feishu' : activeTab.value)));
const pageDetails: Record<string, { title: string; description: string }> = {
  ...Object.fromEntries(sourcePages.map(page => [page.id, { title: page.label, description: page.description }])),
  tools: { title: '已启用工具', description: '当前范围的工具' },
  cockpit: { title: '托管驾驶舱', description: 'Agent 调用、诊断趋势和跨会话文件锁' },
  dbhub: { title: 'DBHub', description: '只读预览表结构与样例数据' },
  'sentry-observability': { title: 'Sentry', description: '查看近期未解决异常' },
  workspaces: { title: '工作区配置', description: '当前工作区用于代码诊断、Git 和项目工具。资料库与待办独立筛选。' },
  runtime: { title: '运行时监控', description: '查询插件运行状态与 AI 工具调用' },
  todos: { title: '待办队列', description: '任务、截图与处理进度' },
  'plugins-hub': { title: '插件', description: '发现插件、体检依赖并查看运行状态' },
  'feishu-cli': { title: '飞书组件', description: '账号授权、组件安装和任务同步' },
  library: { title: '资料库', description: '登记和查找链接' },
  'skills-hub': { title: '技能库', description: '管理技能安装范围与上下文占用' },
  setup: { title: '接入 AI 工具', description: '选择集成能力，写入时会备份原配置' },
  settings: { title: '设置', description: '外观、通知与本机存储' },
};
const systemTabs = [{ id: 'settings', label: '设置' }];
const section = computed(() => sectionFor(activeTab.value));
const aiPage = computed(() => ['setup', 'skills-hub'].includes(activeTab.value));
const subTabs = computed(() => {
  if (section.value === 'library') return [{ id: 'library', label: '全部资料' }, ...sourcePages];
  if (section.value === 'cockpit') return monitorTabs;
  if (section.value !== 'tools') return [];
  const count = displayedMarket.value.plugins.value.length;
  return [
    { id: 'tools', label: '已启用工具' },
    { id: 'setup', label: 'AI 接入与技能' },
    { id: 'plugins-hub', label: count ? '全部插件（' + count + '）' : '全部插件' },
  ];
});
const selectedSubTab = computed(() => {
  if (activeTab.value === 'feishu-cli') return 'sources-feishu';
  if (aiPage.value) return 'setup';
  return section.value === 'tools' && activeTab.value !== 'plugins-hub' ? 'tools' : activeTab.value;
});
const hasCockpit = computed(() => enabledPlugins.value.some(p => {
  const group = p.category;
  return group === 'dev-diagnostics' || group === 'dev-ops' || p.id === 'ai-harness';
}));
function availableSection(id: string) {
  if (!projectRoot.value && ['cockpit', 'setup'].includes(id)) return false;
  if (id === 'cockpit') return hasCockpit.value;
  return true;
}
const primaryTabs = computed(() => mainTabs.map(tab =>
  tab.id === 'todos' && todosLoaded.value ? { ...tab, count: todos.value.filter(todo => todo.status !== 'done').length } : tab,
));
const needsSetup = computed(() => !availableSection(activeTab.value) ||
  (activeTab.value === 'setup' && !enabled('ai-harness')) ||
  (activeTab.value === 'sources-lanhu' && !enabled('lanhu-design')) ||
  (['dbhub', 'sentry-observability'].includes(activeTab.value) && !enabled(activeTab.value)));
const storageIssue = computed(() => activePlugin.value && lanhuStorageError(activePlugin.value));
const activeSlot = computed(() => activePlugin.value?.enabled && activePlugin.value.navSlot &&
  activeTab.value === 'plugin/' + activePlugin.value.navSlot.route ? activePlugin.value : undefined);
const pluginBlocked = computed(() => {
  const plugin = activePlugin.value;
  if (activeTab.value === 'sources-lanhu' && plugin && lanhuLocalOnly(plugin)) return false;
  return storageIssue.value || plugin?.status === 'circuit_open' || plugin?.conflictNotice;
});
const destinations = computed(() => [
  ...primaryTabs.value.filter(tab => tab.id !== 'cockpit'), ...sourcePages, ...systemTabs,
  ...monitorTabs.map(tab => tab.id === 'cockpit' ? { ...tab, keywords: '监控' } : tab),
  { id: 'setup', label: 'AI 接入', keywords: 'ai-harness' }, { id: 'skills-hub', label: '技能库', keywords: 'Skills' },
  { id: 'workspaces', label: '工作区管理' }, { id: 'plugins-hub', label: '插件市场' },
]);
const currentWorktree = computed(() => worktrees.value.find(tree => normalizeWorkspacePath(tree.path) === normalizeWorkspacePath(projectRoot.value)));
const runtimeSnapshot = computed(() => marketplace.result.value?.source === 'ipc' ? marketplace.result.value.snapshot : undefined);
const syncedTools = computed(() => clientGuides.value.filter(g => clients.value.verified.includes(g.id)).map(g => g.name));
const daemonLatency = ref<number | null>(null);

const paletteCommands = computed<PaletteCommand[]>(() => [
  { id: 'new-todo', group: '快捷操作', label: '新建待办', icon: 'lucide:plus' },
  { id: 'doctor', group: '快捷操作', label: '一键体检全部插件', icon: 'lucide:shield-check' },
  { id: 'theme', group: '快捷操作', label: '切换主题', icon: 'lucide:sun' },
  ...(projectRoot.value ? [{ id: 'presets', group: '快捷操作' as const, label: '切换岗位预设', icon: 'lucide:layers' }] : []),
  ...(snapshotReady.value ? [{
    id: 'snapshot', group: '快捷操作' as const, label: '创建 Git 快照', icon: 'lucide:git-branch', keywords: '创建快照',
  }] : []),
  ...pluginPaletteCommands(marketplace.runtimePlugins.value).filter(command => !['page:setup', 'page:sources-lanhu', 'page:feishu-cli'].includes(command.id)),
]);

function changeMarketScope(value: string) {
  if (!workspaceSelectItems.value.some(item => item.value === value) || displayedMarket.value.busy.value) return;
  detailId.value = '';
  marketRoot.value = value === globalOption ? '' : value;
  if (marketRoot.value) localStorage.setItem(marketScopeKey, marketRoot.value);
  else localStorage.removeItem(marketScopeKey);
}

function openCurrentPlugins() {
  marketRoot.value = projectRoot.value;
  switchTab('plugins-hub', true);
}

function openMarketTool(page: string, currentScope = false) {
  if (!currentScope && separateMarket.value && page !== 'workspaces' && page !== 'sentry-observability') selectWorkspaceFolder(marketRoot.value);
  switchTab(page);
}

function inspectTool(id: string) {
  if (id === 'port-radar' && portRadarEnabled.value) void refreshPorts();
  if (id === 'git-safety' && gitSafetyEnabled.value) void refreshGitSafety();
}

function showPlugin(id: string) {
  if (id === 'sentry-observability') {
    marketRoot.value = '';
    switchTab('plugins-hub', true);
  } else openCurrentPlugins();
  detailId.value = id;
}

async function executePaletteCommand(id: string) {
  if (id.startsWith('disable:')) {
    const result = await marketplace.run({ action: 'set-enabled', pluginId: id.slice(8), enabled: false });
    if (result && !result.warning && activePlugin.value?.id === id.slice(8) && !activePlugin.value.enabled) switchTab('overview');
    if (!result || result.warning) showToast(marketplace.error.value || '插件状态更新失败');
    return;
  }
  if (id.startsWith('detail:')) return showPlugin(id.slice(7));
  switch (id) {
    case 'presets': return openCurrentPlugins();
    case 'diagnose': switchTab('toolchain'); return runLintNow();
    case 'snapshot': return handleCreateSnapshot();
    case 'new-todo': switchTab('todos'); openCreateTodoModal(); return;
    case 'doctor': {
      const result = await marketplace.run({ action: 'doctor' });
      showToast(result?.warning || marketplace.error.value || (result ? '插件体检已完成' : '插件正在处理其他操作'));
      return;
    }
  }
}

const pinDestination = ref('');
const pinnedView = computed(() => pinDestination.value === activeTab.value &&
  pinnedTools.value.some(tool => tool.id === activeTab.value));
function openPin(id: string) {
  switchTab(id);
  if (activeTab.value === id) pinDestination.value = id;
}

function switchTab(id: string, keepPluginScope = false): void {
  pinDestination.value = '';
  if (id.startsWith('detail:')) return showPlugin(id.slice(7));
  if (['toolchain', 'port-radar', 'git-safety'].includes(id)) return showPlugin(id === 'toolchain' ? 'frontend-diagnostics' : id);
  if (id === 'feishu-cli') id = 'sources-feishu';
  if (id === 'plugins-hub' && !keepPluginScope) marketRoot.value = rememberedMarket();
  if (id !== 'overview' && !Object.hasOwn(pageDetails, id) && !marketplace.workspaceTabs.value.some(tab => tab.id === id)) return;
  detailId.value = '';
  const owner = pluginForPage(id);
  activeTab.value = id;
  if (needsSetup.value || owner?.status === 'circuit_open') return;
  if (id === 'todos') void refreshTodos();
  if (id === 'cockpit') void refreshShieldState();
  if (id === 'workspaces') void initWorkspaces().then(() => refreshWorkspaceFoldersHealth(selectedWorkspace.value));
  if (id === 'setup') {
    void loadRules();
    if (!autoHarness.busy.value) void autoHarness.run('status');
  }
  if (id === 'overview') void refreshGitSafety();
}

watch(gitSafetyEnabled, available => {
  if (!available) {
    snapshots.value = [];
    fileLocks.value = [];
    lockReadError.value = '';
    shieldRefresh = undefined;
    branchOverlaps.value = [];
    overlapWarnings.value = [];
    return;
  }
  if (activeTab.value === 'overview' || detailId.value === 'git-safety') void refreshGitSafety();
  if (activeTab.value === 'cockpit') void refreshShieldState();
});

function confirmKillPid(port: ListeningPortEntry) {
  const project = projectRoot.value;
  if (!portRadarEnabled.value) return;
  requestConfirm({
    title: `终止进程 ${port.command} (PID ${port.pid})？`,
    message: `将释放端口 :${port.port} 并结束对应进程。`,
    confirmLabel: '确认终止', danger: true, onConfirm: () => handleKillPid(port.pid, project),
  });
}

watchDisabledPlugin(() => ['setup', 'feishu-cli'].includes(activeTab.value) || sourcePage.value ? undefined : activePlugin.value, () => {
  switchTab('overview');
  showToast('插件已禁用，已返回工作台');
});
let marketPoll: number;
onMounted(() => {
  marketPoll = window.setInterval(() => {
    if (document.hidden) return;
    void marketplace.poll();
    if (separateMarket.value) void otherMarket.poll();
  }, 5000);
});
onUnmounted(() => window.clearInterval(marketPoll));

const startupReady = ref(false);
const presetReady = () => startupReady.value && Boolean(marketplace.result.value) && !marketplace.busy.value;
async function applyRolePreset(preset: RolePreset, append = true) {
  const root = projectRoot.value;
  const ok = await marketplace.applyPreset(preset, append);
  if (!ok && root === projectRoot.value) showToast(marketplace.error.value || '部分插件未能启用，可在插件中心重试');
}
const { open: onboardingOpen, completed: onboardingCompleted, pendingPreset, dismiss: dismissOnboarding, select: selectPreset } =
  useRoleOnboarding(() => projectRoot.value, presetReady, applyRolePreset);

function enterWorkspace(preset: RolePreset, append: boolean) {
  selectPreset(preset, append);
  if (!projectRoot.value) showToast('已保存岗位预设，选择工作区后将仅追加插件');
  switchTab('overview');
}
function enterMinimalWorkspace() {
  const root = projectRoot.value;
  dismissOnboarding();
  if (root && enabledPlugins.value.length) {
    requestConfirm({
      title: '切换到最小工作台？', message: '将禁用当前工作区已启用的插件。', confirmLabel: '禁用并进入', danger: true,
      onConfirm: async () => {
        if (projectRoot.value !== root || !presetReady()) return;
        await applyRolePreset({ id: 'minimal', label: '最小工作台', plugins: [] }, false);
        if (projectRoot.value === root) switchTab('overview');
      },
    });
  } else switchTab('overview');
}
watch([startupReady, marketplace.result, marketplace.busy], () => {
  if (!projectRoot.value || !startupReady.value || marketplace.busy.value || onboardingCompleted.value || onboardingOpen.value) return;
  if (startup.hadPreferences || workspaces.value.length || enabledPlugins.value.length) onboardingCompleted.value = true;
  else if (marketplace.result.value || marketplace.needsProject.value) onboardingOpen.value = true;
});
let preferencesReady = false;
const loadPreference: Array<(saved: Record<string, string>) => void> = [];
function remember<T>(key: string, model: Ref<T>, valid: (value: T) => boolean = () => true) {
  const initial = JSON.stringify(model.value);
  loadPreference.push(saved => {
    try {
      const parsed = JSON.parse(saved[key] ?? initial);
      const value = key === 'pinnedPluginTabs' ? validPins(parsed) : parsed;
      if (typeof value === typeof model.value && valid(value)) model.value = value;
    } catch { /* Keep the default for obsolete preferences. */ }
  });
  watch(model, value => {
    if (preferencesReady) void dbSetSetting(key, JSON.stringify(value)).catch(err => showToast(String(err)));
  }, { deep: true, flush: 'sync' });
}
remember('onboardingCompleted', onboardingCompleted);
remember('pendingRolePreset', pendingPreset);
remember('pinnedPluginTabs', marketplace.pins, Array.isArray);
remember('pluginTabOrder', marketplace.order, Array.isArray);
remember('activeTab', activeTab, value => value === 'overview' || Boolean(pageDetails[value]));
remember('activeAgent', activeAgent, id => agentGuides.value.some(guide => guide.id === id));
remember('selectedWorkspace', selectedWorkspacePath);
remember('todoView', todoView, value => ['table','grid'].includes(value));
remember('todoFilter', todoFilter);
remember('shortcutsEnabled', shortcutsEnabled, value => typeof value === 'boolean');
remember('aiView', aiView, value => ['clients', 'skills', 'mcp'].includes(value));
remember('portFilter', portFilterMode);
remember('integrationToggles', integrationToggles, value => value && typeof value === 'object');
remember('ruleTargets', selectedRuleTargets, Array.isArray);

const themeRevision = ref(0);
async function loadPreferences(restoreTheme = false) {
  const dbSettings = await dbGetAllSettings();
  preferencesReady = false;
  for (const apply of loadPreference) apply(dbSettings);
  if (aiView.value === 'skills') {
    if (activeTab.value === 'setup') activeTab.value = 'skills-hub';
    aiView.value = 'clients';
  }
  if (restoreTheme || dbSettings.notify === '0' || dbSettings.notify === '1') {
    notificationsEnabled.value = dbSettings.notify !== '0';
    localStorage.setItem('quiteer_notify', notificationsEnabled.value ? '1' : '0');
  }
  if (restoreTheme) {
    const theme = storedDesktopTheme(dbSettings.desktopTheme) || defaultDesktopTheme(dbSettings.theme);
    if (theme !== storedDesktopTheme(localStorage.getItem(themeKey))) {
      localStorage.setItem(themeKey, theme);
      themeRevision.value++;
    }
  }
  preferencesReady = true;
}
onMounted(async () => {
  try { await loadPreferences(); } catch (err) { showToast(`读取工作台设置失败，${String(err)}`); preferencesReady = true; }
  await initWorkspaces();
  const savedFolder = localStorage.getItem(currentWorkspaceKey);
  if (!urlParams.has('project') && registryReady.value && savedFolder) {
    const owner = workspaces.value.find(ws => workspaceFolders(ws).includes(savedFolder));
    if (owner) {
      projectRoot.value = savedFolder;
      selectedWorkspacePath.value = owner.path;
    } else localStorage.removeItem(currentWorkspaceKey);
  }
  startupReady.value = true;
  void refreshTodos();
  watch(() => enabledPlugins.value.some(p => p.id === 'ai-harness' && p.status !== 'circuit_open'),
    on => { if (on) autoHarness.start(); else autoHarness.stop(); }, { immediate: true });
  if (activeTab.value !== 'overview') switchTab(activeTab.value);
  if (!projectRoot.value) void updateTrayStatus('全局');
  unlistenTray = await listenTrayEvents({
    onConfirmHide: () => requestConfirm({
      title: '收进系统托盘？', message: '点击托盘菜单的「打开主工作台」可返回，选择「退出 Quiteer Loom」可关闭应用。',
      confirmLabel: '收进托盘', cancelLabel: '留在工作台', onConfirm: hideMainToTray,
    }),
    onQuickScan: () => void runLintNow(),
    onQuickSnapshot: () => projectRoot.value ? void handleCreateSnapshot() : showToast('创建 Git 快照前，请在「工作区管理」中选择工作区'),
    onNavigate: (tab, project) => {
      if (project && project !== projectRoot.value) selectWorkspaceFolder(project, false);
      if (tab === 'updates') desktopUpdater.value?.show();
      else if (tab) switchTab(tab);
    },
  });

  runtimePrereqs.value = await detectRuntimePrereqs();
  void triggerSelfCheck(false);
  void runFeishuAction('check');
  if (projectRoot.value) {
    void refreshGitSafety();
    const historyProject = projectRoot.value;
    const historyEvents = await dbQueryTelemetryHistory(historyProject, 60);
    if (historyProject === projectRoot.value && historyEvents.length > 0 && !telemetry.value) {
      const byCaller = Object.create(null) as TelemetrySnapshot['byCaller'];
      for (const event of historyEvents) {
        byCaller[event.caller] = (byCaller[event.caller] ?? 0) + 1;
      }
      telemetry.value = {
        totalCalls: historyEvents.length,
        totalTokensSaved: historyEvents.reduce((s, e) => s + (e.estimatedTokensSaved || 0), 0),
        avgLatencyMs: Math.round(historyEvents.reduce((total, event) => total + event.durationMs, 0) / historyEvents.length),
        byCaller,
        acceptanceReady: false,
        loopAlerts: [],
        convergenceHistory: [],
        recentEvents: historyEvents,
      };
    }
  }
  if (projectRoot.value) {
    await connectAndStart();
  }
  pollTimer = window.setInterval(() => {
    refreshWorkspaceFoldersHealth(selectedWorkspace.value);
    void pollLiveCockpit();
  }, 4000);
});

async function pollLiveCockpit(): Promise<void> {
  if (!observingDaemon || loading.value || scanning.value || pollInFlight || document.hidden) return;
  pollInFlight = true;
  const target = projectRoot.value;
  try {
    const [h, tel, result] = await Promise.all([measureDaemonHealth(target), queryTelemetry(target), queryDiagnostics(target)]);
    if (target !== projectRoot.value) return;
    if (!health.value) lintError.value = '';
    health.value = h;
    diagResult.value = result;
    telemetry.value = tel;
    errorMsg.value = null;
    if (tel?.recentEvents?.length) {
      void dbSyncTelemetry(projectRoot.value, tel.recentEvents);
    }
    await updateTrayStatus(
      diagnosticNotice.value || `${h.summary.errorCount} 错误 · 省 ${formatTokens(tel.totalTokensSaved)} Tokens`,
    );

    // 精准通知 1：从有错收敛到 0 错误（可验收）
    if (lastErrorCount !== null && lastErrorCount > 0 && !diagnosticNotice.value && h.summary.errorCount === 0) {
      pushNotify('Quiteer Loom · 全量错误已清零', 'AI 本轮修改已收敛至 0 错误，可以验收了。');
    }
    lastErrorCount = diagnosticNotice.value ? null : h.summary.errorCount;

    // 精准通知 2：检测到 Agent 死循环卡死 >= 3 次
    const topAlert = tel.loopAlerts[0];
    if (topAlert) {
      const sig = `${topAlert.file}:${topAlert.code}:${topAlert.repeatCount}`;
      if (sig !== lastLoopSignature) {
        lastLoopSignature = sig;
        pushNotify(
          'AI 卡死预警 · 建议人工介入',
          `${topAlert.lastCaller} 在 ${topAlert.file} [${topAlert.code}] 已连续重复 ${topAlert.repeatCount} 次未修复。`,
        );
      }
    }
  } catch (err) {
    if (target === projectRoot.value) { folderHealthMap.value = { ...folderHealthMap.value, [target]: null }; health.value = null; diagResult.value = null; telemetry.value = null; errorMsg.value = String(err); await updateTrayStatus('未连接本地服务'); }
  } finally {
    pollInFlight = false;
  }
}

onUnmounted(() => {
  unlistenTray?.();
  if (pollTimer !== null) window.clearInterval(pollTimer);
});

async function measureDaemonHealth(project: string) {
  const started = performance.now();
  const result = await queryDaemonHealth(project);
  if (project === projectRoot.value) daemonLatency.value = Math.round(performance.now() - started);
  return result;
}

const portMetrics = computed(() => [
  { label: '监听端点', value: ports.value.length },
  { label: '监听进程', value: new Set(ports.value.map(port => port.pid)).size },
  { label: '开发端点', value: ports.value.filter(port => classifyPort(port).kind === 'dev').length },
  { label: '当前筛选', value: filteredPorts.value.length },
]);

function portEndpoint(port: ListeningPortEntry) {
  const host = port.address.endsWith(':' + port.port) ? port.address.slice(0, -String(port.port).length - 1).replace(/^\[|\]$/g, '') : port.address;
  const local = host === '0.0.0.0' || host === '*' ? '127.0.0.1' : host === '::' ? '::1' : host;
  return (local.includes(':') ? '[' + local + ']' : local) + ':' + port.port;
}

async function openPort(port: ListeningPortEntry) {
  try {
    await openWorkspaceSourceLink('http://' + portEndpoint(port));
  } catch (error) { showToast(String(error)); }
}

const portColumns: TableColumn<(typeof filteredPorts.value)[number]>[] = [
  { accessorKey: 'port', header: '端口' },
  { accessorKey: 'command', header: '进程名' },
  { accessorKey: 'pid', header: 'PID' },
  { accessorKey: 'address', header: '监听地址' },
  { accessorKey: 'canTerminate', header: '操作' },
];

</script>

<template>
  <SConfigProvider :key="themeRevision" persist-theme :toast="{ position: 'bottom-right' }">
  <DesktopShell :tabs="primaryTabs" :system="systemTabs" :dynamic-tabs="pinnedTools"
    :projects="sidebarWorkspaces" :selected-project="activeWorkspace ? workspaceFolders(activeWorkspace)[0] : projectRoot || globalOption"
    :project="activeWorkspace?.name ?? currentScopeLabel" :online="!!health && !loading"
    @reconnect="connectAndStart" @select="selectWorkspaceFolder" @add="switchTab('workspaces'); handlePickWorkspaceDir()"
    :pins="marketplace.pins.value" @arrange="(id, action) => marketplace.arrange(id, action, pinnedTools.map(item => item.id))" :active="activeTab"
    :destinations="destinations" :version="desktopVersion"
    :shortcuts-enabled="shortcutsEnabled" :commands="paletteCommands" @navigate="switchTab" :pinned-view="pinnedView" @open-pin="openPin" @execute="executePaletteCommand">
    <template #actions>
      <DesktopThemeControls v-model:open="themeOpen" />
      <SPopover placement="bottom-end">
        <template #trigger>
          <SButton variant="ghost" size="sm" aria-label="桌面通知" title="桌面通知" @keydown.tab="enterPopover"><SIcon :icon="pluginIcon('lucide:bell')" /></SButton>
        </template>
        <div class="inline-group">
          <span>系统通知</span>
          <SSwitch :model-value="notificationsEnabled" :control-props="{ 'aria-label': '系统通知' }"
            size="sm" @update:model-value="toggleNotifications" />
        </div>
      </SPopover>
    </template>
    <template #status>
      <DesktopUpdater v-if="isTauriRuntime()" ref="desktopUpdater" />
      <span v-if="!isTauriRuntime()">浏览器预览</span>
      <span v-if="runtimeSnapshot?.isolationProtected !== undefined"><i class="loom-status-dot" :data-active="runtimeSnapshot.isolationProtected" aria-hidden="true" />
        {{ runtimeSnapshot?.isolationProtected ? '异常保护已开启' : '异常保护待确认' }}
      </span>
      <span v-if="enabled('ai-harness') && syncedTools.length" class="loom-status-summary">{{ syncedTools.join(' · ') }} 已同步</span>
      <span class="loom-status-spacer" />
      <span v-if="runtimeSnapshot?.kpis" class="loom-cache-size">插件缓存 {{ formatBytes(runtimeSnapshot.kpis.cacheBytes) }}</span>
      <span v-if="health && daemonLatency !== null && !sourcePage && !['library', 'todos', 'feishu-cli'].includes(activeTab)" class="loom-latency">本地服务 {{ daemonLatency }} ms</span>
    </template>

    <SAlert v-if="projectRoot && !health && !loading" class="service-warning" role="alert" color="warning" title="本地服务未连接，部分项目工具暂不可用">
      <SButton size="sm" variant="outline" @click="connectAndStart">重新连接</SButton>
      <details v-if="errorMsg"><summary>查看连接详情</summary>{{ plainText(errorMsg) }}</details>
    </SAlert>
    <div v-if="!pinnedView && activeTab !== 'sentry-observability' && repositoryItems.length > 1 && !sourcePage && !['workspaces', 'todos', 'plugins-hub', 'settings', 'library'].includes(activeTab)" class="repository-picker">
      <span class="muted">当前仓库</span>
      <SSelect size="sm" :model-value="projectRoot" :items="repositoryItems"
        :trigger-props="{ 'aria-label': '切换仓库', title: projectRoot }"
        @update:model-value="value => selectWorkspaceFolder(String(value))" />
    </div>
    <div v-if="!pinnedView && subTabs.length" class="section-tabs" role="group" aria-label="页面导航">
      <SButton v-for="tab in subTabs" :key="tab.id" size="sm" variant="ghost"
        :aria-pressed="selectedSubTab === tab.id" @click="switchTab(tab.id)">{{ tab.label }}</SButton>
    </div>
    <div v-if="aiPage" class="section-tabs" role="group" aria-label="AI 工具">
      <SButton size="sm" variant="ghost" :aria-pressed="activeTab === 'setup'" @click="switchTab('setup')">AI 接入</SButton>
      <SButton size="sm" variant="ghost" :aria-pressed="activeTab === 'skills-hub'" @click="switchTab('skills-hub')">技能库</SButton>
    </div>
    <div v-if="!pluginBlocked && ['cockpit', 'workspaces'].includes(activeTab)" class="loom-section-heading">
      <DesktopPageHeader :title="pageDetails[activeTab].title" :description="pageDetails[activeTab].description" />
    </div>
      <SAlert v-if="registryError" title="工作区读取失败" :description="plainText(registryError)" color="warning" role="alert">
        <SButton size="sm" variant="outline" @click="initWorkspaces">重新读取</SButton>
      </SAlert>
      <section v-if="activePlugin && pluginBlocked"
        class="page-content plugin-unavailable" role="alert">
        <DesktopPageHeader :title="pageDetails[activeTab]?.title ?? activePlugin.name" />
        <SCard :scrollable="false">
          <div class="plugin-recovery">
            <SIcon :icon="pluginIcon('lucide:circle-alert')" aria-hidden="true" />
            <div>
              <h2 class="panel-title">{{ storageIssue ? '蓝湖缓存异常' : activePlugin.status === 'circuit_open' ? '插件已暂停' : '插件冲突' }}</h2>
              <p>{{ storageIssue ? '本地缓存需要核对，请打开插件详情。' : activePlugin.conflictNotice || '连续调用失败，已暂停此插件。恢复后可重新尝试。' }}</p>
            </div>
            <SButton v-if="!storageIssue && activePlugin.status === 'circuit_open'" color="primary" size="sm"
              :disabled="marketplace.busy.value" @click="recoverPlugin(activePlugin.id)">一键恢复</SButton>
            <SButton variant="outline" size="sm" @click="showPlugin(activePlugin.id)">查看插件详情</SButton>
          </div>
        </SCard>
      </section>
      <section v-else-if="needsSetup" class="page-content">
        <SCard :scrollable="false">
          <p>{{ !projectRoot && activeTab !== 'feishu-cli' ? '请先选择项目，再使用此功能。' : '请先在插件市场启用相关工具。' }}</p>
          <SButton v-if="!projectRoot && activeTab !== 'feishu-cli'" size="sm" @click="switchTab('workspaces')">工作区管理</SButton>
          <SButton v-else size="sm" @click="openCurrentPlugins">管理插件</SButton>
        </SCard>
      </section>
      <section v-else-if="activeTab === 'tools'" class="page-content">
        <header class="loom-workspace-heading"><h1>已启用工具</h1><small>最多钉选 {{ pinLimit }} 个工具</small></header>
        <SAlert v-if="marketplace.error.value" color="warning" :description="marketplace.error.value">
          <SButton size="sm" @click="marketplace.refresh()">重新读取</SButton>
        </SAlert>
        <h2 class="panel-title">独立专属页 · {{ tools.length }}</h2>
        <div v-if="tools.length" class="tool-grid">
          <div v-for="tool in tools" :key="tool.id" class="tool-entry">
            <div><SButton variant="ghost" size="sm" @click="switchTab(tool.id)">{{ tool.label }}</SButton>
              <small>{{ tool.state.label }}</small></div>
            <SButton v-if="sectionFor(tool.id) === 'tools'" size="sm" variant="outline"
              :disabled="!marketplace.pins.value.includes(tool.id) && marketplace.pins.value.length >= pinLimit"
              @click="marketplace.arrange(tool.id, 'pin')">{{ marketplace.pins.value.includes(tool.id) ? '取消钉选' : '钉选到侧栏' }}</SButton>
          </div>
        </div>
        <SEmpty v-else-if="!marketplace.error.value" :description="marketplace.busy.value ? '正在读取工具…' : '暂无已启用的专属页'">
          <SButton size="sm" @click="openCurrentPlugins">选择插件</SButton>
        </SEmpty>
        <header class="loom-workspace-heading"><h2 class="panel-title">后台工具 · {{ background.length }}</h2>
          <SButton size="sm" variant="outline" @click="openCurrentPlugins">管理后台工具</SButton></header>
        <p class="muted">启用后供 AI 按需调用，可在全部插件中管理开关。</p>
        <div class="inline-group"><STag v-for="item in background" :key="item.id" variant="soft" size="sm">{{ metaFor(item.id)?.label }}</STag></div>
        <div v-if="marketplace.pins.value.length > pinnedTools.length" class="inline-group">
          <template v-for="id in marketplace.pins.value" :key="id">
            <SButton v-if="!tools.some(tool => tool.id === id)" size="sm" variant="ghost"
              @click="marketplace.arrange(id, 'pin')">取消钉选 {{ pageDetails[id]?.title ?? id }}（当前不可用）</SButton>
          </template>
        </div>
      </section>
      <GlobalOverview v-else-if="activeTab === 'overview' && !projectRoot" :todos="todos" :todo-error="todoReadError"
        :plugins="enabledPlugins" :plugin-error="plainText(marketplace.error.value)" :loading="marketplace.busy.value"
        @navigate="switchTab" @detail="showPlugin" @toggle-todo="handleToggleTodoStatus" @add-todo="openCreateTodoModal"
        @retry-todos="refreshTodos" @retry-plugins="marketplace.refresh" />
      <WorkspaceOverview v-else-if="activeTab === 'overview'"
        :todo-read-error="todoReadError" :project="folderBasename(projectRoot)"
        :snapshots="snapshots" :diagnostics="diagResult" :is-git="Boolean(currentWorktree)"
        :plugins="marketplace.plugins.value" :sources="activeWorkspace?.sources ?? []" :root="projectRoot"
        :feishu-session="feishuSession" :port-count="portsRead ? ports.length : undefined" :ai-label="isTauriRuntime() ? clients.label : ''"
        :ai-summary="autoHarness.details.value" :ai-busy="autoHarness.busy.value" @clients="refreshClients"
        :plugin-busy="marketplace.busy.value" @recover="recoverPlugin"
        @preset="onboardingOpen = true" @detail="showPlugin" :snapshot-ready="snapshotReady" @snapshot="handleCreateSnapshot"
        @scan="runLintNow" @toggle-todo="handleToggleTodoStatus" @add-todo="openCreateTodoModal"
        :diagnostic-notice="health ? diagnosticNotice : ''" :check-error="selfCheckError" :health="health" :telemetry="telemetry" :todos="todos" :checks="selfCheck" :connecting="loading"
        @recheck="triggerSelfCheck(true)"
        @navigate="switchTab"
      />

      <!-- 0. AI 托管驾驶舱详情页 -->
      <CockpitPanel v-else-if="activeTab === 'cockpit'" :telemetry="telemetry" :project-root="projectRoot"
        :file-locks="fileLocks" :lock-read-error="gitSafetyEnabled ? lockReadError : 'Git 安全未启用或已暂停，无法读取文件锁。'" :branch-overlaps="branchOverlaps" :overlap-warnings="overlapWarnings"
        @refresh-activity="pollLiveCockpit" @refresh-locks="refreshShieldState" @unlock="handleForceUnlock"
      />

      <SentryPage :workspaces="workspaceSelectItems.slice(1)" @configure="showPlugin('sentry-observability')" @copy="value => copyText('sentry', value, 'AI 排障现场包')" v-else-if="activeTab === 'sentry-observability'" :key="projectRoot" :root="projectRoot" @created="refreshTodos" />
      <DatabasePage v-else-if="activeTab === 'dbhub'" :key="projectRoot" :root="projectRoot" />

      <DesktopSettings @theme="themeOpen = true" @presets="openCurrentPlugins" @onboard="onboardingOpen = true" v-else-if="activeTab === 'settings'" :project-root="projectRoot" :version="desktopVersion"
        :notifications-enabled="notificationsEnabled" :shortcuts-enabled="shortcutsEnabled" :native="isTauriRuntime()"
        :cache-bytes="runtimeSnapshot?.kpis?.cacheBytes" @notifications="toggleNotifications"
        @shortcuts="shortcutsEnabled = $event" @workspaces="switchTab('workspaces')" @update="desktopUpdater?.show()"
        @copy="(value, label) => copyText('settings-path', value, label)" />
      <section v-else-if="activeTab === 'workspaces'" class="page-content">
        <div class="inline-group workspace-selection">
          <strong>当前工作区</strong>
          <span>{{ activeWorkspace?.name ?? currentScopeLabel }}</span>
          <span v-if="currentWorktree" class="loom-branch">
            <SIcon :icon="pluginIcon('lucide:git-branch')" aria-hidden="true" />{{ currentWorktree.branch || '分离 HEAD' }}
          </span>
          <SButton v-if="projectRoot" size="sm" variant="ghost" @click="selectWorkspaceFolder('')">切回全局</SButton>
        </div>
        <div class="split-workbench">
          <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
            <template #header>
              <h2 class="panel-title">工作区列表<span v-if="registryReady"> ({{ workspaces.length }})</span></h2>
              <SButton color="primary" size="sm" :disabled="!registryReady" @click="handlePickWorkspaceDir">+ 新建工作区</SButton>
            </template>
            <SEmpty
              v-if="registryReady && workspaces.length === 0"
              size="sm"
              description="尚未添加本地工作区，点击右上角「+ 新建工作区」接入你的第一个真实项目"
            />
            <SList v-else-if="workspaces.length" size="sm" class="record-list workspace-list">
              <SListItem v-for="ws in workspaces" :key="ws.path" class="workspace-row"
                :data-selected="selectedWorkspace?.path === ws.path">
                <div class="workspace-row-title">
                  <SButton
                    size="sm"
                    class="workspace-name"
                    variant="ghost"
                    :aria-pressed="selectedWorkspace?.path === ws.path"
                    @click="selectedWorkspacePath = ws.path"
                  >{{ ws.name }}</SButton>
                  <STag v-if="isWorkspaceActive(ws)" color="primary" variant="soft" size="sm">当前使用</STag>
                </div>
                <div class="workspace-row-details">
                  <div v-if="workspaceFolders(ws).length === 1" class="muted mono">{{ ws.path }}</div>
                  <small class="muted">{{ workspaceFolders(ws).length }} 个文件夹 · {{ ws.sources.length }} 个链接</small>
                </div>
                <div class="workspace-row-actions inline-group">
                  <SButton v-if="!isWorkspaceActive(ws)" variant="outline" size="sm" @click="activateWorkspace(ws)">设为当前</SButton>
                  <SButton variant="ghost" size="sm" @click="handleDeleteWorkspace(ws)">移除</SButton>
                </div>
              </SListItem>
            </SList>
          </SCard>

          <div v-if="selectedWorkspace" class="section-stack">
            <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
              <template #header>
                <div>
                  <h2 class="panel-title">项目设置 · {{ selectedWorkspace.name }}</h2>
                  <div class="muted">可绑定多个平级仓库，在工作台或工具页切换当前仓库。</div>
                </div>
              </template>

              <div class="inline-group section-tools">
                <span class="muted">项目名称</span>
                <SInput
                  v-model="workspaceNameDraft"
                  size="sm"
                  class="grow-field"
                  placeholder="输入工作区项目名称（如：众讯OA）"
                  @keyup.enter="handleSaveWorkspaceName"
                  @blur="handleSaveWorkspaceName"
                />
                <SButton variant="pure" size="sm" @click="handleSaveWorkspaceName">保存名称</SButton>
              </div>

              <div class="panel-heading section-tools">
                <h2 class="panel-title">源文件夹 ({{ workspaceFolders(selectedWorkspace).length }})</h2>
                <SButton color="primary" size="sm" @click="handleAddWorkspaceFolder">+ 添加文件夹</SButton>
              </div>

              <div class="section-stack">
                <SList size="sm" class="record-list">
                  <SListItem
                    v-for="folder in workspaceFolders(selectedWorkspace)"
                    :key="folder"
                  >
                    <div class="record-row">
                      <div class="grow-field">
                        <div class="inline-group">
                          <strong>{{ folderBasename(folder) }}</strong>
                          <STag v-if="startingFolders.has(folder) || (projectRoot === folder && loading)" variant="soft" size="sm">连接中…</STag>
                          <STag v-else-if="folderHealthMap[folder]" color="primary" variant="soft" size="sm">
                            本地服务已连接
                          </STag>
                          <STag v-else variant="soft" size="sm">
                            {{ folderFailures[folder] ? '未连接' : folderHealthMap[folder] === undefined ? '检测中…' : '离线' }}
                          </STag>
                        </div>
                        <div class="muted mono">{{ folder }}</div>
                        <SentryBinding v-if="enabled('sentry-observability')" :root="folder" @configure="showPlugin('sentry-observability')" />
                        <div v-if="folderFailures[folder]" class="muted">
                          {{ folderFailures[folder].includes('已手动停止') ? '本地服务已手动停止' : '本地服务没有响应，请重新连接。' }}
                          <details><summary>查看技术详情</summary>{{ folderFailures[folder] }}</details>
                        </div>
                      </div>
                      <div class="inline-group">
                        <SButton v-if="folderHealthMap[folder] === null && !startingFolders.has(folder) && !(projectRoot === folder && loading)"
                          variant="pure" size="sm" @click="startFolder(folder)">
                          {{ folderFailures[folder] ? '重新连接' : '启动本地服务' }}
                        </SButton>
                        <SButton
                          v-if="workspaceFolders(selectedWorkspace).length > 1"
                          variant="pure"
                          size="sm"
                          @click="handleRemoveWorkspaceFolder(folder)"
                        >
                          移除
                        </SButton>
                      </div>
                    </div>
                  </SListItem>
                </SList>
              </div>
            </SCard>
          </div>

          <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }" v-else>
            <template #header>
              <h2 class="panel-title">还没有选中的工作区</h2>
            </template>
            <SEmpty
              size="sm"
              description="点击「新建工作区」添加本地目录。可为同一工作区添加多个仓库。"
            />
          </SCard>
        </div>
      </section>

      <section v-else-if="activeTab === 'todos'" class="page-content loom-todos">
        <header class="loom-workspace-heading">
          <div class="inline-group">
            <h1>待办队列</h1>
            <span v-if="todosLoaded" class="muted">{{ filteredTodos.length }} 项</span>
          </div>
          <div class="inline-group">
            <SButton size="sm" variant="ghost" @click="refreshTodos">刷新</SButton>
            <SButton v-if="hasTodoDraft" variant="outline" size="sm" @click="openCreateTodoModal">继续草稿</SButton>
            <SButton color="primary" size="sm" @click="openCreateTodoModal">
              <SIcon :icon="pluginIcon('lucide:plus')" aria-hidden="true" /> 新建待办
            </SButton>
          </div>
        </header>
        <div class="todo-filters">
          <SSegment v-model="todoFilter" size="sm" :list-props="{ 'aria-label': '筛选待办状态' }"
            :items="[{ value: 'all', label: '全部' }, { value: 'pending', label: '待处理' }, { value: 'in-progress', label: '进行中' }, { value: 'done', label: '已完成' }]" />
          <div class="inline-group">
            <SSelect v-model="todoScopeFilter" size="sm" :trigger-props="{ 'aria-label': '筛选待办工作区' }"
              :items="[{ value: 'all', label: '全部工作区' }, ...todoScopeItems]" />
            <SInput v-model="todoSearch" size="sm" class="search-field" placeholder="搜索待办…" :control-props="{ 'aria-label': '搜索待办' }" clearable>
              <template #leading><SIcon :icon="pluginIcon('lucide:search')" aria-hidden="true" /></template>
            </SInput>
            <SSelect v-model="todoPriority" size="sm" :trigger-props="{ 'aria-label': '筛选优先级' }"
              :items="[{ value: 'all', label: '所有优先级' }, { value: 'high', label: 'P1 高优' }, { value: 'normal', label: 'P2 普通' }]" />
            <SSegment v-model="todoView" size="sm" :list-props="{ 'aria-label': '待办视图' }"
              :items="[{ value: 'grid', label: '卡片' }, { value: 'table', label: '表格' }]" />
          </div>
        </div>

        <SAlert v-if="todoReadError" role="alert" color="warning" variant="soft" :description="todoReadError">
          <SButton variant="outline" size="sm" @click="refreshTodos">重新读取</SButton>
        </SAlert>
        <WorkspaceTodoList v-if="todosLoaded && (todos.length || !todoReadError)" :todos="filteredTodos" :mode="todoView" :is-filtered="todoScopeFilter !== 'all' || todoFilter !== 'all' || todoPriority !== 'all' || Boolean(todoSearch.trim())"
            @toggle="handleToggleTodoStatus" @edit="openEditTodoModal" @remove="handleDeleteTodo" @preview="lightboxSrc = $event" />

      </section>

      <SourceLibraryPage v-else-if="sourcePage || activeTab === 'library' || activeTab === 'feishu-cli'" :key="sourcePage?.id ?? 'library'"
        :page="sourcePage" :project-root="projectRoot" :workspaces="workspaces" :ready="registryReady" :error="registryError"
        :save-source="storeSource" :delete-source="deleteSource"
        @notify="showToast" @request-confirm="requestConfirm">
        <template #account>
          <section v-if="sourcePage?.id === 'sources-feishu'" class="account-settings" aria-label="飞书账号">
            <SButton v-if="!enabled('quiteer-plugin-feishu-tables')" size="sm" @click="showPlugin('quiteer-plugin-feishu-tables')">启用飞书</SButton>
            <FeishuConnection v-else :session="feishuSession" :progress="feishuProgress" :action="feishuAction"
              :error="plainText(feishuError || feishuSession.error || '')" @bind="handleStartFeishuQr" @logout="handleLogoutFeishu"
              @install="handleInstallFeishuCli" @uninstall="handleUninstallFeishuCli" @check="runFeishuAction('check')"
              @open="url => openWorkspaceSourceLink(url).catch(err => showToast(String(err)))"
              @copy="url => copyText('feishu-grant', url, '授权链接')" />
          </section>
        </template>
        <template #tasks>
          <FeishuTasksCard v-if="sourcePage?.id === 'sources-feishu' && enabled('quiteer-plugin-feishu-tables') && feishuSession.loggedIn" :session="feishuSession" />
        </template>
      </SourceLibraryPage>

      <section v-else-if="activeSlot" class="page-content">
        <DesktopPageHeader :title="activeSlot.navSlot!.title" :description="activeSlot.description" />
        <STag>{{ activeSlot.status }}</STag>
        <SButton size="sm" @click="switchTab('plugins-hub')">管理插件</SButton>
      </section>
      <section v-else-if="activeTab === 'runtime' && projectRoot && !health" class="page-content">
        <p v-if="loading" role="status">正在连接本地服务…</p>
      </section>
      <PluginMarketplace v-else-if="['plugins-hub', 'runtime'].includes(activeTab)"
        :key="JSON.stringify([activeTab, projectRoot, marketRoot])" :marketplace="displayedMarket"
        :project-market="activeTab === 'plugins-hub' && !marketRoot && projectRoot ? marketplace : undefined"
        :project-label="currentScopeLabel"
        :scope="(activeTab === 'runtime' ? projectRoot : marketRoot) || globalOption" :scope-items="workspaceSelectItems"
        :scope-root="activeTab === 'runtime' ? projectRoot : marketRoot"
        :current="!separateMarket" :local-overrides="localOverrides" @scope="changeMarketScope" @defaults-changed="projectRoot && marketplace.refresh()"
        :detail-id="detailId" @closed="detailId = ''" :runtime="activeTab === 'runtime'"
        @global-config="showPlugin" @workspace="openMarketTool" @confirm="requestConfirm" @notify="showToast"
        @copy="(value, label) => copyText('marketplace', value, label)" @inspect="inspectTool">
        <template #default="{ id }">
          <DesktopDiagnostics v-if="id === 'frontend-diagnostics' && frontendDiagnosticsEnabled" :result="diagResult" :health="health"
            :notice="health ? diagnosticNotice : ''" :history="telemetry?.convergenceHistory ?? []" :preflight="preflight" :error="health ? lintError || diagResult?.lintFailure || null : null"
            :project="projectRoot" :scanning="scanning" :loading="loading"
            @connect="connectAndStart" @scan="runLintNow"
            @copy="(value, label) => copyText('diagnostic', value, label)"
            @stop="requestConfirm({ title: '停止本地服务？', message: '仅停止当前仓库的本地服务。', confirmLabel: '停止', danger: true, onConfirm: stopCurrentDaemon })"
          />

          <section v-else-if="id === 'port-radar' && portRadarEnabled" class="page-content">
            <header class="loom-page-heading">
              <div><h1>端口与进程雷达</h1><p>本机 TCP 监听端点</p></div>
              <div class="inline-group port-filters">
                <SSegment
                  :model-value="portFilterMode"
                  :items="[{ value: 'dev', label: '仅开发进程' }, { value: 'all', label: portsRead ? `全部 (${ports.length})` : '全部' }]"
                  size="sm"
                  @update:model-value="(val) => (portFilterMode = val as 'dev' | 'all')"
                />
                <SInput
                  v-model="portSearch"
                  size="sm"
                  class="search-field"
                  placeholder="搜索地址、端口、PID 或进程…" :control-props="{ 'aria-label': '搜索监听端口' }"
                  clearable
                />
                <SButton color="primary" size="sm" :disabled="!portRadarEnabled || portsLoading" @click="refreshPorts"><SIcon :icon="pluginIcon('lucide:refresh-cw')" /> 刷新扫描</SButton>
              </div>
            </header>
            <SAlert v-if="portsError" title="端口扫描未完成" :description="portsError" color="warning" role="alert" />
            <p v-else-if="portsLoading" role="status">正在扫描本机监听端口…</p>
            <DesktopMetrics v-else-if="portsRead" label="监听端口指标" :items="portMetrics" />
            <SCard v-if="!portsLoading && !portsError" :scrollable="false" class="port-results">
              <SEmpty
                v-if="filteredPorts.length === 0"
                size="sm"
                :description="!portRadarEnabled ? '请在插件中心启用此工作区的端口雷达' : ports.length === 0 ? '暂无检测到监听端口，点击右上角「刷新扫描」刷新' : '当前筛选下无匹配端口，可切换上方筛选条件或「全部」查看'"
              />
              <STable v-else
                :data="filteredPorts"
                :columns="portColumns"
                :row-key="(row) => row.pid + '-' + row.port + '-' + row.address"
                :content-props="{ 'aria-label': '端口与进程雷达' }"
                :ui="{ scroll: 'table-scroll' }"
                size="sm"
                bordered
                rounded
              >
                <template #port="{ row: p }">
                  <span class="mono"><strong>:{{ p.port }}</strong></span>
                </template>
                <template #command="{ row: p }">
                  <span class="mono">{{ p.command }}</span>
                </template>
                <template #pid="{ row: p }">
                  <span class="mono muted">{{ p.pid }}</span>
                </template>
                <template #address="{ row: p }">
                  <span class="mono muted">{{ p.address }}</span>
                </template>
                <template #canTerminate="{ row: p }">
                  <div class="inline-group port-actions">
                  <SButton size="sm" variant="outline" @click="openPort(p)">打开 HTTP</SButton>
                  <SButton size="sm" variant="outline" @click="copyText('port', p.address, '监听地址')">复制地址</SButton>
                  <STag v-if="!p.canTerminate" color="accent" variant="soft" size="sm" title="系统核心进程受保护，不建议终止">系统保护</STag>
                    <SButton
                      v-else
                      variant="outline"
                      color="destructive"
                      size="sm"
                      @click="confirmKillPid(p)"
                    >
                      结束进程
                    </SButton>
                  </div>
                </template>
              </STable>
            </SCard>
          </section>

          <section v-else-if="id === 'git-safety' && gitSafetyEnabled" class="page-content">
            <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
              <template #header>
                <div>
                  <h2 class="panel-title">创建安全快照</h2>
                  <div class="muted">在 AI 批量改代码前一键存盘，不产生多余 commit、不污染 git status 与分支历史。</div>
                </div>
                <SButton variant="pure" size="sm" @click="refreshGitSafety">刷新快照</SButton>
              </template>
              <div class="inline-group">
                <SInput v-model="snapshotLabel" size="sm" class="search-field" placeholder="快照标签（如 before-refactor）" clearable />
                <SButton color="primary" size="sm" :disabled="!worktrees.length || !snapshotReady" @click="handleCreateSnapshot">
                  立即打安全快照
                </SButton>
              </div>
            </SCard>

            <SCard :scrollable="false" title="历史安全快照">
              <SEmpty v-if="!snapshots.length" size="sm"
                :description="worktrees.length ? '当前仓库暂无安全快照，可在上方创建。' : '请先选择本地 Git 仓库。'" />
              <SList v-else class="record-list">
                <SListItem v-for="snap in snapshots" :key="snap.refName" class="git-list-item">
                  <div class="inline-group">
                    <strong>{{ snap.label }}</strong>
                    <STag variant="soft" size="sm" class="mono">{{ snap.sha.slice(0, 8) }}</STag>
                  </div>
                  <code>{{ snap.refName }}</code>
                </SListItem>
              </SList>
            </SCard>
          </section>

        </template>
      </PluginMarketplace>

      <SkillsLibrary v-else-if="activeTab === 'skills-hub'" :project-root="projectRoot" :key="projectRoot"
        @notify="showToast" @request-confirm="requestConfirm" />

      <section v-else-if="activeTab === 'setup'" class="page-content loom-ai">
        <header class="loom-workspace-heading loom-ai-heading">
          <h1>AI 接入</h1>
          <SSegment v-model="aiView" size="sm" :list-props="{ 'aria-label': 'AI 接入视图' }"
            :items="[{ value: 'clients', label: 'AI 客户端 (' + clientGuides.length + ')' }, { value: 'mcp', label: 'MCP 端点' }]" />
          <SButton v-if="isTauriRuntime()" class="loom-primary-action" size="sm" :variant="clients.ready ? 'outline' : undefined"
            :disabled="autoHarness.busy.value" @click="refreshClients">
            <SIcon :icon="pluginIcon('lucide:refresh-cw')" />{{ clients.label }}
          </SButton>
        </header>
        <div v-if="aiView === 'clients'" class="loom-client-grid">
          <SCard v-for="guide in clientGuides" :key="guide.id" :scrollable="false" :content-props="{ class: 'loom-client-card' }">
            <div class="loom-client-heading">
              <span class="loom-client-icon"><img :src="'/clients/' + guide.id + '.svg'" width="30" height="30" alt="" /></span>
              <div><h2>{{ guide.id === 'codex' ? 'Codex CLI' : guide.name }}</h2></div>
              <STag :color="clients.verified.includes(guide.id) ? 'success' : 'accent'" variant="soft" size="sm">
                {{ clients.verified.includes(guide.id) ? '已接入' : '未接入' }}
              </STag>
            </div>
            <p v-if="clients.conflicts.includes(guide.id)" role="status">已有个人配置，已为你保留。</p>
            <SButton v-if="isTauriRuntime()" size="sm" :disabled="autoHarness.busy.value || !installedAgents[guide.id]"
              @click="changeClient(guide.id, clients.verified.includes(guide.id))">
              {{ clients.verified.includes(guide.id) ? '断开并恢复原配置' : clients.problems(guide.id).length ? '重试同步' : '接入' }}
            </SButton>
            <SButton size="sm" variant="ghost" @click="showClientConfig(guide.id)">查看配置</SButton>
          </SCard>
        </div>
        <SCard v-if="isTauriRuntime()" :scrollable="false">
          <div class="panel-heading">
            <SLabel for="auto-harness">启动时自动接入 AI 工具</SLabel>
            <SSwitch :model-value="autoHarness.report.value?.enabled ?? false" :disabled="autoHarness.busy.value"
              :control-props="{ id: 'auto-harness', 'aria-label': '启动时自动接入 AI 工具' }"
              @update:model-value="value => autoHarness.run(value ? 'on' : 'off')" />
          </div>
          <p class="muted" role="status" style="white-space: pre-line">{{ autoHarness.details.value }}</p>
          <SButton size="sm" variant="pure" :disabled="autoHarness.busy.value" @click="autoHarness.run('status')">重新检测</SButton>
          <details v-if="autoHarness.error.value || autoHarness.report.value?.errors.length">
            <summary>查看技术详情</summary><p>{{ plainText(autoHarness.error.value || autoHarness.report.value?.errors.join('\n') || '') }}</p>
          </details>
        </SCard>
        <div v-if="aiView === 'mcp'" id="client-configuration" tabindex="-1" class="section-stack">
        <SClipboard v-if="clientConfigPath" class="loom-client-path" size="sm" variant="outline"
          :value="clientConfigPath" :copy-text="clientConfigPath" copied-text="已复制路径" />
        <SSegment v-model="activeAgent" size="md" :list-props="{ 'aria-label': '选择 AI 工具' }"
          :items="clientGuides.map(guide => ({ value: guide.id, label: guide.id === 'deepseek' ? 'DSH' : guide.id === 'antigravity' ? 'Antigravity' : guide.name }))" />

        <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
          <template #header>
            <div>
              <h2 class="panel-title">集成能力</h2>
              <div class="muted">关闭任意项后，当前工具会按所选能力生成配置。</div>
            </div>
            <div class="inline-group">
              <STag color="primary" variant="soft" size="sm">{{ enabledIntegrationCount }} / {{ visibleIntegrationSwitches.length }} 已开启</STag>
              <SButton variant="pure" size="sm" @click="enableAllIntegrations">全部开启</SButton>
            </div>
          </template>
          <SList class="record-list">
            <SListItem v-for="item in visibleIntegrationSwitches" :key="item.key">
              <div class="switch-info">
                <div class="inline-group">
                  <strong>{{ item.label }}</strong>
                  <STag :color="!item.unavailable && integrationToggles[item.key] ? 'primary' : 'accent'" variant="soft" size="sm">{{ item.tag }}</STag>
                  <STag v-if="item.unavailable" color="accent" variant="soft" size="sm">当前平台不可用</STag>
                  <STag
                    v-else-if="!['includeChromeDevTools', 'includeModernWebGuidance', 'includeWindowsMcp', 'includeMacPeekaboo'].includes(item.key)"
                    color="success"
                    variant="soft"
                    size="sm"
                  >随包内置</STag>
                  <STag
                    v-else-if="item.key === 'includeWindowsMcp'"
                    :color="runtimePrereqs.externalMcp?.['windows-mcp'] ? 'primary' : 'accent'"
                    variant="soft"
                    size="sm"
                  >{{ runtimePrereqs.externalMcp?.['windows-mcp'] ? '已找到启动程序' : '需安装 Windows-MCP 或 uv' }}</STag>
                  <STag
                    v-else
                    :color="runtimePrereqs.npx ? 'primary' : 'accent'"
                    variant="soft"
                    size="sm"
                  >{{ runtimePrereqs.npx ? 'npx 就绪' : '缺 npx' }}</STag>
                </div>
                <div class="muted">{{ item.desc }}</div>
              </div>
              <template #trailing>
                <SSwitch
                  :model-value="!item.unavailable && integrationToggles[item.key]" :disabled="item.unavailable"
                  :control-props="{ 'aria-label': item.label }"
                  size="sm" @update:model-value="toggleIntegration(item.key)"
                />
              </template>
            </SListItem>
          </SList>
        </SCard>

        <SAlert
          color="primary"
          variant="soft"

          :title="currentAgentGuide.tipTitle"
          :description="currentAgentGuide.tipBody"
        />

        <SCard v-if="activeAgent === 'deepseek'" :scrollable="false">
          <div class="section-stack">
            <span class="muted">{{ projectRoot || '请先选择项目目录' }}</span>
            <div class="inline-group">
              <SButton color="primary" size="sm" :disabled="!projectRoot || dshBusy" @click="generateDshSetup">
                {{ dshBusy ? '正在生成…' : '生成 DSH 启动配置' }}
              </SButton>
              <SButton v-if="dshCommand" size="sm" variant="outline" @click="copyText('dsh-launch', dshCommand, '启动命令')">复制启动命令</SButton>
            </div>
            <SAlert v-if="dshError" color="destructive" :description="dshError" role="alert" />
            <code v-if="dshCommand" class="mono" style="overflow-wrap: anywhere" role="status">{{ dshCommand }}</code>
          </div>
        </SCard>

        <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }" v-for="block in currentAgentGuide.blocks" :key="block.key">
          <template #header>
            <div>
              <div class="panel-title">{{ block.title }}</div>
              <div class="muted">{{ block.description }}</div>
            </div>
            <div class="inline-group">
              <SButton
                variant="pure"
                size="sm"
                class="mono"
                title="点击复制目标文件路径"
                @click="copyText(block.key + '-path', block.targetPath, block.targetPath)"
              >
                {{ block.targetPath }}
              </SButton>
              <SButton
                v-if="block.format !== 'CLI'"
                color="primary"
                size="sm"
                title="写入目标配置文件，写入前先备份旧文件"
                @click="handleWriteConfig(block.targetPath, block.content)"
              >
                一键写入
              </SButton>
            </div>
          </template>
          <div class="config-preview">
            <div class="config-preview-toolbar">
              <STag color="accent" variant="soft" size="sm">{{ block.format }}</STag>
              <SClipboard :value="block.content" :copy-icon="copyConfigIcon" :copied-icon="copiedConfigIcon"
                type="button" only-icon color="accent" variant="soft" size="sm" title="复制配置"
                :aria-label="'复制 ' + block.title"
                @copied="showToast(`已复制：${currentAgentGuide.name} ${block.format} 配置`)"
                @copy-error="showToast('复制失败，请手动选中复制')" />
            </div>
            <SScrollArea type="auto" size="sm" :ui="{ viewport: 'config-preview-viewport', thumb: 'config-preview-thumb' }"
              :viewport-props="{ tabindex: 0, role: 'region', 'aria-label': block.title + ' · ' + block.format }">
              <pre><code>{{ block.content }}</code></pre>
            </SScrollArea>
          </div>
        </SCard>
        </div>
      </section>

      <section v-else class="page-content">
        <SCard :scrollable="false" :header-props="{ class: 'panel-heading' }">
          <template #header>
            <span class="panel-title">{{ activeModule.name }}</span>
            <STag color="accent" variant="soft" size="sm">{{ activeModule.badge }}</STag>
          </template>
          <p class="summary">{{ activeModule.description }}</p>
        </SCard>
      </section>
  </DesktopShell>
  <OnboardingModal v-if="onboardingOpen" :key="projectRoot" :stack="marketplace.stack.value" :git="Boolean(currentWorktree)" :catalog="marketplace.plugins.value" :minimal-disabled="Boolean(projectRoot) && !presetReady()"
    @dismiss="dismissOnboarding" @minimal="enterMinimalWorkspace" @enter="enterWorkspace" />

        <TodoComposerModal
          v-if="todoModalOpen || activeTab === 'todos'" :key="todoDraftKey"
          :open="todoModalOpen"
          :editing-todo="editingTodo" v-model:scope="todoScope" :scopes="todoScopeItems"
          :draft-key="todoDraftKey"
          @close="todoModalOpen = false"
          :save-error="todoError"
          :save="handleTodoModalSubmit"
          @draft-change="(v) => (hasTodoDraft = v)"
          @preview-image="(src) => (lightboxSrc = src)"
          @request-confirm="requestConfirm"
        />

        <SDialog
          :open="Boolean(lightboxSrc)"
          title="预览截图"
          class="image-popup loom-dialog"
          @update:open="(open) => { if (!open) lightboxSrc = null }"
        >
          <img v-if="lightboxSrc" :src="lightboxSrc" class="preview-image" alt="待办附件截图" />
        </SDialog>

    <ConfirmActionDialog
      :request="pendingConfirmation"
      @cancel="dismissConfirmDialog"
      @confirm="acceptConfirmDialog"
    />
  </SConfigProvider>
</template>
