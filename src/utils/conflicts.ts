import * as vscode from 'vscode';
import type { GitService } from '../services/git.service.js';

export async function openConflictEditor(gitService: GitService): Promise<void> {
  const [first] = await gitService.getConflictedFiles();
  if (!first) {
    void vscode.window.showInformationMessage('Git Atlas: No conflicted files found. You can continue the merge.');
    return;
  }
  const uri = vscode.Uri.joinPath(vscode.Uri.file(await gitService.getRepositoryRoot()), first);
  await vscode.commands.executeCommand('vscode.open', uri);
  try {
    await vscode.commands.executeCommand('git.openMergeEditor', uri);
  } catch {
    // The standard editor already shows inline markers if the Git extension is unavailable.
  }
}
