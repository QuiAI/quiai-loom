import fs from 'node:fs';
import path from 'node:path';

function inside(root: string, file: string): boolean {
  const rel = path.relative(root, file);
  return rel === '' || (!path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep));
}
function canonical(file: string): string {
  if (fs.existsSync(file)) return fs.realpathSync(file);
  const parent = path.dirname(file);
  return parent === file ? file : path.join(canonical(parent), path.basename(file));
}
export function assertExternalConfig(project: string, file: string): void {
  const resolved = canonical(path.resolve(file));
  if (project && inside(project, resolved)) throw new Error('配置路径位于宿主项目内。');
  // A client profile may be redirected into an unrelated checkout, including via symlink.
  for (let dir = path.dirname(resolved); ; dir = path.dirname(dir)) {
    if (fs.existsSync(path.join(dir, '.git'))) throw new Error('配置路径位于 Git 仓库内。');
    if (dir === path.dirname(dir)) break;
  }
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error('符号链接配置已保留。');
}
