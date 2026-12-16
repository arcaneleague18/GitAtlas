const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('./helpers/load.cjs');
test('blame table groups consecutive commits and escapes repository content', async () => {
  const { blameHtml } = await load('src/providers/git-content.provider.ts');
  const a = { hash: 'a'.repeat(40), author: '<author>', date: '2026-12-16', summary: '<script>bad</script>' };
  const html = blameHtml('<file>', undefined, 'one\ntwo\n<img onerror=bad>\n', [a, a, { ...a, hash: '0'.repeat(40) }]);
  assert.equal((html.match(/class="attribution"/g) || []).length, 2);
  assert.ok(html.includes('rowspan="2"'));
  assert.ok(html.includes('3 lines · 2 groups'));
  assert.ok(html.includes('Uncommitted changes'));
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('&lt;img onerror=bad&gt;'));
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('default-src'));
  assert.ok(blameHtml('empty', undefined, '', []).includes('no lines to attribute'));
  assert.ok(blameHtml('missing', undefined, 'line', []).includes('No attribution'));
});