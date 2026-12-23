const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/load.cjs');

test('graph updates keep the repository total, discard stale selections and expose conflict-only changes', async () => {
  const sent = [];
  const { createRepositoryGraph, useGraphStore, indexCommits } = await load({
    source: `
      export * from './src/engine/repository-graph';
      export * from './webview/src/store/graph.store';
      export * from './webview/src/store/commit-search';
    `,
  }, {}, {
    mocks: {
      bridge: { postMessage: message => sent.push(message) },
      layout: { computeLayoutAsync: async (nodes, edges) => ({ nodes, edges }) },
    },
    plugins: [{ name: 'graph-boundaries', setup(build) {
      build.onResolve({ filter: /^\.\.\/vscode$/ }, () => ({ path: 'bridge', external: true }));
      build.onResolve({ filter: /\/async-layout$/ }, () => ({ path: 'layout', external: true }));
    } }],
  });
  const { getState } = useGraphStore;
  function snapshot(ids) {
    const graph = createRepositoryGraph({
      commits: ids.map(hash => ({
        hash, shortHash: hash, message: 'subject ' + hash, timestamp: 10, parentHashes: [],
        isOrphaned: hash.startsWith('lost'),
      })),
      branches: ['feature/example', 'origin/feature/example'].map(name => ({
        name, tipHash: 'current', isRemote: name.startsWith('origin/'),
      })),
      tags: [{ name: 'v2', targetHash: 'current' }], stashes: [],
      status: { staged: [], modified: [], untracked: [], conflicted: [{ path: 'conflict.txt', status: 'conflicted' }] },
    }, {
      currentBranch: 'feature/example', headHash: 'current', state: 'merging', remotes: [],
      hasMore: true, totalCommitCount: 12000, showLostCommits: true,
      hasAgentSessions: true, showAgentSessions: ids.includes('session'),
    });
    return { ...graph, nodes: [...graph.nodes] };
  }

  await getState().setGraph(snapshot(['current', 'lost1', 'lost2', 'session']));
  const state = getState();
  assert.equal(state.commitCount, 12000);
  assert.equal(state.branchCount, 1);
  assert.ok(state.nodes.some(n => n.id === 'working-directory'));
  const search = indexCommits(state.nodes);
  assert.equal(search.head.hash, 'current');
  assert.equal(search.search('V2')[0].hash, 'current');
  assert.equal(search.search('feature/example')[0].hash, 'current');
  state.clickNode('current', true);
  state.clickNode('session', true);
  assert.deepEqual([...getState().rebaseSelection], ['current', 'session']);
  state.clickNode('session', true);
  assert.deepEqual([...getState().rebaseSelection], ['current']);
  state.clickNode('lost1', false);
  assert.equal(getState().rebaseSelection.size, 0);
  state.clickNode('lost2', true);
  assert.deepEqual([...getState().lostSelection], ['lost1', 'lost2']);
  state.setNodeDetails({ nodeId: 'lost1' });
  state.setValidActions('lost1', [{ kind: 'delete-commit' }]);
  assert.equal(getState().selectedNodeDetails, null);
  assert.deepEqual(getState().validActions, []);
  await state.setGraph(snapshot(['current', 'lost2']));
  assert.deepEqual([...getState().lostSelection], ['lost2']);
  getState().selectNode('session');
  assert.deepEqual(sent, [{ type: 'node-selected', nodeId: 'lost1' }]);
  getState().focusNode('current', false);
  assert.equal(getState().selectedNodeId, 'current');
  assert.equal(getState().isInspectorOpen, false);
  getState().clickNode('current', false);
  assert.equal(getState().isInspectorOpen, true);
  getState().focusNode('current', false);
  assert.equal(getState().isInspectorOpen, false);
  assert.equal(getState().selectedNodeDetails, null);
  assert.equal(getState().commitCount, 12000);
  assert.equal(getState().showAgentSessions, false);
});
