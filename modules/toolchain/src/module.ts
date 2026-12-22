import type {
  ShadowModuleHealth,
  ShadowModuleInstance,
  ShadowModuleManifest,
} from '@quiai/loom-protocol';
import { ShadowToolchainDaemon, type DaemonOptions } from './daemon/daemon.js';

export const TOOLCHAIN_MODULE_MANIFEST: ShadowModuleManifest = {
  id: 'toolchain',
  name: 'AI 影子工具链',
  version: '0.5.0',
  description: '零侵入后台守护进程：项目上下文、资料源、待办与插件市场',
  ipcMethods: [
    'health',
    'shutdown',
  ],
  mcpTools: [
    'get_daemon_status',
  ],
  hasUiPanel: true,
};

/**
 * 将 ShadowToolchainDaemon 封装为符合 QuiAI Loom 统一契约的第一个标准模块。
 */
export class ToolchainModule implements ShadowModuleInstance {
  public readonly manifest = TOOLCHAIN_MODULE_MANIFEST;
  public readonly daemon: ShadowToolchainDaemon;

  constructor(options: DaemonOptions) {
    this.daemon = new ShadowToolchainDaemon(options);
  }

  public async start(): Promise<void> {
    await this.daemon.start();
  }

  public async stop(): Promise<void> {
    await this.daemon.stop();
  }

  public getHealth(): ShadowModuleHealth {
    const h = this.daemon.getHealth();
    return {
      moduleId: this.manifest.id,
      status: 'running',
      summary: `Daemon uptime ${h.uptimeMs}ms`,
      updatedAt: new Date().toISOString(),
      metrics: {
        uptimeMs: h.uptimeMs,
      },
    };
  }
}
