const test = require('node:test');
const { load } = require('./helpers/load.cjs');
const assert = require('node:assert/strict');

test('chat Markdown preserves formatting while HTML and unsafe links remain inert', async () => {
  const { render } = await load({ source: `
    import React from './webview/node_modules/react';
    import { renderToStaticMarkup } from './webview/node_modules/react-dom/server.node';
    import { ChatMarkdown } from './webview/src/components/ChatMarkdown';
    export const render = text => renderToStaticMarkup(React.createElement(ChatMarkdown, { text }));
  ` });
  const html = render('# Heading\n**bold** and `code`\n- item\n<script>alert(1)</script>\n<img src=x onerror=alert(1)>\n[unsafe](javascript:alert)\n[safe](https://example.com)\n```html\n<button>text</button>\n```');
  assert.match(html, /<h2 class="ai-heading">Heading<\/h2>/);
  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<ul class="ai-list"><li>item<\/li><\/ul>/);
  assert.doesNotMatch(html, /<script|<img|href="javascript:/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /rel="noopener noreferrer"/);
  assert.match(html, /&lt;button&gt;text&lt;\/button&gt;/);
});
