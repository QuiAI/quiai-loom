import assert from 'node:assert/strict';
import test from 'node:test';
import type { LibraryLink, LibrarySource } from '@shadow/protocol';
import type { RegisteredWorkspace } from '../composables/useShadowBridge';
import { filterSourceRows, localSourceOwner, sourceBrowserData } from '../modules/source-browser';

function source(label: string, kind: LibraryLink['kind'] = 'api-doc'): LibraryLink {
  return {
    label, kind, alias: 'same-alias', pluginId: 'builtin-document', releaseVersion: 'v4',
    url: 'https://example.test/' + label, purpose: '退款流程',
  };
}

function library(id: string, overrides: Partial<LibrarySource> = {}): LibrarySource {
  return {
    id, revision: 1, source: source(id), global: false, projects: [], groups: [],
    agentGroups: [], agentProjects: [], ...overrides,
  };
}

function workspaces(): RegisteredWorkspace[] {
  return [
    { id: 'all', name: 'Apple', path: '/apple', folders: ['/apple', '/apple/ui'], sources: [source('A')] },
    { id: 'global', name: 'Pear', path: '/pear', sources: [source('B')] },
  ];
}

test('one browser lists every owner and filters by assigned scope independently from grants', () => {
  const { rows, options } = sourceBrowserData(workspaces(), [
    library('public', { global: true, agentProjects: ['/apple'], agentGroups: [{ id: 'global', projects: ['/pear'] }] }),
    library('shared', { groups: ['all', 'global'] }),
    library('child', { projects: ['/apple/ui'] }),
    library('unregistered', { projects: ['/apple/other'] }),
    library('detached', { groups: ['gone'] }),
  ]);
  const names = (scope: string) => filterSourceRows(rows, scope, '').map(row => row.source.label);
  assert.deepEqual(names('all'), ['A', 'B', 'public', 'shared', 'child', 'unregistered', 'detached']);
  assert.deepEqual(names('global'), ['public']);
  assert.deepEqual(names('workspace:all'), ['A', 'shared', 'child']);
  assert.deepEqual(names('workspace:global'), ['B', 'shared']);
  assert.deepEqual(names('project:/apple/ui'), ['child']);
  assert.deepEqual(names('project:/apple/other'), ['unregistered']);
  assert.deepEqual(names('workspace:gone'), ['detached']);
  assert.deepEqual(options.slice(0, 4).map(item => item.label), ['全部工作区', '全局', 'Apple', 'Pear']);
  assert.equal(new Set(rows.map(row => row.key)).size, rows.length);
});

test('category, workspace and case-insensitive keyword search compose without mutating the original list', () => {
  const original = workspaces();
  const { rows } = sourceBrowserData(original, [
    library('table', { source: source('表格', 'feishu-table'), groups: ['all'] }),
    library('design', { source: source('原型', 'lanhu'), global: true }),
  ]);
  assert.equal(filterSourceRows(rows, 'all', '退款流程').length, 4);
  assert.equal(filterSourceRows(rows, 'all', '  EXAMPLE.TEST/a  ')[0].source.label, 'A');
  assert.equal(filterSourceRows(rows, 'all', 'BLUE').length, 0);
  assert.equal(filterSourceRows(rows, 'workspace:all', '飞书', ['feishu-table']).length, 1);
  assert.equal(filterSourceRows(rows, 'workspace:global', '', ['feishu-table']).length, 0);
  assert.equal(filterSourceRows(rows, 'all', 'same-alias', ['lanhu'])[0].source.label, '原型');
  assert.deepEqual(original, workspaces());
});

test('identical labels and aliases keep their own workspace when editing and confirming removal', () => {
  const original = workspaces();
  original[1].name = 'Apple';
  original[1].sources = [source('A')];
  const { rows, options } = sourceBrowserData(original, [library('A', { global: true })]);
  assert.deepEqual(options.slice(2).map(item => item.label), ['Apple · /apple', 'Apple · /pear']);
  assert.notEqual(rows[0].key, rows[1].key);
  assert.equal(localSourceOwner(rows[0], [original[1], original[0]]).path, '/apple');
  assert.equal(localSourceOwner(rows[1], original).path, '/pear');
  assert.throws(() => localSourceOwner(rows[2], original), /资料库/);
  assert.throws(() => localSourceOwner(rows[0], original.slice(1)), /变更/);
  assert.throws(() => localSourceOwner(rows[1], workspaces()), /变更/);
});

test('directory ownership preserves exact POSIX names and normalizes only Windows separators and case', () => {
  const owners = workspaces();
  owners[0].folders = ['/apple/a\\b', '/apple/ui '];
  const data = sourceBrowserData(owners, [
    library('literal', { projects: ['/apple/a\\b'] }), library('nested', { projects: ['/apple/a/b'] }),
    library('space', { projects: ['/apple/ui '] }), library('normal', { projects: ['/apple/ui'] }),
  ]);
  assert.deepEqual(filterSourceRows(data.rows, 'workspace:all', '').map(row => row.source.label), ['A', 'literal', 'space']);
  owners[0].folders = ['C:\\Dev\\App'];
  const windows = sourceBrowserData(owners, [library('win', { projects: ['c:/dev/app'] })], true);
  assert.deepEqual(filterSourceRows(windows.rows, 'workspace:all', '').map(row => row.source.label), ['A', 'win']);
});
