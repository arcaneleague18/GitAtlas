const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');

async function load(entry, vscode) {
  const result = await esbuild.build({
    entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'],
  });
  const mod = new Module(path.resolve(entry));
  mod.paths = module.paths;
  const originalRequire = mod.require.bind(mod);
  mod.require = id => id === 'vscode' ? vscode : originalRequire(id);
  mod._compile(result.outputFiles[0].text, path.resolve(entry));
  return mod.exports;
}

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
    const git = { async push(branch, mode) {
      assert.equal(notifications[0].active, true);
      assert.equal(branch, 'main');
      assert.equal(mode, pushMode);
      pushes++;
    } };
    const state = { graph, async buildGraph() {
      assert.equal(notifications[0].active, true);
      assert.match(notifications[0].reports.at(-1).message, /Refreshing/);
      refreshes++;
    } };
    const executor = new ActionExecutor(git, state, { appendLine() {} });
    await executor.handleActionRequest('push', 'main', () => {}, { branch: 'main', pushMode });
    assert.equal(pushes, 1);
    assert.equal(refreshes, 1);
    assert.equal(notifications.length, 1);
    assert.equal(notifications[0].active, false);
    if (pushMode !== 'normal') assert.match(notifications[0].options.title, /Force-pushing/);
  }
});