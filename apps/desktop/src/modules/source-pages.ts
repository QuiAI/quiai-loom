import type { WorkspaceSourceKind } from '../composables/useShadowBridge';

interface SourcePage {
  id: string;
  label: string;
  pluginPage?: string;
  description: string;
  kinds: readonly WorkspaceSourceKind[];
}

export const sourcePages: readonly SourcePage[] = [
  { id: 'sources-feishu', label: '飞书资料', pluginPage: 'feishu-cli', description: '多维表格、电子表格、云文档与知识库页面', kinds: ['feishu-table'] },
  { id: 'sources-lanhu', label: '蓝湖原型', pluginPage: 'sources-lanhu', description: '查看原型快照，按需拉取最新资料', kinds: ['lanhu'] },
  { id: 'sources-api', label: '接口文档', description: '登记接口文档，管理试读与登录', kinds: ['api-doc'] },
  { id: 'sources-other', label: '其他', description: '自定义场景、MasterGo 与其他项目链接', kinds: ['scenario', 'mastergo', 'custom'] },
];
export type { SourcePage };
