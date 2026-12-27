// Directory shortcuts have no effect on source grants, plugin settings or the active project.
export interface DirectoryWorkspace {
  name: string;
  folders: string[];
}

export type DirectoryWorkspaceEdit =
  | { op: 'create' | 'add'; name: string; folders: string[] }
  | { op: 'rename'; name: string; next: string }
  | { op: 'remove'; name: string; folder: string; confirmed: boolean }
  | { op: 'delete'; name: string; confirmed: boolean };

export interface GraphLocation {
  repo: number;
  file: string;
  line: number;
  symbol?: string;
}

export interface WorkspaceRelation {
  kind: 'dependency' | 'import' | 'export' | 'call';
  from: GraphLocation;
  to: GraphLocation;
  specifier?: string;
}

export interface WorkspaceGraph {
  repositories: { root: string; name: string; files: number }[];
  files?: Pick<GraphLocation, 'repo' | 'file'>[];
  relations: WorkspaceRelation[];
  issues: string[];
  incomplete: boolean;
}
