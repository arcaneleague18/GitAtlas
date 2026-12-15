import * as vscode from 'vscode';
import type { GitService } from '../services/git.service.js';
import type { RepositoryStateEngine } from './state-engine.js';
import { reportGitError } from './error-parser.js';
import { prepareAction } from './action-input.js';
import { openConflictEditor } from '../utils/conflicts.js';
import type { ActionKind, GraphNode, ActionArgs, ExtensionToWebviewMessage } from './types.js';
import { commitStagedWithGuard } from './commit-guard.js';
import { getValidActions } from './action-engine.js';
import { offerForcePush, withActionProgress } from '../utils/action-progress.js';

import { ActionHistory } from './action-history.js';

export class ActionExecutor {
  readonly history: ActionHistory;
  constructor(
    private readonly gitService: GitService,
    private readonly stateEngine: RepositoryStateEngine,
    private readonly outputChannel: vscode.OutputChannel
  ) {
    this.history = new ActionHistory(gitService);
  }

  async handleActionRequest(
    action: ActionKind,
    nodeId: string,
    postMessage: (msg: ExtensionToWebviewMessage) => void,
    inputs?: ActionArgs
  ): Promise<{ mergeConflicts: boolean }> {
    const graph = this.stateEngine.graph;
    if (!graph) return { mergeConflicts: false };

    const node = graph.nodes.get(nodeId);
    if (!node) {
      vscode.window.showErrorMessage(`Cannot execute ${action}: Node ${nodeId} not found.`);
      return { mergeConflicts: false };
    }

    if (action === 'delete-branch') {
      const target = getValidActions(nodeId, graph).find(candidate =>
        candidate.kind === action && candidate.enabled && candidate.args?.branchName === inputs?.branchName
      );
      if (!target) {
        void vscode.window.showErrorMessage('This branch is no longer available for deletion.');
        return { mergeConflicts: false };
      }
    }

    let needsRefresh = false;
    try {
      postMessage({
        type: 'preview-action',
        preview: { action, nodeId },
      });

      const args = await prepareAction(action, node, inputs);
      if (!args) {
        return { mergeConflicts: false };
      }

      let wasPushed = false;
      const verb = action === 'push' && args.pushMode === 'force'
        ? 'Force-pushing'
        : action === 'push' && args.pushMode === 'force-with-lease'
          ? 'Force-pushing with lease'
          : this.getVerb(action);
      await withActionProgress(
        `${verb}…`,
        async report => {
          if (action === 'delete-commit' || action === 'reword') {
            report('Checking remote commit status…');
            const hash = node.data.kind === 'commit' ? node.data.hash : node.id;
            try {
              wasPushed = await this.gitService.isCommitPushed(hash);
            } catch (error) {
              this.outputChannel.appendLine('Could not check remote commit status: ' + String(error));
            }
          }
          report(`${verb} — Git is running…`);
          needsRefresh = true;
          const label = action === 'merge' && args.mergeStrategy === 'squash' ? 'squash merge' : action;
          await this.history.run(label, () => this.executeCommand(action, node, args));
          report('Refreshing repository graph…');
          await this.stateEngine.buildGraph();
          needsRefresh = false;
        }
      );

      if ((action === 'delete-commit' || action === 'reword') && wasPushed && graph.currentBranch) {
        const actionLabel = action === 'reword' ? 'Commit message changed' : 'Commit deleted';
        await offerForcePush(this.gitService, this.stateEngine, graph.currentBranch,
          `Git Atlas: ${actionLabel}. This commit was already pushed to the remote. ` +
          `You need to force-push to update the remote branch "${graph.currentBranch}".`
        );
      } else if (action === 'create-tracking-branch') {
        const targetBranchName = args.branchName;
        vscode.window.showInformationMessage(
          `Git Atlas: Created local branch "${targetBranchName}" tracking "${node.label}".`
        );
      } else if (action === 'push-tag') {
        if (args.allTags && Array.isArray(args.allTags) && args.allTags.length > 1) {
          vscode.window.showInformationMessage(
            `Git Atlas: Pushed tags "${args.allTags.join(', ')}" to remote.`
          );
        } else {
          const tagName = (args.allTags && args.allTags.length === 1 ? args.allTags[0] : args.tagName) || 'tag';
          vscode.window.showInformationMessage(
            `Git Atlas: Pushed tag "${tagName}" to remote.`
          );
        }
      } else if (action === 'delete-tag') {
        const tagName = args.tagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Deleted local tag "${tagName}".`
        );
      } else if (action === 'delete-remote-tag') {
        const tagName = args.tagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Deleted remote tag "${tagName}".`
        );
      } else if (action === 'create-tag') {
        const tagName = args.tagName || 'tag';
        vscode.window.showInformationMessage(
          `Git Atlas: Created tag "${tagName}".`
        );
      } else if (action === 'push') {
        const pushedBranch = args.branch || (node.kind === 'branch' ? node.label : this.stateEngine.graph?.currentBranch);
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
      const rebase = action === 'rebase' || action === 'rebase-continue';
      const state = (rebase || action === 'merge')
        ? await this.gitService.getRepositoryState().catch(error => {
            this.outputChannel.appendLine('Could not inspect repository state: ' + String(error));
            return undefined;
          })
        : undefined;
      const isRebaseConflict = rebase && state === 'rebasing';
      const isMergeConflict = action === 'merge' && (state === 'merging' ||
        (inputs?.mergeStrategy === 'squash' && (await this.gitService.getConflictedFiles()).length > 0));

      if (isRebaseConflict) {
        vscode.window.showWarningMessage(
          'Git Atlas: Rebase paused due to conflicts. Resolve and stage conflicts, then click "Continue Rebase".'
        );
      } else if (isMergeConflict) {
        vscode.window.showWarningMessage(
          inputs?.mergeStrategy === 'squash'
            ? 'Git Atlas: Resolve and stage conflicts, then commit the squash manually.'
            : 'Git Atlas: Merge paused due to conflicts. Resolve and stage conflicts, then complete the merge.'
        );
        await openConflictEditor(this.gitService).catch(error => {
          this.outputChannel.appendLine('Unable to open the merge editor: ' + String(error));
        });
      } else {
        const stderr = err.stderr || err.message || 'Unknown error';
        void reportGitError(this.outputChannel, stderr, action);
      }
    } finally {
      postMessage({ type: 'clear-preview' });
      if (needsRefresh) {
        await withActionProgress('Refreshing repository…', async report => {
          report('Refreshing repository graph…');
          await this.stateEngine.buildGraph();
        });
      }
    }

    if (action === 'merge' || action === 'rebase' || action === 'rebase-continue') {
      const updatedGraph = this.stateEngine.graph;
      if (updatedGraph) {
        const wdNode = updatedGraph.nodes.get('working-directory');
        if (wdNode && wdNode.data.kind === 'working-directory' && wdNode.data.conflicted.length > 0) {
          return { mergeConflicts: true };
        }
      }
    }

    return { mergeConflicts: false };
  }

  private async executeCommand(action: ActionKind, node: GraphNode, args: ActionArgs): Promise<void> {
    const hash = node.data.kind === 'branch' ? node.data.tipCommitHash
      : node.data.kind === 'tag' ? node.data.targetHash
      : 'hash' in node.data ? node.data.hash : node.id;
    const branchName = node.label;
    const ref = node.kind === 'branch' || node.kind === 'remote-branch' ? branchName : hash;

    switch (action) {
      case 'switch':
        await this.gitService.switchRef(ref);
        break;
      case 'branch':
        await this.gitService.createBranch(args.branchName!, hash);
        break;
      case 'create-tracking-branch': {
        const targetBranchName = args.branchName!;
        const shouldSwitch = args.switch !== false;
        await this.gitService.createTrackingBranch(targetBranchName, branchName, shouldSwitch);
        break;
      }
      case 'delete-branch':
        await this.gitService.deleteBranch(args.branchName ?? branchName, true);
        break;
      case 'delete-remote-branch': {
        const [remote, ...rest] = branchName.split('/');
        const remoteBranch = rest.join('/');
        await this.gitService.deleteRemoteBranch(remote!, remoteBranch);
        break;
      }
      case 'merge':
        await this.gitService.merge(ref, args.mergeStrategy, args.mergeMessage);
        break;
      case 'rebase': {
        await this.gitService.rebase(ref, {
          autostash: args.autostash,
          rebaseMerges: args.rebaseMerges,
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
        await this.gitService.createTag(args.tagName!, hash, args.tagMessage);
        break;
      case 'push-tag':
        await this.gitService.pushTag(args.allTags?.length ? args.allTags : args.tagName!, args.remote || 'origin');
        break;
      case 'delete-tag':
        await this.gitService.deleteTag(args.tagName!);
        break;
      case 'delete-remote-tag':
        await this.gitService.deleteRemoteTag(args.tagName!, args.remote || 'origin');
        break;
      case 'commit':
        if (!await commitStagedWithGuard(this.gitService, args.message!)) throw new Error('Commit cancelled.');
        break;
      case 'stash':
        await this.gitService.createStash(args.message);
        break;
      case 'apply-stash':
      case 'pop-stash':
      case 'stash-drop':
        if (node.data.kind !== 'stash') throw new Error('Select a stash first.');
        if (action === 'apply-stash') await this.gitService.applyStash(node.data.index);
        else if (action === 'pop-stash') await this.gitService.popStash(node.data.index);
        else await this.gitService.dropStash(node.data.index);
        break;
      case 'push': {
        const targetBranch = args.branch || (node.kind === 'branch' ? branchName : (this.stateEngine.graph?.currentBranch || undefined));
        await this.gitService.push(targetBranch, args.pushMode, args.setUpstream, args.remote);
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
        await this.gitService.rewordCommitMessage(hash, args.message!, isHead);
        break;
      }
      case 'rebase-interactive':
        throw new Error('Interactive rebase should be launched via the interactive rebase modal.');
      default:
        throw new Error(`Action ${action} is not yet implemented.`);
    }
  }

  private getVerb(action: ActionKind): string {
    const verbs: Record<ActionKind, string> = {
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
      fetch: 'Fetching',
      reword: 'Rewording commit',
    };
    return verbs[action];
  }
}
