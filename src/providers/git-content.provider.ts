import * as vscode from 'vscode';
import * as path from 'path';
import type { GitService } from '../services/git.service.js';

export function blameHtml(file: string, ref: string | undefined, source: string,
  blame: Awaited<ReturnType<GitService['blame']>>) {
  const escape = (text: string) => text.replace(/[&<>"']/g, char =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!);
  const lines = source.split(/\r?\n/);
  if (lines.at(-1) === '') lines.pop();
  let rows = '';
  let groups = 0;
  for (let i = 0; i < lines.length;) {
    const entry = blame[i];
    let end = i + 1;
    while (end < lines.length && blame[end]?.hash === entry?.hash) end++;
    const pending = entry && /^0+$/.test(entry.hash);
    const author = !entry ? 'No attribution' : pending ? 'Uncommitted changes' : entry.author;
    let details = '<strong>' + escape(author) + '</strong>';
    if (entry && !pending) details += '<div class="meta">' + escape(entry.date) +
      ' · <code>' + escape(entry.hash.slice(0, 8)) + '</code></div><p>' + escape(entry.summary) +
      '</p><details><summary>Full commit hash</summary><code class="hash">' + escape(entry.hash) + '</code></details>';
    for (let n = i; n < end; n++) {
      rows += '<tr class="' + (groups % 2 ? 'alternate ' : '') + (n === i ? 'group-start' : '') + '">' +
        (n === i ? '<td class="attribution" rowspan="' + (end - i) + '">' + details + '</td>' : '') +
        '<td class="line">' + (n + 1) + '</td><td class="source"><pre>' + (escape(lines[n]) || ' ') + '</pre></td></tr>';
    }
    i = end;
    groups++;
  }
  const css = [
    '*{box-sizing:border-box}body{margin:0;color:var(--vscode-editor-foreground);background:var(--vscode-editor-background);font-family:var(--vscode-font-family);font-size:var(--vscode-font-size)}',
    'header{padding:20px 24px;border-bottom:1px solid var(--vscode-panel-border)}h1{font-size:20px;margin:0 0 8px;overflow-wrap:anywhere}header p{color:var(--vscode-descriptionForeground);margin:6px 0;overflow-wrap:anywhere}',
    '.table-wrap{overflow:auto;max-height:calc(100vh - 150px);min-height:180px}table{border-collapse:separate;border-spacing:0;width:100%;text-align:left}',
    'th{position:sticky;top:0;z-index:1;background:var(--vscode-editor-background);padding:10px 14px;border-bottom:1px solid var(--vscode-panel-border);font-weight:600;white-space:nowrap}',
    'td{vertical-align:top}.attribution{min-width:230px;width:280px;max-width:320px;padding:12px 14px;border-right:1px solid var(--vscode-panel-border);background:var(--vscode-sideBar-background)}',
    '.attribution strong{display:block;overflow-wrap:anywhere}.meta{margin-top:7px;color:var(--vscode-descriptionForeground);font-size:12px}.attribution p{white-space:pre-wrap;overflow-wrap:anywhere;margin:8px 0}',
    'details{font-size:11px;color:var(--vscode-descriptionForeground)}summary{cursor:pointer;padding:4px 0}.hash{overflow-wrap:anywhere;white-space:normal;user-select:all}',
    '.line{padding:2px 12px;text-align:right;color:var(--vscode-editorLineNumber-foreground);user-select:none}.source{padding:2px 16px 2px 6px;width:100%}',
    'pre{margin:0;white-space:pre;tab-size:4}pre,.line{font-family:var(--vscode-editor-font-family);font-size:var(--vscode-editor-font-size);line-height:1.6}',
    '.alternate .source,.alternate .line{background:var(--vscode-list-hoverBackground)}.group-start td{border-top:1px solid var(--vscode-panel-border)}.empty{padding:24px}',
    '@media(max-width:600px){header{padding:14px}.attribution{min-width:170px;width:170px;max-width:200px;padding:8px}}',
  ].join('\n');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'">' +
    '<title>Git Blame</title><style>' + css + '</style></head><body><header><h1>' + escape(file) + '</h1><p>' +
    (ref ? 'Revision ' + escape(ref) : 'Saved working file') + ' · ' + lines.length + ' lines · ' + groups + ' groups</p>' +
    '<p>Consecutive lines from the same commit share attribution. Open blame again to refresh this snapshot.</p></header>' +
    (lines.length ? '<div class="table-wrap" tabindex="0" role="region" aria-label="Line attribution and source code">' +
      '<table aria-label="Git blame"><thead><tr><th scope="col">Last changed by</th><th scope="col">Line</th><th scope="col">Source code</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>' : '<p class="empty">This file has no lines to attribute.</p>') + '</body></html>';
}

export class GitContentProvider implements vscode.TextDocumentContentProvider {
  static readonly scheme = 'gitvis';

  constructor(private readonly gitService: GitService) {}

  static revision(ref: string, filePath: string) {
    return vscode.Uri.from({
      scheme: GitContentProvider.scheme,
      path: '/' + filePath,
      query: JSON.stringify({ filePath, ref }),
    });
  }

  static async showDiff(hash: string, filePath: string): Promise<void> {
    const fileName = filePath.split('/').pop() ?? filePath;
    await vscode.commands.executeCommand(
      'vscode.diff', this.revision(hash + '~1', filePath), this.revision(hash, filePath), `${fileName} (${hash.slice(0, 7)})`
    );
  }

  static registerBlame(git: GitService, root: string) {
    let panel: vscode.WebviewPanel | undefined;
    let generation = 0;
    const command = vscode.commands.registerCommand('gitAtlas.toggleBlame', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !['file', GitContentProvider.scheme].includes(editor.document.uri.scheme)) return;
      const document = editor.document;
      if (document.isDirty) {
        void vscode.window.showInformationMessage('Save this file before showing Git blame.');
        return;
      }
      const request = ++generation;
      const version = document.version;
      const source = document.getText();
      try {
        const { filePath, ref } = document.uri.scheme === GitContentProvider.scheme
          ? JSON.parse(document.uri.query)
          : { filePath: path.relative(root, document.uri.fsPath).split(path.sep).join('/') };
        const lines = await git.blame(root, filePath, ref);
        if (request !== generation) return;
        if (document.isDirty || document.version !== version) {
          void vscode.window.showInformationMessage('The file changed while loading blame. Save it and open blame again.');
          return;
        }
        if (!panel) {
          panel = vscode.window.createWebviewPanel('gitAtlas.blame', 'Git Blame', vscode.ViewColumn.Beside, {
            enableScripts: false, localResourceRoots: [],
          });
          panel.onDidDispose(() => { panel = undefined; generation++; });
        }
        panel.title = 'Blame · ' + path.basename(filePath);
        panel.webview.html = blameHtml(filePath, ref, source, lines);
        panel.reveal(vscode.ViewColumn.Beside);
      } catch (error) {
        if (request === generation) void vscode.window.showWarningMessage('Git Atlas could not load blame. ' + String(error));
      }
    });
    return vscode.Disposable.from(command, { dispose: () => { generation++; panel?.dispose(); } });
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    try {
      // VS Code has already decoded the query, including literal '%' in filenames.
      const query = JSON.parse(uri.query);
      if ('blob' in query) {
        if (query.blob === null) return '';
        if (typeof query.blob !== 'string' || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(query.blob)) throw new Error('Invalid preview blob.');
        return this.gitService.exec(['cat-file', 'blob', query.blob]);
      }
      const { ref, filePath } = query;
      return ref && filePath ? await this.gitService.show(ref, filePath) || ' ' : ' ';
    } catch (error) {
      // Added or deleted files have no blob on one side of the diff.
      console.error('GitContentProvider error for URI:', uri.toString(), error);
      return ' ';
    }
  }
}
