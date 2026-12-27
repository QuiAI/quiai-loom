// Read-only workspace analysis shared by both graph engines. Never load project code,
// compiler plugins, installed node_modules or files outside the selected source set.
import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import { parse } from '@vue/compiler-sfc';
import type { DirectoryWorkspace, GraphLocation, WorkspaceGraph, WorkspaceRelation } from '@quiai/loom-protocol';
import { listSourceFiles, isIgnoredSourceDir } from '../tools/source-files.js';

const extensions = ['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts', '.vue'];
const accepted = new Set([...extensions, '.json']);
type Source = { repo: number; file: string; text: string };
type Manifest = { name?: string; source?: string; module?: string; main?: string; exports?: unknown;
  dependencies?: unknown; peerDependencies?: unknown; devDependencies?: unknown; optionalDependencies?: unknown };
type Package = { dir: string; manifest: Manifest };
type Paths = { base: string; aliases: Record<string, string[]> };
const virtual = (file: string) => file.endsWith('.vue') ? file + '.tsx' : file;
const lineAt = (file: ts.SourceFile, node: ts.Node) => file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1;

function sourceText(file: string, text: string) {
  if (!file.endsWith('.vue')) return { text, kind: undefined };
  const { descriptor, errors } = parse(text, { filename: file, sourceMap: false });
  if (errors.length) throw new Error('Vue 组件解析失败：' + file);
  // Preserve source lines for both <script> and <script setup>.
  const blocks = [descriptor.script, descriptor.scriptSetup].filter(block => block != null)
    .sort((a, b) => a.loc.start.offset - b.loc.start.offset);
  let script = '';
  let last = 1;
  for (const block of blocks) {
    script += '\n'.repeat(block.loc.start.line - last);
    script += block.src ? 'import ' + JSON.stringify(block.src) : block.content;
    script += ';';
    last = block.loc.end.line;
  }
  return { text: script, kind: blocks.some(block => /^(jsx|tsx)$/.test(block.lang ?? '')) ? ts.ScriptKind.TSX : ts.ScriptKind.TS };
}

function entry(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (!value || typeof value !== 'object') return;
  const map = value as Record<string, unknown>;
  for (const key of ['.', 'source', 'import', 'default', 'require']) {
    if (Object.hasOwn(map, key)) {
      const selected = entry(map[key]);
      if (selected) return selected;
    }
  }
}

export function analyzeWorkspace(group: DirectoryWorkspace, search = '', overview = false): WorkspaceGraph {
  const roots = group.folders.map(dir => fs.realpathSync(dir));
  if (roots.length < (overview ? 1 : 2) || new Set(roots).size !== roots.length) throw new Error(overview ? '请选择包含有效目录的工作区。' : '跨仓分析至少需要两个不同的仓库目录。');
  const repositories = roots.map(root => ({ root, name: path.basename(root) || root, files: 0 }));
  const files = new Map<string, Source>();
  const packages = new Map<string, Package[]>();
  const manifests = new Map<string, Manifest>();
  const configs = new Map<string, Paths>();
  const issues = new Set<string>();
  let bytes = 0;
  for (const [repo, root] of roots.entries()) {
    if (!fs.statSync(root).isDirectory()) throw new Error('仓库目录不可用：' + root);
    for (const file of listSourceFiles(root, accepted)) {
      const relative = path.relative(root, file);
      if (relative.split(path.sep).slice(0, -1).some(isIgnoredSourceDir) || /\.d\.[cm]?ts$/i.test(file)) continue;
      if (file.endsWith('.json') && !/^(package|tsconfig|tsconfig\.app|jsconfig)\.json$/.test(path.basename(file))) continue;
      if (files.has(virtual(file))) throw new Error('仓库目录重叠或文件路径冲突：' + file);
      if (fs.realpathSync(file) !== file) throw new Error('文件路径通过符号链接离开了原目录：' + file);
      const size = fs.statSync(file).size;
      bytes += size;
      if (size > 4194304 || bytes > 96 * 1024 * 1024 || files.size >= 30000) {
        throw new Error('超出跨仓分析上限（单文件 4 MiB，合计 96 MiB，3 万个文件）。请缩小工作区。');
      }
      const text = fs.readFileSync(file, 'utf8');
      files.set(virtual(file), { repo, file: relative.split(path.sep).join('/'), text });
      if (!file.endsWith('.json')) { repositories[repo].files++; continue; }
      const dir = path.dirname(file);
      if (path.basename(file) === 'package.json') {
        const manifest: Manifest = JSON.parse(text);
        manifests.set(file, manifest);
        if (typeof manifest.name === 'string' && manifest.name) {
          const list = packages.get(manifest.name) ?? [];
          list.push({ dir, manifest });
          packages.set(manifest.name, list);
        }
      } else {
        const config = ts.parseConfigFileTextToJson(file, text);
        if (config.error) issues.add('无法解析路径配置：' + file);
        const options = config.config?.compilerOptions;
        if (options?.paths && typeof options.paths === 'object') {
          const base = path.resolve(dir, options.baseUrl ?? '.');
          const aliases = Object.fromEntries(Object.entries(options.paths).filter(([, paths]) =>
            Array.isArray(paths) && paths.every(item => typeof item === 'string'))) as Record<string, string[]>;
          if (!configs.has(dir) || file.endsWith('tsconfig.app.json')) configs.set(dir, { base, aliases });
        }
      }
    }
    if (!repositories[repo].files) issues.add('未发现可分析的 JS、TS 或 Vue 源码：' + root);
  }

  function lookup(base: string) {
    const stem = base.replace(/\.[cm]?jsx?$/, '');
    for (const file of [base, ...extensions.map(ext => stem + ext), ...extensions.map(ext => path.join(base, 'index' + ext))]) {
      if (files.has(virtual(file)) && !file.endsWith('.json')) return virtual(file);
    }
  }

  function packageFor(name: string) {
    const candidates = packages.get(name);
    if (!candidates) return;
    if (candidates.length === 1) return candidates[0];
    issues.add('多个目录声明了同一包名，未推断目标：' + name);
  }

  function resolve(file: string, spec: string): string | undefined {
    const source = files.get(file)!;
    const root = roots[source.repo];
    if (spec.startsWith('.') || path.isAbsolute(spec)) return lookup(path.resolve(path.dirname(file), spec));
    for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
      const config = configs.get(dir);
      if (config) {
        for (const [key, patterns] of Object.entries(config.aliases).sort(([a], [b]) => b.length - a.length)) {
          const [prefix, suffix] = key.split('*');
          if (suffix === undefined ? key !== spec : !spec.startsWith(prefix) || !spec.endsWith(suffix)) continue;
          const part = spec.slice(prefix.length, spec.length - (suffix?.length ?? 0));
          for (const pattern of patterns) {
            const match = lookup(path.resolve(config.base, pattern.replace('*', () => part)));
            if (match) return match;
          }
        }
        break;
      }
      if (dir === root || dir === path.dirname(dir)) break;
    }
    if (/^[@~]\//.test(spec)) return lookup(path.resolve(root, 'src', spec.slice(2)));
    const name = spec.split('/').slice(0, spec.startsWith('@') ? 2 : 1).join('/');
    const pkg = packageFor(name);
    if (!pkg) return;
    const sub = spec.slice(name.length + 1);
    const exp = pkg.manifest.exports;
    const targets = sub
      ? [entry(exp && typeof exp === 'object' ? (exp as Record<string, unknown>)['./' + sub] : null), sub, 'src/' + sub]
      : [pkg.manifest.source, entry(exp), pkg.manifest.module, pkg.manifest.main, 'src/index', 'index'];
    for (const target of targets) {
      if (typeof target !== 'string') continue;
      const match = lookup(path.resolve(pkg.dir, target)) ??
        lookup(path.resolve(pkg.dir, target.replace(/^(?:\.\/)?(?:dist|lib|build)\//, 'src/')));
      if (match) return match;
    }
    if (files.get(path.join(pkg.dir, 'package.json'))?.repo !== source.repo) {
      issues.add('找到工作区内的包，但无法定位源码入口：' + spec);
    }
  }

  const relations: WorkspaceRelation[] = [];
  const internal: WorkspaceRelation[] = [];
  function location(file: string, line: number, symbol?: string): GraphLocation {
    const source = files.get(file)!;
    return { repo: source.repo, file: source.file, line, symbol };
  }
  function add(kind: WorkspaceRelation['kind'], from: GraphLocation, to: GraphLocation, specifier?: string) {
    if (from.repo === to.repo) {
      if (!overview || (from.file === to.file && kind !== 'call')) return;
      if (internal.length < 15000) internal.push({ kind, from, to, specifier });
      else issues.add('内部关系超过 15000 条，已保留前 15000 条及全部跨仓关系。');
      return;
    }
    if (relations.length >= 50000) throw new Error('跨仓关系超过 5 万条，请缩小分析范围。');
    relations.push({ kind, from, to, specifier });
  }
  for (const [file, manifest] of manifests) {
    const deps = new Set([manifest.dependencies, manifest.devDependencies, manifest.peerDependencies, manifest.optionalDependencies]
      .flatMap(value => value && typeof value === 'object' ? Object.keys(value) : []));
    for (const name of [...deps].sort()) {
      const pkg = packageFor(name);
      if (pkg) add('dependency', location(file, 1, manifest.name), location(path.join(pkg.dir, 'package.json'), 1, name), name);
    }
  }

  // Only check calls from files that transitively import another repository.
  const importers = new Map<string, Set<string>>();
  const crossImports = new Set<string>();
  const options: ts.CompilerOptions = { moduleDetection: ts.ModuleDetectionKind.Force, allowJs: true, noLib: true, noEmit: true, types: [], skipLibCheck: true,
    target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.Preserve };
  const host: ts.CompilerHost = {
    getSourceFile(file, language) {
      const source = files.get(path.normalize(file));
      if (!source) return;
      const { text, kind } = sourceText(source.file, source.text);
      return ts.createSourceFile(file, text, language, true, kind);
    },
    resolveModuleNames(names, importer) {
      const key = path.normalize(importer);
      return names.map(spec => {
        const file = resolve(key, spec);
        if (file) {
          const parents = importers.get(file) ?? new Set<string>();
          parents.add(key);
          importers.set(file, parents);
          if (files.get(key)!.repo !== files.get(file)!.repo) crossImports.add(key);
        }
        return file ? { resolvedFileName: file, isExternalLibraryImport: false } : undefined;
      });
    },
    getDefaultLibFileName: () => '', writeFile() {}, getCurrentDirectory: () => roots[0],
    getCanonicalFileName: name => name, useCaseSensitiveFileNames: () => true, getNewLine: () => '\n',
    fileExists: file => files.has(path.normalize(file)), readFile: file => files.get(path.normalize(file))?.text,
  };
  const program = ts.createProgram([...files.keys()].filter(file => !file.endsWith('.json')), options, host);
  for (const diagnostic of program.getSyntacticDiagnostics()) {
    if (diagnostic.file) issues.add('语法错误：' + diagnostic.file.fileName.replace(/\.vue\.tsx$/, '.vue') + ':' +
      (diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1));
  }
  for (const file of crossImports) {
    for (const parent of importers.get(file) ?? []) crossImports.add(parent);
  }
  const checker = program.getTypeChecker();
  for (const file of program.getSourceFiles()) {
    const key = path.normalize(file.fileName);
    if (!files.has(key)) continue;
    function visit(node: ts.Node, caller?: string) {
      if (ts.isFunctionLike(node)) {
        caller = node.name?.getText(file) ?? (ts.isVariableDeclaration(node.parent) ? node.parent.name.getText(file) : caller);
      }
      const spec = ts.isImportDeclaration(node) || ts.isExportDeclaration(node) ? node.moduleSpecifier
        : ts.isCallExpression(node) && (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require')) ? node.arguments[0] : undefined;
      if (spec && ts.isStringLiteralLike(spec)) {
        const target = resolve(key, spec.text);
        if (target) add(ts.isExportDeclaration(node) ? 'export' : 'import', location(key, lineAt(file, node), caller),
          location(target, 1), spec.text);
      } else if ((overview || crossImports.has(key)) && (ts.isCallExpression(node) || ts.isNewExpression(node))) {
        const expr = node.expression;
        let symbol = checker.getSymbolAtLocation(ts.isPropertyAccessExpression(expr) ? expr.name : expr);
        if (symbol && symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
        const declaration = symbol?.valueDeclaration;
        if (declaration && symbol) {
          const target = declaration.getSourceFile();
          const targetKey = path.normalize(target.fileName);
          if (files.has(targetKey) && (overview || files.get(targetKey)!.repo !== files.get(key)!.repo)) {
            const name = symbol.name === 'default' ? expr.getText(file) : symbol.name;
            add('call', location(key, lineAt(file, node), caller), location(targetKey, lineAt(target, declaration), name), expr.getText(file));
          }
        }
      }
      ts.forEachChild(node, child => visit(child, caller));
    }
    visit(file);
  }
  const inventory = overview ? [...files.values()].filter(source => !source.file.endsWith('.json'))
    .map(({ repo, file }) => ({ repo, file })) : undefined;
  if (overview) relations.push(...internal);
  const needle = search.trim().toLowerCase();
  const filtered = !needle ? relations : relations.filter(({ from, to, specifier }) =>
    [from.symbol, to.symbol, from.file, to.file, specifier, repositories[from.repo].name, repositories[to.repo].name]
      .some(value => value?.toLowerCase().includes(needle)));
  return { repositories, ...(overview && { files: inventory }), relations: filtered, issues: [...issues].sort(), incomplete: !!issues.size };
}
