const test = require('node:test');
const { load } = require('./helpers/load.cjs');
const assert = require('node:assert/strict');

function progressHost() {
  const notifications = [];
  const vscode = {
    ProgressLocation: { Notification: 15 },
    window: {
      async withProgress(options, task) {
        const notification = { options, active: true, reports: [] };
        notifications.push(notification);
        try {
          return await task({ report: update => notification.reports.push(update) });
        } finally {
          notification.active = false;
        }
      },
      showInformationMessage() {},
      showErrorMessage() {},
    },
  };
  return { vscode, notifications };
}

test('progress remains active until operation settles and reports no fake percentage', async () => {
  const { vscode, notifications } = progressHost();
  const { withActionProgress } = await load('src/utils/action-progress.ts', vscode);
  let finish;
  const pending = new Promise(resolve => { finish = resolve; });
  const result = withActionProgress('Pushing…', async report => {
    await pending;
    report('Refreshing repository graph…');
    return 42;
  });
  assert.equal(notifications[0].active, true);
  assert.equal(notifications[0].options.location, vscode.ProgressLocation.Notification);
  assert.equal(notifications[0].options.cancellable, false);
  finish();
  assert.equal(await result, 42);
  assert.equal(notifications[0].active, false);
  assert.equal(notifications[0].reports.at(-1).message, 'Refreshing repository graph…');
  assert.ok(notifications[0].reports.every(update => !('increment' in update)));
});

test('failed actions close progress and propagate the original error', async () => {
  const { vscode, notifications } = progressHost();
  const { withActionProgress } = await load('src/utils/action-progress.ts', vscode);
  const failure = new Error('Push rejected');
  await assert.rejects(withActionProgress('Force-pushing…', async () => { throw failure; }), error => error === failure);
  assert.equal(notifications[0].active, false);
});

test('normal and force pushes keep progress active through Git and refresh only once', async () => {
  for (const pushMode of ['normal', 'force-with-lease', 'force']) {
    const { vscode, notifications } = progressHost();
    const { ActionExecutor } = await load('src/engine/action-executor.ts', vscode);
    const node = { id: 'main', kind: 'branch', label: 'main', data: { name: 'main' } };
    const graph = { nodes: new Map([['main', node]]), currentBranch: 'main' };
    let pushes = 0;
    let refreshes = 0;
    const git = { async push(branch, mode, _setUpstream, remote) {
      assert.equal(notifications[0].active, true);
      assert.equal(branch, 'main');
      assert.equal(mode, pushMode);
      assert.equal(remote, 'fork');
      pushes++;
    } };
    const state = { graph, async buildGraph() {
      assert.equal(notifications[0].active, true);
      assert.match(notifications[0].reports.at(-1).message, /Refreshing/);
      refreshes++;
    } };
    const executor = new ActionExecutor(git, state, { appendLine() {} });
    await executor.handleActionRequest('push', 'main', () => {}, { branch: 'main', pushMode, remote: 'fork' });
    assert.equal(pushes, 1);
    assert.equal(refreshes, 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].active, false);
    if (pushMode !== 'normal') assert.match(notifications[0].options.title, /Force-pushing/);
  }
});
test('branch deletion follows the selected label and rejects stale requests without mutating graph nodes', async () => {
  const { vscode } = progressHost();
  const prompts = [], deleted = [], errors = [];
  vscode.window.showWarningMessage = async (message, _options, confirm) => { prompts.push(message); return confirm; };
  vscode.window.showErrorMessage = message => errors.push(message);
  const { ActionExecutor, getValidActions, createRepositoryGraph, getGitCommands } = await load({ source: `
    export * from './src/engine/action-executor';
    export * from './src/engine/action-engine';
    export * from './src/engine/repository-graph';
    export * from './webview/src/components/action-preview';
  ` }, vscode);
  const names = ['main', 'other', 'feature/topic', 'origin/feature/topic'];
  const graph = createRepositoryGraph({
    commits: [{ hash: 'abcd', shortHash: 'abc', message: 'subject', parentHashes: [] }],
    branches: names.map(name => ({ name, tipHash: 'abcd', isRemote: name.startsWith('origin/') })),
    stashes: [], tags: [], status: { staged: [], modified: [], untracked: [], conflicted: [] },
  }, { currentBranch: 'main', headHash: 'abcd', state: 'clean' });
  const node = Object.freeze(graph.nodes.get('abcd'));
  const actions = getValidActions(node.id, graph).filter(action => action.kind === 'delete-branch');
  assert.deepEqual(actions.map(a => a.args.branchName), ['other', 'feature/topic']);
  const { kind, args } = actions[1];
  assert.deepEqual(getGitCommands(kind, node, 'main', 'abcd', args), ['git branch -D feature/topic']);
  const executor = new ActionExecutor({ deleteBranch: async name => deleted.push(name) }, { graph, buildGraph: async () => {} }, { appendLine() {} });
  await executor.handleActionRequest(kind, node.id, () => {}, args);
  await executor.handleActionRequest(kind, node.id, () => {}, { branchName: 'main' });
  assert.deepEqual(deleted, ['feature/topic']);
  assert.equal(prompts.length, 1);
  assert.match(prompts[0], /feature\/topic/);
  assert.equal(errors.length, 1);
});
