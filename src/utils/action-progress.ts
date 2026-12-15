import type { GitService } from '../services/git.service.js';
import type { RepositoryStateEngine } from '../engine/state-engine.js';
import * as vscode from 'vscode';

/** Keep an indeterminate notification active until the operation actually settles. */
export async function withActionProgress<T>(
  title: string,
  task: (report: (message: string) => void) => Promise<T>,
): Promise<T> {
  return await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Git Atlas: ${title}`, cancellable: false },
    async progress => {
      const report = (message: string) => progress.report({ message });
      report('Running Git operation…');
      return await task(report);
    },
  );
}
export async function offerForcePush(
  git: GitService, state: RepositoryStateEngine, branch: string, message: string
): Promise<void> {
  const confirm = 'Force Push (--force-with-lease)';
  const choice = await vscode.window.showWarningMessage(message, { modal: false }, confirm);
  if (choice !== confirm) return;
  try {
    await withActionProgress(`Force-pushing "${branch}" with lease…`, async report => {
      await git.forcePushWithLease(branch);
      report('Refreshing repository graph…');
      await state.buildGraph();
    });
    void vscode.window.showInformationMessage(`Git Atlas: Force-pushed "${branch}" to remote with --force-with-lease.`);
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    void vscode.window.showErrorMessage('Git Atlas: Force-push failed — ' + text);
  }
}
