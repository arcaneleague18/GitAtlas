/**
 * Action Executor — The central controller for executing Git actions.
 *
 * Architecture Flow:
 * 1. Webview requests an action (e.g. switch, reset).
 * 2. ActionExecutor validates the request.
 * 3. Sends a preview payload to the Webview.
 * 4. Shows a VS Code native confirmation dialog (if dangerous).
 * 5. Executes the Git command via GitService.
 * 6. Handles errors via ErrorParser.
 * 7. Triggers a full state refresh.
 */

import * as vscode from 'vscode';
import { GitService } from '../services/git.service.js';
import { RepositoryStateEngine } from './state-engine.js';
import { parseGitError, explainGitErrorWithAi } from './error-parser.js';
import type { EdgeKind } from './types.js';
import { commitStagedWithGuard } from './commit-guard.js';
import { withActionProgress } from '../utils/action-progress.js';

export class ActionExecutor {
  constructor(
    private readonly gitService: GitService,
    private readonly stateEngine: RepositoryStateEngine,
    private readonly outputChannel: vscode.OutputChannel
  ) {}

  /**
   * Main entry point called by GraphPanelProvider when webview requests an action.
   */
  async handleActionRequest(
    action: EdgeKind,
    nodeId: string,
    postMessage: (msg: any) => void,
    args?: any
  ): Promise<{ mergeConflicts: boolean }> {
    const graph = this.stateEngine.graph;
    if (!graph) return { mergeConflicts: false };

    const node = graph.nodes.get(nodeId);
    if (!node) {
      vscode.window.showErrorMessage(`Cannot execute ${action}: Node ${nodeId} not found.`);
      return { mergeConflicts: false };
    }

    let graphRefreshed = false;
    try {
      // 1. Send Preview to Webview
      postMessage({
        type: 'preview-action',
        preview: { action, nodeId },
      });

      // 2. Validate & Confirm
      const confirmed = await this.confirmAction(action, node, args);
      if (!confirmed) {
        postMessage({ type: 'clear-preview' });
        return { mergeConflicts: false };
      }

      // 3. Execute
      let wasPushed = false;
      const verb = action === 'push' && args?.pushMode === 'force'
        ? 'Force-pushing'
        : action === 'push' && args?.pushMode === 'force-with-lease'
          ? 'Force-pushing with lease'
          : this.getVerb(action);
      await withActionProgress(
        `${verb}…`,
        async report => {
          if (action === 'delete-commit' || action === 'reword') {
            report('Checking remote commit status…');
            const hash = (node.data as any).hash || node.id;
            try {
              wasPushed = await this.gitService.isCommitPushed(hash);
            } catch {
              // ignore
            }
          }
          report(`${verb} — Git is running…`);
          await this.executeCommand(action, node, args);
          report('Refreshing repository graph…');
          await this.stateEngine.buildGraph();
          graphRefreshed = true;
        }
      );

      // 4. Success Notification
      if ((action === 'delete-commit' || action === 'reword') && wasPushed && graph.currentBranch) {
        const actionLabel = action === 'reword' ? 'Commit message changed' : 'Commit deleted';
        const forcePush = 'Force Push (--force-with-lease)';
        const choice = await vscode.window.showWarningMessage(
          `Git Atlas: ${actionLabel}. This commit was already pushed to the remote. ` +
          `You need to force-push to update the remote branch "${graph.currentBranch}".`,
          { modal: false },
          forcePush
        );
        if (choice === forcePush) {
          try {
            await withActionProgress(`Force-pushing "${graph.currentBranch}" with lease…`, async report => {
              await this.gitService.forcePushWithLease(graph.currentBranch!);
              report('Refreshing repository graph…');
              await this.stateEngine.buildGraph();
            });
            vscode.window.showInformationMessage(
              `Git Atlas: Force-pushed "${graph.currentBranch}" to remote with --force-with-lease.`
            );
          } catch (pushErr: any) {
            const pushErrMsg = pushErr.stderr?.trim() || pushErr.message || 'Unknown error';
            vscode.window.showErrorMessage(
              `Git Atlas: Force-push failed — ${pushErrMsg}`
            );
          }
        }
      } else if (action === 'create-tracking-branch') {
        const targetBranchName = args?.branchName || (node as any)._tempBranchName || node.label.replace(/^[^/]+\//, '');
        vscode.window.showInformationMessage(
          `Git Atlas: Created local branch "${targetBranchName}" tracking "${node.label}".`
        );
      } else if (action === 'push-tag') {
        if (args?.allTags && Array.isArray(args.allTags) && args.allTags.length > 1) {
          vscode.window.showInformationMessage(
            `Git Atlas: Pushed tags "${args.allTags.join(', ')}" to remote.`
          );
        } else {
          const tagName = (args?.allTags && args.allTags.length === 1 ? args.allTags[0] : args?.tagName) || (node as any)._tempTagName || 'tag';
          vscode.window.showInformationMessage(
            `Git Atlas: Pushed tag "${tagName}" to remote.`
          );
        }
      } else if (action === 'delete-tag') {
        const tagName = args?.tagName || (node as any)._tempTagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Deleted local tag "${tagName}".`
        );
      } else if (action === 'delete-remote-tag') {
        const tagName = args?.tagName || (node as any)._tempTagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Deleted remote tag "${tagName}".`
        );
      } else if (action === 'create-tag') {
        const tagName = args?.tagName || (node as any)._tempTagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Created tag "${tagName}".`
        );
      } else if (action === 'push') {
        const pushedBranch = args?.branch || (node.kind === 'branch' ? ((node.data as any)?.name || node.label) : this.stateEngine.graph?.currentBranch);
        vscode.window.showInformationMessage(
          pushedBranch
            ? `Git Atlas: Successfully pushed "${pushedBranch}" to remote.`
            : `Git Atlas: Successfully pushed to remote.`
        );
      } else {
        vscode.window.showInformationMessage(`Successfully completed ${action}.`);
      }
    } catch (err: any) {
      if (err?.message === 'Commit cancelled.') return { mergeConflicts: false };
      // Check if rebase paused due to conflicts
      let isRebaseConflict = false;
      if (action === 'rebase' || action === 'rebase-continue') {
        try {
          const repoState = await this.gitService.getRepositoryState();
          if (repoState === 'rebasing') {
            isRebaseConflict = true;
          }
        } catch { /* ignore */ }
      }

      // Check if merge paused due to conflicts
      let isMergeConflict = false;
      if (action === 'merge') {
        try {
          const repoState = await this.gitService.getRepositoryState();
          if (repoState === 'merging' || (args?.mergeStrategy === 'squash' && (await this.gitService.getConflictedFiles()).length > 0)) {
            isMergeConflict = true;
          }
        } catch { /* ignore */ }
      }

      if (isRebaseConflict) {
        vscode.window.showWarningMessage(
          'Git Atlas: Rebase paused due to conflicts. Resolve and stage conflicts, then click "Continue Rebase".'
        );
      } else if (isMergeConflict) {
        vscode.window.showWarningMessage(
          args?.mergeStrategy === 'squash'
            ? 'Git Atlas: Resolve and stage conflicts, then commit the squash manually.'
            : 'Git Atlas: Merge paused due to conflicts. Resolve and stage conflicts, then complete the merge.'
        );
        try {
          const conflictedFiles = await this.gitService.getConflictedFiles();
          if (conflictedFiles.length > 0) {
            const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
            if (workspaceFolder) {
              const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, conflictedFiles[0]);
              await vscode.commands.executeCommand('vscode.open', fileUri);
              void vscode.commands.executeCommand('git.openMergeEditor', fileUri).then(
                () => {},
                () => {}
              );
            }
          }
        } catch { /* ignore */ }
      } else {
        // 5. Error Handling — show static error immediately, then enhance with AI
        const stderr = err.stderr || err.message || 'Unknown error';
        const parsedError = parseGitError(stderr, action);

        this.outputChannel.appendLine(`\n[Git Atlas] ${action} failed at ${new Date().toISOString()}`);
        this.outputChannel.appendLine(`Stderr: ${stderr}`);

        const viewDetailsBtn = 'View Details';

        // Fire the AI explanation in the background without blocking
        void (async () => {
          const aiResult = await explainGitErrorWithAi(stderr, action);

          if (aiResult) {
            this.outputChannel.appendLine(`\n[AI Explanation]\n${aiResult.explanation}`);
            if (aiResult.nextSteps) {
              this.outputChannel.appendLine(`[Suggested next steps]\n${aiResult.nextSteps}`);
            }

            const fullMsg = aiResult.nextSteps
              ? `${aiResult.explanation} ${aiResult.nextSteps}`
              : aiResult.explanation;

            const aiChoice = await vscode.window.showErrorMessage(
              `Git Atlas — ${action} failed: ${fullMsg}`,
              viewDetailsBtn
            );
            if (aiChoice === viewDetailsBtn) {
              this.outputChannel.show();
            }
          } else {
            // Fallback to static parser message
            const choice = await vscode.window.showErrorMessage(
              `Git Atlas — ${parsedError.message} ${parsedError.reason}\n${parsedError.nextSteps}`,
              viewDetailsBtn
            );
            if (choice === viewDetailsBtn) {
              this.outputChannel.show();
            }
          }
        })();
      }
    } finally {
      // 6. Cleanup & Refresh
      postMessage({ type: 'clear-preview' });
      if (!graphRefreshed) {
        await withActionProgress('Refreshing repository…', async report => {
          report('Refreshing repository graph…');
          await this.stateEngine.buildGraph();
        });
      }
    }

    // 7. After merge or rebase, check if conflicts exist
    if (action === 'merge' || action === 'rebase' || action === 'rebase-continue') {
      const updatedGraph = this.stateEngine.graph;
      if (updatedGraph && (updatedGraph.state === 'merging' || updatedGraph.state === 'rebasing')) {
        const wdNode = updatedGraph.nodes.get('working-directory');
        if (wdNode && wdNode.data.kind === 'working-directory' && wdNode.data.conflicted.length > 0) {
          return { mergeConflicts: true };
        }
      }
    }

    return { mergeConflicts: false };
  }

  /**
   * Prompts the user for confirmation if the action is dangerous,
   * or for input if the action requires it (branch name, tag name).
   *
   * Non-destructive actions are confirmed in the webview's ActionPreviewPanel,
   * so they pass through here without an extra dialog.
   */
  private async confirmAction(action: EdgeKind, node: any, args?: any): Promise<boolean> {
    // Destructive actions get a native VS Code warning as a second safety net
    if (action === 'reset' || action === 'delete-branch' || action === 'delete-commit') {
      const confirmText = action === 'reset' ? 'Reset (Hard)' : action === 'delete-commit' ? 'Delete Commit' : 'Delete Branch';
      const choice = await vscode.window.showWarningMessage(
        `Are you sure you want to perform a ${action} on ${node.label}? This action cannot be easily undone.`,
        { modal: true },
        confirmText
      );
      return choice === confirmText;
    }

    // Actions that require text input
    if (action === 'branch') {
      const name = await vscode.window.showInputBox({
        prompt: 'Enter new branch name',
        placeHolder: 'feature/my-new-branch',
      });
      if (!name) return false;
      node._tempBranchName = name;
      return true;
    }

    if (action === 'create-tracking-branch') {
      const defaultName = node.label.replace(/^[^/]+\//, '');
      const name = await vscode.window.showInputBox({
        prompt: `Enter local branch name to track "${node.label}"`,
        value: defaultName,
        placeHolder: defaultName,
        validateInput: (value) => (value.trim() ? null : 'Branch name cannot be empty'),
      });
      if (!name || !name.trim()) return false;
      node._tempBranchName = name.trim();
      return true;
    }

    if (action === 'create-tag') {
      if (args?.tagName) {
        node._tempTagName = args.tagName;
        node._tempTagMessage = args.tagMessage;
        return true;
      }
      const name = await vscode.window.showInputBox({
        prompt: 'Enter tag name',
        placeHolder: 'v1.0.0',
      });
      if (!name) return false;
      const message = await vscode.window.showInputBox({
        prompt: 'Enter tag message (leave empty for lightweight tag)',
        placeHolder: 'Release version 1.0.0',
      });
      node._tempTagName = name;
      node._tempTagMessage = message || undefined;
      return true;
    }

    if (action === 'push-tag') {
      const tagName = args?.tagName || (node.kind === 'tag' ? node.label : undefined);
      if (tagName || args?.allTags) {
        node._tempTagName = tagName;
        return true;
      }
      const tags = (node.data as any)?.tags || [];
      if (tags.length === 1) {
        node._tempTagName = tags[0];
        return true;
      }
      if (tags.length > 1) {
        const picked = await vscode.window.showQuickPick(tags, {
          placeHolder: 'Select tag to push to remote',
        });
        if (!picked) return false;
        node._tempTagName = picked;
        return true;
      }
      const input = await vscode.window.showInputBox({
        prompt: 'Enter tag name to push',
        placeHolder: 'v1.0.0',
      });
      if (!input) return false;
      node._tempTagName = input;
      return true;
    }

    if (action === 'delete-tag') {
      const tagName = args?.tagName || (node.kind === 'tag' ? node.label : undefined);
      if (tagName) {
        node._tempTagName = tagName;
        return true;
      }
      const tags = (node.data as any)?.tags || [];
      if (tags.length === 1) {
        node._tempTagName = tags[0];
        return true;
      }
      if (tags.length > 1) {
        const picked = await vscode.window.showQuickPick(tags, {
          placeHolder: 'Select tag to delete',
        });
        if (!picked) return false;
        node._tempTagName = picked;
        return true;
      }
      return false;
    }

    if (action === 'delete-remote-tag') {
      const tagName = args?.tagName || (node.kind === 'tag' ? node.label : undefined);
      if (tagName) {
        node._tempTagName = tagName;
        return true;
      }
      const tags = (node.data as any)?.tags || [];
      if (tags.length === 1) {
        node._tempTagName = tags[0];
        return true;
      }
      if (tags.length > 1) {
        const picked = await vscode.window.showQuickPick(tags, {
          placeHolder: 'Select tag to delete from remote',
        });
        if (!picked) return false;
        node._tempTagName = picked;
        return true;
      }
      return false;
    }

    if (action === 'commit') {
      const message = await vscode.window.showInputBox({
        prompt: 'Enter commit message',
        placeHolder: 'feat: add awesome feature',
        validateInput: (value) => (value.trim() ? null : 'Commit message cannot be empty'),
      });
      if (!message || !message.trim()) return false;
      node._tempCommitMessage = message.trim();
      return true;
    }

    if (action === 'stash') {
      const message = await vscode.window.showInputBox({
        prompt: 'Enter stash message (optional)',
        placeHolder: 'Work in progress',
      });
      node._tempStashMessage = message || undefined;
      return true;
    }

    if (action === 'reword') {
      const newMessage = await vscode.window.showInputBox({
        prompt: 'Enter new commit message',
        placeHolder: 'New commit message',
        value: node.data?.message || '',
        validateInput: (value) => (value.trim() ? null : 'Commit message cannot be empty'),
      });
      if (!newMessage || !newMessage.trim()) return false;
      node._tempRewordMessage = newMessage.trim();
      return true;
    }

    // All other actions are already confirmed by the webview preview panel
    return true;
  }

  /**
   * Maps the UI action to the underlying GitService method.
   */
  private async executeCommand(action: EdgeKind, node: any, args?: any): Promise<void> {
    const hash = node.data.hash || node.id;
    const branchName = node.label;

    switch (action) {
      case 'switch':
        // For remote branches, switch to the remote branch itself (which results in a detached HEAD)
        // For commits, it also goes into detached HEAD.
        await this.gitService.switchRef(node.kind === 'branch' || node.kind === 'remote-branch' ? branchName : hash);
        break;
      case 'branch':
        await this.gitService.createBranch(node._tempBranchName, hash);
        break;
      case 'create-tracking-branch': {
        const targetBranchName = args?.branchName || node._tempBranchName || node.label.replace(/^[^/]+\//, '');
        const shouldSwitch = args?.switch !== false;
        await this.gitService.createTrackingBranch(targetBranchName, branchName, shouldSwitch);
        break;
      }
      case 'delete-branch':
        if (node.kind === 'tag') {
          await this.gitService.deleteTag(branchName);
        } else {
          await this.gitService.deleteBranch(branchName, true);
        }
        break;
      case 'delete-remote-branch': {
        const [remote, ...rest] = branchName.split('/');
        const remoteBranch = rest.join('/');
        await this.gitService.deleteRemoteBranch(remote!, remoteBranch);
        break;
      }
      case 'merge': {
        const ref = node.kind === 'branch' || node.kind === 'remote-branch' ? branchName : hash;
        const mergeStrategy = args?.mergeStrategy as 'ff' | 'no-ff' | 'ff-only' | 'squash' | undefined;
        const mergeMessage = args?.mergeMessage as string | undefined;
        await this.gitService.merge(ref, mergeStrategy, mergeMessage);
        break;
      }
      case 'rebase': {
        const ref = node.kind === 'branch' || node.kind === 'remote-branch' ? branchName : hash;
        await this.gitService.rebase(ref, {
          autostash: args?.autostash,
          rebaseMerges: args?.rebaseMerges,
        });
        break;
      }
      case 'rebase-continue':
        await this.gitService.rebaseContinue();
        break;
      case 'rebase-skip':
        await this.gitService.rebaseSkip();
        break;
      case 'rebase-abort':
        await this.gitService.rebaseAbort();
        break;
      case 'merge-abort':
        await this.gitService.mergeAbort();
        break;
      case 'merge-continue':
        await this.gitService.mergeContinue();
        break;
      case 'cherry-pick':
        await this.gitService.cherryPick(hash);
        break;
      case 'revert':
        await this.gitService.revert(hash);
        break;
      case 'reset':
        await this.gitService.reset(hash, 'hard');
        break;
      case 'reset-soft':
        await this.gitService.reset(hash, 'soft');
        break;
      case 'reset-mixed':
        await this.gitService.reset(hash, 'mixed');
        break;
      case 'create-tag':
        await this.gitService.createTag(node._tempTagName, hash, node._tempTagMessage);
        break;
      case 'push-tag': {
        const remote = args?.remote || 'origin';
        if (args?.allTags && Array.isArray(args.allTags) && args.allTags.length > 0) {
          await this.gitService.pushTag(args.allTags, remote);
        } else {
          const tagName = args?.tagName || node._tempTagName || (node.kind === 'tag' ? node.label : undefined);
          if (tagName) {
            await this.gitService.pushTag(tagName, remote);
          }
        }
        break;
      }
      case 'delete-tag': {
        const tagName = args?.tagName || node._tempTagName || (node.kind === 'tag' ? node.label : undefined);
        if (tagName) {
          await this.gitService.deleteTag(tagName);
        }
        break;
      }
      case 'delete-remote-tag': {
        const tagName = args?.tagName || node._tempTagName || (node.kind === 'tag' ? node.label : undefined);
        const remote = args?.remote || 'origin';
        if (tagName) {
          await this.gitService.deleteRemoteTag(tagName, remote);
        }
        break;
      }
      case 'commit':
        if (!await commitStagedWithGuard(this.gitService, node._tempCommitMessage)) throw new Error('Commit cancelled.');
        break;
      case 'stash':
        await this.gitService.createStash(node._tempStashMessage);
        break;
      case 'apply-stash':
        await this.gitService.applyStash(node.data.index);
        break;
      case 'pop-stash':
        await this.gitService.popStash(node.data.index);
        break;
      case 'stash-drop':
        await this.gitService.dropStash(node.data.index);
        break;
      case 'push': {
        const targetBranch = args?.branch || (node.kind === 'branch' ? branchName : (this.stateEngine.graph?.currentBranch || undefined));
        await this.gitService.push(targetBranch, args?.pushMode, args?.setUpstream);
        break;
      }
      case 'fetch':
        await this.gitService.fetch();
        break;
      case 'delete-commit':
        await this.gitService.deleteCommit(hash);
        break;
      case 'reword': {
        const isHead = hash === this.stateEngine.graph?.headHash;
        await this.gitService.rewordCommitMessage(hash, node._tempRewordMessage, isHead);
        break;
      }
      case 'rebase-interactive':
        throw new Error('Interactive rebase should be launched via the interactive rebase modal.');
      default:
        throw new Error(`Action ${action} is not yet implemented.`);
    }
  }

  private getVerb(action: EdgeKind): string {
    const verbs: Record<string, string> = {
      switch: 'Switching',
      branch: 'Creating branch',
      'delete-branch': 'Deleting branch',
      'delete-commit': 'Deleting commit',
      'delete-remote-branch': 'Deleting remote branch',
      'create-tracking-branch': 'Creating tracking branch',
      merge: 'Merging',
      rebase: 'Rebasing',
      'rebase-interactive': 'Starting interactive rebase',
      'rebase-continue': 'Continuing rebase',
      'rebase-skip': 'Skipping rebase commit',
      'rebase-abort': 'Aborting rebase',
      'merge-abort': 'Aborting merge',
      'merge-continue': 'Completing merge',
      'cherry-pick': 'Cherry-picking',
      revert: 'Reverting',
      reset: 'Resetting',
      'reset-soft': 'Soft resetting',
      'reset-mixed': 'Mixed resetting',
      'create-tag': 'Creating tag',
      'push-tag': 'Pushing tag to remote',
      'delete-tag': 'Deleting tag',
      'delete-remote-tag': 'Deleting tag from remote',
      commit: 'Committing',
      stash: 'Stashing',
      'apply-stash': 'Applying stash',
      'pop-stash': 'Popping stash',
      'stash-drop': 'Dropping stash',
      push: 'Pushing',
      pull: 'Pulling',
      fetch: 'Fetching',
      reword: 'Rewording commit',
    };
    return verbs[action] || 'Executing';
  }
}
