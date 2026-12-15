const path = require('node:path');
const Module = require('node:module');
const esbuild = require('esbuild');

// Bundle each fixture in isolation. External mocks belong to this module only.
async function load(entry, vscode = {}, { plugins = [], mocks = {} } = {}) {
  const source = typeof entry === 'string'
    ? { entryPoints: [entry] }
    : { stdin: { contents: entry.source, resolveDir: process.cwd(), loader: 'ts' } };
  const bindings = new Map(Object.entries({ vscode, ...mocks }));
  const result = await esbuild.build({
    ...source, bundle: true, write: false, platform: 'node', format: 'cjs',
    jsx: 'automatic', plugins, external: [...bindings.keys()],
  });
  const filename = path.resolve('tests/fixture.cjs');
  const fixture = new Module(filename);
  fixture.paths = module.paths;
  const originalRequire = fixture.require.bind(fixture);
  fixture.require = id => bindings.has(id) ? bindings.get(id) : originalRequire(id);
  fixture._compile(result.outputFiles[0].text, filename);
  return fixture.exports;
}

module.exports = { load };
