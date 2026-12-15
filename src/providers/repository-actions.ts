import * as vscode from 'vscode';
import type { GitService } from '../services/git.service.js';
import type { RepositoryStateEngine } from '../engine/state-engine.js';
import type { WebviewToExtensionMessage } from '../engine/types.js';
import { withActionProgress } from '../utils/action-progress.js';

type WorkingTreeRequest = Extract<WebviewToExtensionMessage, {type:
  'stage-file' | 'unstage-file' | 'stage-all' | 'unstage-all' | 'discard-file' | 'discard-all'
}>;

export async function updateWorkingTree(git: GitService, message: WorkingTreeRequest): Promise<boolean> {
  switch (message.type) {
    case 'stage-file': await git.stageFile(message.path); break;
    case 'unstage-file': await git.unstageFile(message.path); break;
    case 'stage-all': await git.stageAll(); break;
    case 'unstage-all': await git.unstageAll(); break;
    case 'discard-file': await git.discardFile(message.path); break;
    case 'discard-all': {
      const choice = await vscode.window.showWarningMessage(
        'Are you sure you want to discard ALL uncommitted changes? This action cannot be undone and will delete uncommitted work.',
        { modal: true }, 'Discard All Changes'
      );
      if (choice !== 'Discard All Changes') return false;
      await git.discardAll();
      break;
    }
  }
  return true;
}

export async function updateRemote(git: GitService, action: 'edit-remote-url' | 'remove-remote-url'): Promise<boolean> {
  const remotes = await git.getRemotes();
  const remote = remotes.find(r => r.name === 'origin') ?? remotes[0];
  if (!remote) {
    void vscode.window.showInformationMessage('No remotes found for this repository.');
    return false;
  }
  if (action === 'edit-remote-url') {
    const url = await vscode.window.showInputBox({
      prompt: `Edit remote URL for '${remote.name}'`, value: remote.fetchUrl, ignoreFocusOut: true,
    });
    if (!url || url === remote.fetchUrl) return false;
    await git.exec(['remote', 'set-url', remote.name, url]);
    void vscode.window.showInformationMessage(`Remote '${remote.name}' updated successfully.`);
  } else {
    const choice = await vscode.window.showWarningMessage(
      `Are you sure you want to remove the remote '${remote.name}'?`, { modal: true }, 'Remove Remote'
    );
    if (choice !== 'Remove Remote') return false;
    await git.exec(['remote', 'remove', remote.name]);
    void vscode.window.showInformationMessage(`Remote '${remote.name}' removed successfully.`);
  }
  return true;
}

const operations = {
  'rebase-continue': { title: 'Continuing rebase', run: (git: GitService) => git.rebaseContinue(), success: 'Rebase completed successfully.' },
  'rebase-skip': { title: 'Skipping rebase commit', run: (git: GitService) => git.rebaseSkip(), success: 'Rebase completed successfully.' },
  'merge-continue': { title: 'Completing merge', run: (git: GitService) => git.mergeContinue(), success: 'Merge completed successfully.' },
  'rebase-abort': {
    title: 'Aborting rebase', run: (git: GitService) => git.rebaseAbort(), success: 'Rebase aborted.',
    confirm: 'Abort Rebase',
    warning: 'Are you sure you want to abort the rebase? All rebased commits will be discarded and the branch will return to its original state.',
  },
  'merge-abort': {
    title: 'Aborting merge', run: (git: GitService) => git.mergeAbort(), success: 'Merge aborted.',
    confirm: 'Abort Merge',
    warning: 'Are you sure you want to abort the merge? All merge progress will be discarded and the branch will return to its pre-merge state.',
  },
};

export async function advanceOperation(
  git: GitService, state: RepositoryStateEngine, action: keyof typeof operations, showChanges: () => Promise<void>
): Promise<void> {
  const operation = operations[action];
  if ('confirm' in operation) {
    const choice = await vscode.window.showWarningMessage(operation.warning, { modal: true }, operation.confirm);
    if (choice !== operation.confirm) return;
  }
  await withActionProgress(operation.title + '…', async () => {
    try {
      await operation.run(git);
    } catch (error) {
      if (action !== 'rebase-continue' || await git.getRepositoryState() !== 'rebasing') throw error;
      void vscode.window.showWarningMessage('Git Atlas: Rebase paused due to conflicts. Resolve conflicts and try again.');
      await state.buildGraph();
      return showChanges();
    }
    const graph = await state.buildGraph();
    if ((action === 'rebase-continue' || action === 'rebase-skip') && graph.state === 'rebasing') {
      void vscode.window.showInformationMessage(action === 'rebase-skip'
        ? 'Git Atlas: Skipped commit, moved to next step.' : 'Git Atlas: Continued to next rebase step.');
      return showChanges();
    }
    void vscode.window.showInformationMessage('Git Atlas: ' + operation.success);
  });
}
