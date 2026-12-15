const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/load.cjs');

test('GitHub badges distinguish missing statuses from pending and completed checks', async t => {
  const { GithubService } = await load('src/services/github.service.ts', {
    authentication: { getSession: async () => ({ accessToken: 'test' }) },
  });
  const git = { getRemotes: async () => [{ fetchUrl: 'https://github.com/example/repo.git' }] };
  const service = new GithubService(git, { appendLine() {} });
  assert.equal(await service.initialize(), true);
  let response;
  t.mock.method(globalThis, 'fetch', async () => Response.json(response));

  response = { state: 'pending', total_count: 0, statuses: [] };
  assert.equal(await service.getCommitStatus('abc'), null);
  for (const state of ['pending', 'success', 'failure', 'error']) {
    response = { state, total_count: 1, statuses: [{ state }] };
    assert.equal((await service.getCommitStatus('abc')).state, state === 'error' ? 'failure' : state);
  }
  response = { state: 'pending', statuses: [{ state: 'pending' }] };
  assert.equal((await service.getCommitStatus('abc')).state, 'pending');
});
