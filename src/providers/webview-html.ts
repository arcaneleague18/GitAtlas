import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';

export function webviewHtml(extensionUri: vscode.Uri, webview: vscode.Webview, view: 'graph' | 'ai'): string {
  const dist = path.join(extensionUri.fsPath, 'dist', 'webview');
  const index = path.join(dist, 'index.html');
  if (!fs.existsSync(index)) return missingBuildHtml();

  const assets = webview.asWebviewUri(vscode.Uri.file(dist));
  const nonce = randomBytes(24).toString('base64');
  const csp = [
    "default-src 'none'",
    `style-src ${webview.cspSource} 'unsafe-inline'`,
    `script-src 'nonce-${nonce}'`,
    ...(view === 'graph' ? ['worker-src blob:'] : []),
    `font-src ${webview.cspSource} https://fonts.gstatic.com`,
    `img-src ${webview.cspSource} data:`,
    'connect-src https://fonts.googleapis.com https://fonts.gstatic.com',
  ].join('; ');

  return fs.readFileSync(index, 'utf8')
    .replace(/(href|src)="\.?\/?assets\//g, `$1="${assets}/assets/`)
    .replace('<head>', `<head><meta http-equiv="Content-Security-Policy" content="${csp}">`)
    .replace(/<script /g, `<script nonce="${nonce}" `)
    .replace('</head>', `<script nonce="${nonce}">window.__GITVIS_VIEW__ = '${view}';</script></head>`);
}

function missingBuildHtml(): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Git Atlas</title>
  <style>
    body {
      display: flex;
      justify-content: center;
      align-items: center;
      height: 100vh;
      margin: 0;
      font-family: var(--vscode-font-family);
      color: var(--vscode-foreground);
      background: var(--vscode-editor-background);
    }
    .container {
      text-align: center;
      padding: 2rem;
    }
    .title {
      font-size: 1.5rem;
      margin-bottom: 1rem;
      opacity: 0.9;
    }
    .message {
      opacity: 0.6;
      line-height: 1.6;
    }
    code {
      background: var(--vscode-textCodeBlock-background);
      padding: 0.2rem 0.5rem;
      border-radius: 4px;
      font-size: 0.9rem;
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="title">Git Atlas</div>
    <div class="message">
      Webview not built yet.<br>
      Run <code>cd webview && npm install && npm run build</code><br>
      then reload this panel.
    </div>
  </div>
</body>
</html>`;
}
