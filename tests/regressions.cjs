const test = require('node:test');
const { load } = require('./helpers/load.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

test('saved commit identity overrides author and committer without modifying config and preserves backdating', async () => {
  const { GitService } = await load('src/services/git.service.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-atlas-identity-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
  try {
    git('init');
    git('config', 'user.name', 'Configured User');
    git('config', 'user.email', 'configured@example.com');
    fs.writeFileSync(path.join(root, 'file.txt'), 'first');
    git('add', '.');
    const service = new GitService(root, { appendLine() {} });
    const identity = { name: 'Renée Work', email: 'work@example.com' };
    await service.createCommit('profile commit', '2024-01-02T03:04:05+00:00', identity);
    assert.equal(git('log', '-1', '--format=%an|%ae|%cn|%ce').trim(),
      'Renée Work|work@example.com|Renée Work|work@example.com');
    const timestamp = Date.parse('2024-01-02T03:04:05+00:00') / 1000;
    assert.equal(git('log', '-1', '--format=%at|%ct').trim(), `${timestamp}|${timestamp}`);
    assert.deepEqual(await service.getGitIdentity(), { name: 'Configured User', email: 'configured@example.com' });
    fs.writeFileSync(path.join(root, 'file.txt'), 'second');
    git('add', '.');
    await service.createCommit('default commit');
    assert.equal(git('log', '-1', '--format=%an|%ae|%cn|%ce').trim(),
      'Configured User|configured@example.com|Configured User|configured@example.com');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Git config identity supports local/global scopes, missing config and profile-only commits', async () => {
  const { GitService } = await load('src/services/git.service.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-atlas-config-'));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: path.join(root, 'global-config'), GIT_CONFIG_NOSYSTEM: '1' };
  const git = (...args) => execFileSync('git', args, { cwd: root, env, windowsHide: true, encoding: 'utf8' });
  try {
    git('init');
    const service = new GitService(root, { appendLine() {} });
    const exec = service.exec.bind(service);
    service.exec = (args, cwd, extraEnv, timeout) => exec(args, cwd, {
      GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: '1', ...extraEnv,
    }, timeout);
    assert.deepEqual(await service.getGitIdentity(), { name: '', email: '' });
    fs.writeFileSync(path.join(root, 'file.txt'), 'profile only');
    git('add', '.');
    await service.createCommit('no configured identity', undefined, { name: 'Profile Only', email: 'only@example.com' });
    assert.equal(git('log', '-1', '--format=%an|%ae|%cn|%ce').trim(), 'Profile Only|only@example.com|Profile Only|only@example.com');
    assert.deepEqual(await service.getGitIdentity(), { name: '', email: '' });
    await service.setGitIdentity({ name: 'Global User', email: 'global@example.com' }, 'global');
    assert.deepEqual(await service.getGitIdentity(), { name: 'Global User', email: 'global@example.com' });
    await service.setGitIdentity({ name: 'Local User', email: 'local@example.com' }, 'local');
    assert.deepEqual(await service.getGitIdentity(), { name: 'Local User', email: 'local@example.com' });
    assert.equal(git('config', '--global', '--get', 'user.email').trim(), 'global@example.com');
    await assert.rejects(service.setGitIdentity({ name: 'Bad\nName', email: 'bad@example.com' }, 'local'));
    await assert.rejects(service.setGitIdentity({ name: 'User', email: 'bad@example.com' }, 'invalid'));
    assert.deepEqual(await service.getGitIdentity(), { name: 'Local User', email: 'local@example.com' });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('identity profiles validate runtime messages and preserve Unicode', async () => {
  const { validateGitIdentity, validateIdentityProfile } = await load('src/utils/git-identity.ts');
  assert.deepEqual(validateIdentityProfile({ id: 'work-1', label: ' Work ', name: ' Renée ', email: ' work@example.com ' }),
    { id: 'work-1', label: 'Work', name: 'Renée', email: 'work@example.com' });
  for (const identity of [null, {}, { name: '', email: 'a@b' }, { name: 'Bad\nName', email: 'a@b' },
    { name: 'User', email: 'bad email' }, { name: 'User <other>', email: 'a@b' }, { name: 'User', email: 'a\0@b' }]) {
    assert.throws(() => validateGitIdentity(identity));
  }
  assert.throws(() => validateIdentityProfile({ id: '../bad', label: 'Work', name: 'User', email: 'a@b' }));
  assert.throws(() => validateIdentityProfile({ id: 'work', label: '', name: 'User', email: 'a@b' }));
});

test('real Git status preserves spaces, Unicode, rename destinations and untracked files', async () => {
  const { GitService } = await load('src/services/git.service.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-atlas-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' });
  try {
    git('init');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.com');
    fs.writeFileSync(path.join(root, 'old name.txt'), 'original');
    fs.writeFileSync(path.join(root, 'café file.txt'), 'before');
    git('add', '.');
    git('commit', '-m', 'initial');
    git('mv', 'old name.txt', 'new name.txt');
    fs.writeFileSync(path.join(root, 'café file.txt'), 'after');
    fs.writeFileSync(path.join(root, 'untracked file.txt'), 'new');
    const service = new GitService(root, { appendLine() {} });
    const status = await service.getStatus();
    assert.deepEqual(status.staged, [{ path: 'new name.txt', status: 'renamed' }]);
    assert.deepEqual(status.modified, [{ path: 'café file.txt', status: 'modified' }]);
    assert.deepEqual(status.untracked, ['untracked file.txt']);
    git('tag', 'light');
    git('tag', '-a', 'annotated', '-m', 'release');
    const head = git('rev-parse', 'HEAD').trim();
    const tags = await service.getTags();
    assert.equal(tags.length, 2);
    assert.ok(tags.every(tag => tag.targetHash === head));
    assert.equal(tags.find(tag => tag.name === 'annotated').message, 'release');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('status parser preserves control characters, whitespace and conflict paths', async () => {
  const { parseGitStatus } = await load('src/utils/git-status.ts');
  const file = ' leading\tquoted"\nname ';
  const status = parseGitStatus(`1 MM N... 100644 100644 100644 abc def ${file}\0u UU N... 100644 100644 100644 100644 abc def ghi conflict file\0? ${file}\0`);
  assert.equal(status.modified[0].path, file);
  assert.equal(status.staged[0].path, file);
  assert.equal(status.untracked[0], file);
  assert.equal(status.conflicted[0].path, 'conflict file');
});

test('SSE decoder preserves text and tool arguments across every byte boundary', async () => {
  const { readSseData } = await load('src/utils/sse.ts');
  const events = [JSON.stringify({ choices: [{ delta: { content: 'café 🌍' } }] }), JSON.stringify({ choices: [{ delta: { tool_calls: [{ function: { arguments: '{"name":"feature branch"}' } }] } }] }), '[DONE]'];
  const bytes = new TextEncoder().encode(events.map(data => `data: ${data}\r\n\r\n`).join(''));
  for (let split = 1; split < bytes.length; split++) {
    const stream = new ReadableStream({ start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    } });
    const received = [];
    for await (const data of readSseData(stream.getReader())) received.push(data);
    assert.deepEqual(received, events, `split at byte ${split}`);
  }
});

async function withGitRepo(run) {
  const { GitService } = await load('src/services/git.service.ts');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'git-atlas-graph-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, windowsHide: true, encoding: 'utf8' }).trim();
  try {
    git('init', '-b', 'main');
    git('config', 'user.name', 'Graph Test');
    git('config', 'user.email', 'test@example.com');
    git('commit', '--allow-empty', '-m', 'base');
    await run(new GitService(root, { appendLine() {} }), git, root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test('agent history is separate from paged commits, including shared ancestors and unreferenced turns', () =>
  withGitRepo(async (service, git) => {
    assert.deepEqual(await service.getAgentSessions(1), []);
    const base = git('rev-parse', 'HEAD');
    const tree = git('rev-parse', 'HEAD^{tree}');
    const start = git('commit-tree', tree, '-p', base, '-m', 'checkpoint start');
    const end = git('commit-tree', tree, '-p', start, '-m', 'checkpoint end');
    const ref = 'refs/agents/example/checkpoints/turn/1';
    git('update-ref', ref, end);
    git('commit', '--allow-empty', '-m', 'Agent host session in a regular commit');
    assert.equal(await service.getTotalCommitCount(), 2);
    assert.deepEqual((await service.getLog(1, true)).map(c => c.hash), [git('rev-parse', 'HEAD')]);
    assert.deepEqual((await service.getAgentSessions(10)).map(c => c.hash), [end, start]);
    git('update-ref', '-d', ref);
    assert.deepEqual(await service.getAgentSessions(1), []);
    assert.equal(await service.getTotalCommitCount(), 2);
  }));

test('squash combines changes into one single-parent commit and protects staged work', () =>
  withGitRepo(async (service, git, root) => {
    const base = git('rev-parse', 'HEAD');
    git('switch', '-qc', 'topic');
    for (const name of ['one', 'two']) {
      fs.writeFileSync(path.join(root, name), name);
      git('add', name);
      git('commit', '-m', name);
    }
    git('switch', '-q', 'main');
    fs.writeFileSync(path.join(root, 'other'), 'other');
    git('add', 'other');
    await assert.rejects(service.merge('topic', 'squash'), /stash/);
    git('restore', '--staged', 'other');
    await service.merge('topic', 'squash', 'Combined');
    assert.equal(git('log', '-1', '--format=%P %s'), base + ' Combined');
    assert.equal(git('diff', 'topic', 'HEAD'), '');
    await assert.rejects(service.merge('topic', 'squash'), /No changes/);
  }));

test('lost commit cleanup uses Git selectors when reflog show skips a record', () =>
  withGitRepo(async (service, git) => {
    const base = git('rev-parse', 'HEAD');
    git('commit', '--allow-empty', '-m', 'lost');
    const lost = git('rev-parse', 'HEAD');
    git('reset', '--keep', base);
    git('commit', '--allow-empty', '-m', 'current');
    const current = git('rev-parse', 'HEAD');
    const exec = service.exec.bind(service);
    service.exec = async (args, ...rest) => {
      const result = await exec(args, ...rest);
      if (args[0] !== 'reflog' || args[1] !== 'show') return result;
      return result.split('\n').filter((_, index) => index !== 1).join('\n');
    };
    await service.deleteLostCommits([lost]);
    assert.equal(git('reflog', '--format=%H'), [current, base, base].join('\n'));
  }));

test('lost commit cleanup deletes only requested HEAD entries and checks recovery before deletion', () =>
  withGitRepo(async (service, git) => {
    const base = git('rev-parse', 'HEAD');
    const ids = ['one', 'two', 'three', 'four'].map(name => {
      git('commit', '--allow-empty', '-m', name);
      return git('rev-parse', 'HEAD');
    });
    git('switch', '-q', '--detach', 'HEAD');
    git('switch', '-q', 'main');
    git('reset', '--keep', base);
    const branchLog = git('reflog', 'show', '--format=%H', 'main');
    assert.equal((await service.getLog(1, true)).filter(c => c.isOrphaned).length, 1);
    await service.deleteLostCommits([ids[3]]);
    assert.deepEqual([...(await service.getLostCommits()).keys()], ids.slice(0, 3).reverse());
    git('tag', 'recovered', ids[0]);
    await assert.rejects(service.deleteLostCommits([ids[1], ids[0]]), /changed/);
    assert.equal((await service.getLostCommits()).size, 2);
    await service.deleteLostCommits([ids[1], ids[2]]);
    assert.equal((await service.getLostCommits()).size, 0);
    assert.equal(git('reflog', 'show', '--format=%H', 'main'), branchLog);
    assert.equal(git('reflog', '--format=%H'), [base, ids[0], base].join('\n'));
    assert.equal(git('rev-parse', 'HEAD'), base);
  }));

test('undo and redo preserve partial staging and reject later edits or changed refs', () =>
  withGitRepo(async (service, git, root) => {
    const { ActionHistory } = await load('src/engine/action-history.ts');
    const history = new ActionHistory(service);
    const file = path.join(root, 'file');
    fs.writeFileSync(file, 'first');
    await history.run('stage-file', () => service.stageFile('file'));
    await history.restore('undo');
    assert.equal(git('ls-files'), '');
    await history.restore('redo');
    fs.writeFileSync(file, 'second');
    await history.run('commit', () => git('commit', '-m', 'first'));
    const tip = git('rev-parse', 'HEAD');
    await history.restore('undo');
    assert.equal(git('show', ':file'), 'first');
    assert.equal(fs.readFileSync(file, 'utf8'), 'second');
    await history.restore('redo');
    assert.equal(git('rev-parse', 'HEAD'), tip);
    fs.writeFileSync(file, 'third');
    await assert.rejects(history.restore('undo'), /changed/);
    assert.equal(git('rev-parse', 'HEAD'), tip);
    await history.run('stage-all', () => service.stageAll());
    git('branch', 'external');
    await assert.rejects(history.restore('undo'), /changed/);
    assert.equal(git('show', ':file'), 'third');
  }));

test('restore rejects stale clicks and in-progress operations before moving HEAD', () =>
  withGitRepo(async (service, git, root) => {
    const { ActionHistory } = await load('src/engine/action-history.ts');
    const history = new ActionHistory(service);
    await history.run('commit', () => git('commit', '--allow-empty', '-m', 'one'));
    const stale = history.available.revision;
    await history.run('commit', () => git('commit', '--allow-empty', '-m', 'two'));
    await assert.rejects(history.restore('undo', stale), /no longer available/);
    const head = git('rev-parse', 'HEAD');
    fs.writeFileSync(path.join(root, '.git', 'MERGE_HEAD'), head + '\n');
    await assert.rejects(history.restore('undo'), /current Git operation/);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(history.available, undefined);
  }));

test('branch, switch and squash merge round trip without replaying commands', () =>
  withGitRepo(async (service, git, root) => {
    const { ActionHistory } = await load('src/engine/action-history.ts');
    const history = new ActionHistory(service);
    await history.run('branch', () => service.createBranch('topic'));
    await history.restore('undo');
    assert.equal(git('branch', '--list', 'topic'), '');
    await history.restore('redo');
    await history.run('switch', () => service.switchRef('topic'));
    await history.restore('undo');
    assert.equal(git('branch', '--show-current'), 'main');
    await history.restore('redo');
    const file = path.join(root, 'feature');
    fs.writeFileSync(file, 'topic');
    git('add', '.');
    git('commit', '-m', 'feature');
    git('switch', 'main');
    await history.run('squash merge', () => service.merge('topic', 'squash', 'combined'));
    const tip = git('rev-parse', 'HEAD');
    await history.restore('undo');
    assert.equal(fs.existsSync(file), false);
    await history.restore('redo');
    assert.equal(git('rev-parse', 'HEAD'), tip);
    assert.equal(fs.readFileSync(file, 'utf8'), 'topic');
    await history.restore('undo');
    await history.run('delete-branch', () => service.deleteBranch('topic', true));
    assert.equal(history.available.direction, 'undo');
    await history.restore('undo');
    assert.equal(git('show', 'topic:feature'), 'topic');
  }));

test('conflict inspection shows both changes and base without touching repository state', () =>
  withGitRepo(async (service, git, root) => {
    const file = 'conflict file.txt';
    const write = text => fs.writeFileSync(path.join(root, file), text + '\n');
    write('original');
    git('add', '.');
    git('commit', '-m', 'base file');
    git('switch', '-c', 'topic');
    write('incoming change');
    git('commit', '-am', 'incoming');
    git('switch', 'main');
    write('current change');
    git('commit', '-am', 'current');
    const head = git('rev-parse', 'HEAD');
    write('uncommitted work');
    git('add', '.');
    const before = [git('status', '--porcelain'), git('write-tree'), fs.readFileSync(path.join(root, file), 'utf8')];
    const result = await service.inspectConflict('topic', file, head);
    const preview = git('cat-file', 'blob', result.preview);
    assert.match(preview, /<<<<<<< /);
    for (const text of ['original', 'current change', 'incoming change']) assert.ok(preview.includes(text));
    assert.equal(git('cat-file', 'blob', result.ours), 'current change');
    assert.deepEqual([git('status', '--porcelain'), git('write-tree'), fs.readFileSync(path.join(root, file), 'utf8')], before);
    assert.equal(git('rev-parse', 'HEAD'), head);
    assert.equal(fs.existsSync(path.join(root, '.git', 'MERGE_HEAD')), false);
    await assert.rejects(service.inspectConflict('topic', file, '0'.repeat(40)), /HEAD changed/);
    await assert.rejects(service.inspectConflict('topic', '../outside', head), /Invalid/);
    await assert.rejects(service.inspectConflict('main', file, head), /no longer/);
  }));

test('blame maps disjoint lines, working edits and historical revisions for literal file names', () =>
  withGitRepo(async (service, git, root) => {
    const name = '-[notes] café %.txt';
    const write = middle => fs.writeFileSync(path.join(root, name), 'first\n' + middle + '\nlast\n');
    write('original');
    git('add', '.');
    git('commit', '-m', 'initial text');
    const original = git('rev-parse', 'HEAD');
    assert.equal((await service.getDiffStats(original))[0].path, name);
    write('changed');
    git('commit', '-am', 'edit middle');
    const lines = await service.blame(root, name);
    assert.deepEqual(lines.map(line => line.hash), [original, git('rev-parse', 'HEAD'), original]);
    assert.equal(lines[2].author, 'Graph Test');
    assert.equal(lines[1].summary, 'edit middle');
    write('pending');
    assert.match((await service.blame(root, name))[1].hash, /^0+$/);
    assert.equal((await service.blame(root, name, original))[1].summary, 'initial text');
    await assert.rejects(service.blame(root, '../outside'), /repository/);
    await assert.rejects(service.blame(root, name, '--help'), /revision/);
  }));

test('stage and discard affect only the literal file even for option and glob names', () =>
  withGitRepo(async (service, git, root) => {
    const files = ['--all', '[a].txt', 'a.txt'];
    for (const file of files) fs.writeFileSync(path.join(root, file), 'original');
    git('add', '.');
    git('commit', '-m', 'files');
    for (const file of files) fs.writeFileSync(path.join(root, file), 'changed');
    await service.stageFile('--all');
    assert.equal(git('diff', '--cached', '--name-only'), '--all');
    await service.discardFile('[a].txt');
    assert.equal(fs.readFileSync(path.join(root, '[a].txt'), 'utf8'), 'original');
    assert.equal(fs.readFileSync(path.join(root, 'a.txt'), 'utf8'), 'changed');
  }));

test('interactive rebase preserves later reword messages through an edit pause', () =>
  withGitRepo(async (service, git, root) => {
    const base = git('rev-parse', 'HEAD');
    for (const name of ['first', 'second']) {
      fs.writeFileSync(path.join(root, name), name);
      git('add', name);
      git('commit', '-m', name);
    }
    const items = await service.getRebaseCommits(base);
    assert.deepEqual(items.map(item => item.subject), ['base', 'first', 'second']);
    items[1].action = 'edit';
    items[2].action = 'reword';
    items[2].newMessage = 'Changed subject\n\nMore detail';
    const invalid = await service.executeInteractiveRebase('missing-revision', items);
    assert.equal(invalid.success, false);
    const result = await service.executeInteractiveRebase(base, items);
    assert.equal(result.paused, true, result.error);
    await assert.rejects(service.deleteCommit(base));
    await service.rebaseContinue();
    assert.equal(git('log', '-1', '--format=%B'), items[2].newMessage);
    git('config', 'core.abbrev', '5');
    git('config', 'rebase.abbreviateCommands', 'true');
    await service.rewordCommitMessage(git('rev-parse', 'HEAD^'), 'Renamed', false);
    assert.equal(git('log', '-3', '--format=%s'), 'Changed subject\nRenamed\nbase');
  }));

for (const action of ['squash', 'fixup', 'drop']) {
  test('graph rebase ' + action + ' respects selection order, gaps and stale history', () =>
    withGitRepo(async (service, git, root) => {
      const { applyRebaseAction } = await load('src/shared/rebase.ts');
      for (const name of ['one', 'gap', 'three']) {
        fs.writeFileSync(path.join(root, name), name);
        git('add', name);
        git('commit', '-m', name);
      }
      const base = git('rev-parse', 'HEAD~2');
      const items = await service.getRebaseCommits(base, true);
      const plan = applyRebaseAction(items, new Set([items[2].hash, base]), action);
      const result = await service.executeInteractiveRebase(base, plan, { includeBase: true });
      assert.equal(result.success, true, result.error);
      assert.equal(git('log', '--format=%s'), action === 'drop' ? 'gap\nbase' : 'gap\none\nbase');
      assert.equal(git('log', '--format=%B').includes('three'), action === 'squash');
      const head = git('rev-parse', 'HEAD');
      assert.equal((await service.executeInteractiveRebase(base, plan, { includeBase: true })).success, false);
      assert.equal(git('rev-parse', 'HEAD'), head);
    }));
}
