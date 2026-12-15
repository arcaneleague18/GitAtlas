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
