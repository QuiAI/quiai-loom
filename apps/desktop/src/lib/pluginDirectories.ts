import { isGraphEngine } from './graphEngines';

export type PluginDirectories = Readonly<Record<string, string>>;
export const directoryPrefix = 'pluginDirectory.';

// The market presents the two mutually exclusive engines as one code graph tool.
export function directoryKey(id: string) {
  return isGraphEngine(id) ? 'codegraph' : id;
}

export function pluginDirectory(directories: PluginDirectories, id: string) {
  return directories[directoryKey(id)] || '';
}

export function configuredDirectories(settings: Record<string, string>): PluginDirectories {
  return Object.fromEntries(Object.entries(settings)
    .filter(([key, value]) => key.startsWith(directoryPrefix) && value)
    .map(([key, value]) => [key.slice(directoryPrefix.length), value]));
}
