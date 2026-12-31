import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { listSourceFiles } from './source-files.js';

interface Impact {
  exports: string[];
  importers: string[];
  warnings: string[];
}

// Resolve a system interpreter explicitly. Never run an executable from the
// project, import project modules, load site customizations or create bytecode.
function interpreter(root: string): string | undefined {
  const names = process.platform === 'win32' ? ['python.exe', 'python3.exe'] : ['python3', 'python'];
  for (const name of names) {
    for (const dir of (process.env.PATH ?? '').split(path.delimiter)) {
      if (!path.isAbsolute(dir)) continue;
      try {
        const file = fs.realpathSync(path.join(dir, name));
        const relative = path.relative(root, file);
        if (!relative.startsWith('..' + path.sep) && !path.isAbsolute(relative)) continue;
        fs.accessSync(file, fs.constants.X_OK);
        if (fs.statSync(file).isFile()) return file;
      } catch { /* continue searching PATH */ }
    }
  }
}

const analyze = String.raw`
import ast, json, sys
from pathlib import Path

target, files = json.load(sys.stdin.buffer)
root = Path.cwd().resolve()
result = dict(exports=[], importers=[], warnings=[])
names = set()
module = target[:-3].split('/')
if module[-1] == '__init__':
    module.pop()
absolute = {tuple(module)}
if module[:1] == ['src']:
    absolute.add(tuple(module[1:]))

def matches(node, package):
    if isinstance(node, ast.Import):
        return any(tuple(item.name.split('.')) in absolute for item in node.names)
    if not isinstance(node, ast.ImportFrom):
        return False
    prefix = node.module.split('.') if node.module else []
    if node.level:
        if node.level > len(package):
            return False
        prefix = package[:len(package) + 1 - node.level] + prefix
        targets = {tuple(module)}
    else:
        targets = absolute
    return tuple(prefix) in targets or any(tuple(prefix + [item.name]) in targets for item in node.names)

for rel in files:
    try:
        file = root / rel
        if file.resolve() != file or not file.is_file() or file.stat().st_size > 4194304:
            raise ValueError()
        tree = ast.parse(file.read_bytes(), filename=rel)
    except (SyntaxError, OSError, ValueError, RecursionError):
        result['warnings'].append(rel)
        continue
    if rel == target:
        for stmt in tree.body:
            if isinstance(stmt, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                names.add(stmt.name)
            elif isinstance(stmt, (ast.Assign, ast.AnnAssign)):
                for var in stmt.targets if isinstance(stmt, ast.Assign) else [stmt.target]:
                    if isinstance(var, ast.Name):
                        names.add(var.id)
    elif any(matches(node, rel.split('/')[:-1]) for node in ast.walk(tree)):
        result['importers'].append(rel)
result['exports'] = sorted(name for name in names if not name.startswith('_'))
print(json.dumps(result))
`;

export function pythonImpact(root: string, target: string): Impact {
  const incomplete = (message: string): Impact => ({ exports: [], importers: [], warnings: [message] });
  const files = listSourceFiles(root, new Set(['.py']))
    .map(file => path.relative(root, file).split(path.sep).join('/'))
    .filter(file => !file.split('/').some(part => part === 'venv' || part === '__pycache__'));
  if (!files.includes(target)) return incomplete('Python target missing or excluded');
  const python = interpreter(fs.realpathSync(root));
  if (!python) return incomplete('Python 3 unavailable');
  const child = spawnSync(python, ['-I', '-B', '-S', '-c', analyze], {
    cwd: root, windowsHide: true, encoding: 'utf8', input: JSON.stringify([target, files]),
    timeout: 8000, maxBuffer: 4 * 1024 * 1024,
  });
  if (child.status === 0) {
    try {
      const data = JSON.parse(child.stdout);
      if (['exports', 'importers', 'warnings'].every(key =>
        Array.isArray(data?.[key]) && data[key].every((item: unknown) => typeof item === 'string'))) return data;
    } catch { /* do not expose source fragments from parser diagnostics */ }
  }
  return incomplete('Python AST scan failed');
}
