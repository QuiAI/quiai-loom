import { isGraphEngine } from './graphEngines';

export type PluginDirectories = Readonly<Record<string, string>>;

// The market presents the two mutually exclusive engines as one code graph tool.
export function directoryKey(id: string) {
  return isGraphEngine(id) ? 'codegraph' : id;
}

export function pluginDirectory(directories: PluginDirectories, id: string) {
  return directories[directoryKey(id)] || '';
}
