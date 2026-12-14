const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');

async function setup({ unavailableGit = false, writeError = false } = {}) {
  let profiles = [];
  const state = new Map();
  const messages = [];
  const disposable = { dispose() {} };
  const config = {
    get(key, fallback) { return key === 'identityProfiles' ? profiles : fallback; },
    async update(key, value, target) {
      assert.equal(key, 'identityProfiles');
      assert.equal(target, 1);
      if (writeError) throw new Error('Settings file is read-only.');
      profiles = structuredClone(value);
    },
  };
  const vscode = {
    ConfigurationTarget: { Global: 1 },
    workspace: {
      getConfiguration() { return config; },
      onDidChangeConfiguration() { return disposable; },
      workspaceFolders: [{ uri: { toString() { return 'file:///test'; } } }],
    },
    window: { onDidChangeActiveColorTheme() { return disposable; } },
  };
  const result = await esbuild.build({ entryPoints: ['src/providers/graph-panel.provider.ts'],
    bundle: true, write: false, platform: 'node', format: 'cjs', external: ['vscode'] });
  const mod = new Module(path.resolve('src/providers/graph-panel.provider.ts'));
  mod.paths = module.paths;
  const originalRequire = mod.require.bind(mod);
  mod.require = id => id === 'vscode' ? vscode : originalRequire(id);
  mod._compile(result.outputFiles[0].text, mod.filename || path.resolve('src/providers/graph-panel.provider.ts'));
  const git = {
    async getRepositoryRoot() { if (unavailableGit) throw new Error('No repository'); return '/test'; },
    async getGitIdentity() { if (unavailableGit) throw new Error('Git config failed'); return { name: '', email: '' }; },
  };
  const memento = { get(key, fallback) { return state.get(key) ?? fallback; }, async update(key, value) { state.set(key, value); } };
  const createProvider = () => {
    const provider = new mod.exports.GraphPanelProvider({}, { onDidChangeGraph() { return disposable; } }, git, {}, memento);
    provider.postMessage = message => messages.push(structuredClone(message));
    return provider;
  };
  return { createProvider, messages, getProfiles: () => profiles };
}

test('new profiles get host IDs, persist across provider recreation and support editing', async () => {
  const { createProvider, messages, getProfiles } = await setup();
  const provider = createProvider();
  await provider.handleWebviewMessage({ type: 'save-identity', profile: { id: '', label: 'Work', name: 'Work User', email: 'work@example.com' } });
  assert.equal(getProfiles().length, 1);
  const saved = getProfiles()[0];
  assert.match(saved.id, /^[a-zA-Z0-9_-]+$/);
  assert.deepEqual(messages.at(-1), { type: 'identity-result', success: true, message: 'Profile saved.' });
  messages.length = 0;
  await createProvider().handleWebviewMessage({ type: 'request-identities' });
  assert.deepEqual(messages[0].profiles, [saved]);
  assert.equal(messages[0].selectedProfileId, saved.id);
  await provider.handleWebviewMessage({ type: 'save-identity', profile: { ...saved, email: 'updated@example.com' } });
  assert.equal(getProfiles().length, 1);
  assert.equal(getProfiles()[0].email, 'updated@example.com');
  provider.dispose();
});

test('profile saving and display do not require repository or readable Git config', async () => {
  const { createProvider, messages, getProfiles } = await setup({ unavailableGit: true });
  await createProvider().handleWebviewMessage({ type: 'save-identity', profile: { id: '', label: 'Personal', name: 'User', email: 'user@example.com' } });
  assert.equal(getProfiles().length, 1);
  assert.equal(messages[0].profiles.length, 1);
  assert.deepEqual(messages[0].configured, { name: '', email: '' });
  assert.equal(messages.at(-1).success, true);
});

test('settings write failures produce explicit errors and do not report saved', async () => {
  const { createProvider, messages, getProfiles } = await setup({ writeError: true });
  await createProvider().handleWebviewMessage({ type: 'save-identity', profile: { id: '', label: 'Work', name: 'User', email: 'user@example.com' } });
  assert.equal(getProfiles().length, 0);
  assert.equal(messages.at(-1).success, false);
  assert.match(messages.at(-1).error, /read-only/);
});