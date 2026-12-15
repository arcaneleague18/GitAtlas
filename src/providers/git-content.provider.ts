import * as vscode from 'vscode';
import type { GitService } from '../services/git.service.js';

export class GitContentProvider implements vscode.TextDocumentContentProvider {
  static readonly scheme = 'gitvis';

  constructor(private readonly gitService: GitService) {}

  static async showDiff(hash: string, filePath: string): Promise<void> {
    const revision = (ref: string) => vscode.Uri.from({
      scheme: GitContentProvider.scheme,
      path: '/' + filePath,
      query: JSON.stringify({ filePath, ref }),
    });
    const fileName = filePath.split('/').pop() ?? filePath;
    await vscode.commands.executeCommand(
      'vscode.diff', revision(hash + '~1'), revision(hash), `${fileName} (${hash.slice(0, 7)})`
    );
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    try {
      // VS Code has already decoded the query, including literal '%' in filenames.
      const { ref, filePath } = JSON.parse(uri.query);
      return ref && filePath ? await this.gitService.show(ref, filePath) || ' ' : ' ';
    } catch (error) {
      // Added or deleted files have no blob on one side of the diff.
      console.error('GitContentProvider error for URI:', uri.toString(), error);
      return ' ';
    }
  }
}
