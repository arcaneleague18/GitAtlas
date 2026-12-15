/**
 * Graph Webview Panel Provider — manages the React webview panel lifecycle.
 *
 * Responsibilities:
 * - Creates/reveals a WebviewPanel hosting the React commit graph
 * - Serves the built React app from dist/webview
 * - Handles postMessage communication between extension and webview
 * - Implements Content Security Policy
 * - Syncs VS Code theme changes to the webview
 * - Supports retainContextWhenHidden for performance
 */

import * as vscode from 'vscode';
import * as path from 'path';
import * as fs from 'fs';
import { randomUUID } from 'crypto';
import { RepositoryStateEngine } from '../engine/state-engine.js';
import { getValidActions } from '../engine/action-engine.js';
import { commitStagedWithGuard } from '../engine/commit-guard.js';
import { DisposableBase } from '../utils/disposable.js';
import { withActionProgress } from '../utils/action-progress.js';
import { validateGitIdentity, validateIdentityProfile, type GitIdentityProfile } from '../utils/git-identity.js';
import type { GitService } from '../services/git.service.js';
import type { ActionExecutor } from '../engine/action-executor.js';
import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
  NodeDetails,
  CommitNodeData,
} from '../engine/types.js';

export class GraphPanelProvider extends DisposableBase {
  private panel: vscode.WebviewPanel | null = null;
  private deletingLostCommits = false;
  private webviewReady = false;
  private pendingMessages: ExtensionToWebviewMessage[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly stateEngine: RepositoryStateEngine,
    private readonly gitService: GitService,
    private readonly actionExecutor: ActionExecutor,
    private readonly identityState: vscode.Memento,
  ) {
    super();

    // When graph changes, send update to webview
    this.register(
      stateEngine.onDidChangeGraph((graph) => {
        const serialized = this.stateEngine.serializeGraph(graph);
        this.postMessage({
          type: 'graph-update',
          graph: serialized,
        });
      })
    );

    // Listen for theme changes
    this.register(
      vscode.window.onDidChangeActiveColorTheme((theme) => {
        this.postMessage({
          type: 'theme-change',
          theme: this.mapThemeKind(theme.kind),
        });
      })
    );

    // Listen for configuration changes (graph spacing, etc.)
    this.register(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitAtlas.graph')) {
          this.sendGraphSettings();
        }
        if (e.affectsConfiguration('gitAtlas.identityProfiles')) {
          void this.sendIdentities().catch(error => vscode.window.showErrorMessage(`Git Atlas: ${error.message}`));
        }
      })
    );
  }

  /**
   * Read graph layout settings from VS Code configuration and send to webview.
   */
  private sendGraphSettings(): void {
    const config = vscode.workspace.getConfiguration('gitAtlas.graph');
    const nodeSpacing = config.get<number>('nodeSpacing', 360);
    const rankSpacing = config.get<number>('rankSpacing', 60);
    this.postMessage({
      type: 'settings-update',
      settings: { nodeSpacing, rankSpacing },
    });
  }

  private getIdentityProfiles(): GitIdentityProfile[] {
    const profiles = vscode.workspace.getConfiguration('gitAtlas').get<GitIdentityProfile[]>('identityProfiles', []);
    if (!Array.isArray(profiles)) throw new Error('Git identity profiles must be an array.');
    return profiles.map(validateIdentityProfile);
  }

  private async identitySelectionKey(): Promise<string> {
    let root: string;
    try {
      root = await this.gitService.getRepositoryRoot();
    } catch {
      root = vscode.workspace.workspaceFolders?.[0]?.uri.toString() || 'default';
    }
    return `gitIdentity:${root}`;
  }

  private async sendIdentities(): Promise<void> {
    const profiles = this.getIdentityProfiles();
    const selected = this.identityState.get<string>(await this.identitySelectionKey(), '');
    // Profile storage is independent of Git configuration (including an uninitialized repository).
    const configured = await this.gitService.getGitIdentity().catch(() => ({ name: '', email: '' }));
    this.postMessage({
      type: 'identities-update', profiles,
      configured,
      selectedProfileId: profiles.some(profile => profile.id === selected) ? selected : '',
    });
  }

  /**
   * Create or reveal the graph webview panel.
   */
  createOrShow(): void {
    // If we already have a panel, reveal it
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      return;
    }

    // Create new panel
    this.panel = vscode.window.createWebviewPanel(
      'gitAtlas.graphView',
      'Git Atlas Graph',
      vscode.ViewColumn.One,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [
          vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
        ],
      }
    );

    // Set HTML content
    this.panel.webview.html = this.getHtmlForWebview(this.panel.webview);

    // Handle messages from webview
    this.panel.webview.onDidReceiveMessage(
      (message: WebviewToExtensionMessage) => {
        this.handleWebviewMessage(message);
      },
      undefined,
      this.disposables
    );

    // Clean up on dispose
    this.panel.onDidDispose(
      () => {
        this.panel = null;
        this.webviewReady = false;
        this.pendingMessages = [];
      },
      undefined,
      this.disposables
    );

    // Set icon
    this.panel.iconPath = vscode.Uri.joinPath(
      this.extensionUri,
      'resources',
      'icons/main_icon.png'
    );
  }

  /**
   * Focus a specific node in the graph.
   */
  focusNode(nodeId: string): void {
    this.createOrShow();
    this.postMessage({ type: 'node-focus', nodeId });
    // Fetch and send details so the inspector doesn't hang on loading
    void this.handleNodeSelected(nodeId);
  }

  /**
   * Send a message to the webview, queueing if not ready.
   */
  private postMessage(message: ExtensionToWebviewMessage): void {
    if (!this.panel) return;

    if (!this.webviewReady) {
      this.pendingMessages.push(message);
      return;
    }

    void this.panel.webview.postMessage(message);
  }

  /**
   * Handle messages from the webview.
   */
  private async handleWebviewMessage(message: WebviewToExtensionMessage): Promise<void> {
    switch (message.type) {
      case 'layout-error':
        void vscode.window.showErrorMessage(
          'Git Atlas: Unable to lay out graph — ' + message.message,
          'Retry'
        ).then(choice => {
          if (choice === 'Retry' && this.stateEngine.graph) {
            this.postMessage({ type: 'graph-update', graph: this.stateEngine.serializeGraph(this.stateEngine.graph) });
          }
        });
        break;
      case 'ready':
        this.webviewReady = true;
        // Flush pending messages
        for (const pending of this.pendingMessages) {
          if (this.panel) {
            void this.panel.webview.postMessage(pending);
          }
        }
        this.pendingMessages = [];
        // Send current graph
        if (this.stateEngine.graph) {
          const serialized = this.stateEngine.serializeGraph(
            this.stateEngine.graph
          );
          void this.panel?.webview.postMessage({
            type: 'graph-update',
            graph: serialized,
          } satisfies ExtensionToWebviewMessage);
        }
        // Send current theme
        void this.panel?.webview.postMessage({
          type: 'theme-change',
          theme: this.mapThemeKind(vscode.window.activeColorTheme.kind),
        } satisfies ExtensionToWebviewMessage);
        // Send graph layout settings
        this.sendGraphSettings();
        await this.sendIdentities().catch(error => {
          this.postMessage({ type: 'identity-result', success: false, error: error.message });
        });
        break;

      case 'request-identities':
      case 'save-identity':
      case 'delete-identity':
      case 'select-identity':
      case 'set-git-identity': {
        try {
          const profiles = this.getIdentityProfiles();
          const key = await this.identitySelectionKey();
          if (message.type === 'save-identity') {
            const profile = validateIdentityProfile({ ...message.profile, id: message.profile?.id || randomUUID() });
            const updated = [...profiles.filter(item => item.id !== profile.id), profile];
            await vscode.workspace.getConfiguration('gitAtlas').update('identityProfiles', updated, vscode.ConfigurationTarget.Global);
            await this.identityState.update(key, profile.id);
          } else if (message.type === 'delete-identity') {
            if (!profiles.some(profile => profile.id === message.profileId)) throw new Error('Identity profile no longer exists.');
            const choice = await vscode.window.showWarningMessage('Delete this saved Git identity?', { modal: true }, 'Delete');
            if (choice !== 'Delete') break;
            await vscode.workspace.getConfiguration('gitAtlas').update('identityProfiles', profiles.filter(profile => profile.id !== message.profileId), vscode.ConfigurationTarget.Global);
            if (this.identityState.get(key) === message.profileId) await this.identityState.update(key, '');
          } else if (message.type === 'select-identity') {
            if (message.profileId !== '' && !profiles.some(profile => profile.id === message.profileId)) throw new Error('Identity profile no longer exists.');
            await this.identityState.update(key, message.profileId);
          } else if (message.type === 'set-git-identity') {
            const identity = validateGitIdentity(message.identity);
            if (message.scope !== 'local' && message.scope !== 'global') throw new Error('Invalid Git config scope.');
            const choice = await vscode.window.showWarningMessage(
              `Set ${message.scope === 'global' ? 'global' : 'repository'} Git identity to ${identity.name} <${identity.email}>?`,
              { modal: true, detail: message.scope === 'global' ? 'Affects all repositories unless overridden by repository config.' : 'Affects this repository only.' }, 'Apply');
            if (choice !== 'Apply') break;
            await this.gitService.setGitIdentity(identity, message.scope);
          }
          await this.sendIdentities();
          this.postMessage({ type: 'identity-result', success: true,
            message: message.type === 'save-identity' ? 'Profile saved.' : undefined });
        } catch (error) {
          this.postMessage({ type: 'identity-result', success: false, error: error instanceof Error ? error.message : String(error) });
        }
        break;
      }

      case 'node-selected':
        // Fire a command that other parts of the extension can listen to
        void vscode.commands.executeCommand(
          'gitAtlas.nodeSelected',
          message.nodeId
        );
        // Fetch and send details + valid actions for the inspector
        void this.handleNodeSelected(message.nodeId);
        break;

      case 'request-details':
        void this.handleNodeSelected(message.nodeId);
        break;

      case 'refresh':
        void vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.SourceControl,
            title: 'Git Atlas: Fetching...',
          },
          async () => {
            try {
              this.postMessage({ type: 'loading', loading: true });
              await this.gitService.fetch();
              await this.stateEngine.buildGraph();
            } catch (err) {
              console.error('Git Atlas: Fetch failed', err);
              vscode.window.showErrorMessage('Git Atlas: Failed to fetch from remote.');
            } finally {
              this.postMessage({ type: 'loading', loading: false });
            }
          }
        );
        break;

      case 'pull': {
        const pullTitle = message.pullAll
          ? 'Git Atlas: Pulling from all branches...'
          : `Git Atlas: Pulling ${message.branch ? `${message.remote || 'origin'}/${message.branch}` : 'from remote'}...`;

        void vscode.window.withProgress(
          {
            location: vscode.ProgressLocation.Notification,
            title: pullTitle,
          },
          async () => {
            try {
              this.postMessage({ type: 'loading', loading: true });
              await this.gitService.pullWithOptions({
                remote: message.remote,
                branch: message.branch,
                pullAll: message.pullAll,
                rebase: message.rebase,
                autostash: message.autostash,
              });
              await this.stateEngine.buildGraph();
              void vscode.window.showInformationMessage(
                message.pullAll
                  ? 'Git Atlas: Successfully pulled from all branches.'
                  : `Git Atlas: Successfully pulled ${message.branch ? `${message.remote || 'origin'}/${message.branch}` : 'from remote'}.`
              );
            } catch (err: any) {
              console.error('Git Atlas: Pull failed', err);
              const errMsg = err?.message || 'Failed to pull from remote.';
              void vscode.window.showErrorMessage(`Git Atlas: Pull failed — ${errMsg}`);
            } finally {
              this.postMessage({ type: 'loading', loading: false });
            }
          }
        );
        break;
      }

      case 'open-file': {
        const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
        if (workspaceFolder) {
          void vscode.commands.executeCommand(
            'vscode.open',
            vscode.Uri.joinPath(workspaceFolder.uri, message.path)
          );
        }
        break;
      }

      case 'show-diff': {
        if (message.commitHash && message.filePath) {
          const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
          if (workspaceFolder) {
            const parentRef = `${message.commitHash}~1`;
            const shortHash = message.commitHash.substring(0, 7);
            const fileName = message.filePath.split('/').pop() ?? message.filePath;

            // Use our custom gitvis scheme that reads using git show directly
            const leftUri = vscode.Uri.from({
              scheme: 'gitvis',
              path: `/${message.filePath}`, // Path must have a leading slash
              query: JSON.stringify({ filePath: message.filePath, ref: parentRef }),
            });
            const rightUri = vscode.Uri.from({
              scheme: 'gitvis',
              path: `/${message.filePath}`,
              query: JSON.stringify({ filePath: message.filePath, ref: message.commitHash }),
            });

            const title = `${fileName} (${shortHash})`;
            void vscode.commands.executeCommand('vscode.diff', leftUri, rightUri, title);
          }
        }
        break;
      }

      case 'action-requested':
        void (async () => {
          const result = await this.actionExecutor.handleActionRequest(
            message.action,
            message.nodeId,
            (msg) => this.postMessage(msg),
            message.args
          );
          if (result.mergeConflicts) {
            await this.handleNodeSelected('working-directory');
            this.postMessage({ type: 'node-focus', nodeId: 'working-directory' });
          } else {
            await this.handleNodeSelected(message.nodeId);
          }
        })();
        break;

      case 'delete-lost-commits': {
        if (this.deletingLostCommits) break;
        this.deletingLostCommits = true;
        try {
          const hashes = message.hashes === 'all'
            ? [...(await this.gitService.getLostCommits()).keys()]
            : [...new Set(message.hashes)];
          if (!hashes.length) {
            void vscode.window.showInformationMessage('No lost commits to delete.');
            break;
          }
          const summary = hashes.length === 1 ? 'lost commit ' + hashes[0]!.slice(0, 8)
            : (message.hashes === 'all' ? 'all ' : '') + hashes.length + ' lost commits';
          const choice = await vscode.window.showWarningMessage(
            'Delete ' + summary + '?',
            { modal: true, detail: 'This removes matching HEAD reflog entries and can make recovery impossible. Other reflogs and Git objects are left intact.' },
            'Delete'
          );
          if (choice === 'Delete') await this.gitService.deleteLostCommits(hashes);
        } catch (error) {
          void vscode.window.showErrorMessage('Lost commit cleanup failed: ' + String(error));
        } finally {
          this.deletingLostCommits = false;
          await this.stateEngine.buildGraph();
        }
        break;
      }

      case 'toggle-agent-sessions':
        this.stateEngine.setShowAgentSessions(message.enabled);
        void this.stateEngine.buildGraph();
        break;

      case 'toggle-lost-commits':
        this.stateEngine.setShowLostCommits(message.enabled);
        void this.stateEngine.buildGraph();
        break;

      case 'load-more':
        this.stateEngine.loadMore();
        void this.stateEngine.buildGraph();
        break;

      case 'edit-remote-url':
        void (async () => {
          try {
            const remotes = await this.gitService.getRemotes();
            if (remotes.length === 0) {
              void vscode.window.showInformationMessage('No remotes found for this repository.');
              return;
            }

            // Default to 'origin' if it exists, otherwise use the first one
            const targetRemote = remotes.find(r => r.name === 'origin') ?? remotes[0]!;

            const newUrl = await vscode.window.showInputBox({
              prompt: `Edit remote URL for '${targetRemote.name}'`,
              value: targetRemote.fetchUrl,
              ignoreFocusOut: true,
            });

            if (newUrl && newUrl !== targetRemote.fetchUrl) {
              await this.gitService.exec(['remote', 'set-url', targetRemote.name, newUrl]);
              void vscode.window.showInformationMessage(`Remote '${targetRemote.name}' updated successfully.`);
              void this.stateEngine.buildGraph();
            }
          } catch (err: any) {
            void vscode.window.showErrorMessage(`Failed to update remote URL: ${err.message}`);
          }
        })();
        break;

      case 'remove-remote-url':
        void (async () => {
          try {
            const remotes = await this.gitService.getRemotes();
            if (remotes.length === 0) {
              void vscode.window.showInformationMessage('No remotes found to remove.');
              return;
            }
            const targetRemote = remotes.find(r => r.name === 'origin') ?? remotes[0]!;

            const selection = await vscode.window.showWarningMessage(
              `Are you sure you want to remove the remote '${targetRemote.name}'?`,
              { modal: true },
              'Remove Remote'
            );

            if (selection === 'Remove Remote') {
              await this.gitService.exec(['remote', 'remove', targetRemote.name]);
              void vscode.window.showInformationMessage(`Remote '${targetRemote.name}' removed successfully.`);
              void this.stateEngine.buildGraph();
            }
          } catch (err: any) {
            void vscode.window.showErrorMessage(`Failed to remove remote: ${err.message}`);
          }
        })();
        break;

      case 'reword-commit':
        void this.handleRewordCommit(message.hash, message.newMessage);
        break;

      case 'stage-file':
        await this.gitService.stageFile(message.path);
        await this.stateEngine.buildGraph();
        if (this.stateEngine.graph?.nodes.has('working-directory')) {
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'unstage-file':
        await this.gitService.unstageFile(message.path);
        await this.stateEngine.buildGraph();
        if (this.stateEngine.graph?.nodes.has('working-directory')) {
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'stage-all':
        await this.gitService.stageAll();
        await this.stateEngine.buildGraph();
        if (this.stateEngine.graph?.nodes.has('working-directory')) {
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'unstage-all':
        await this.gitService.unstageAll();
        await this.stateEngine.buildGraph();
        if (this.stateEngine.graph?.nodes.has('working-directory')) {
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'discard-all': {
        const choice = await vscode.window.showWarningMessage(
          'Are you sure you want to discard ALL uncommitted changes? This action cannot be undone and will delete uncommitted work.',
          { modal: true },
          'Discard All Changes'
        );
        if (choice === 'Discard All Changes') {
          await this.gitService.discardAll();
          await this.stateEngine.buildGraph();
          if (this.stateEngine.graph?.nodes.has('working-directory')) {
            await this.handleNodeSelected('working-directory');
          }
        }
        break;
      }

      case 'discard-file':
        await this.gitService.discardFile(message.path);
        await this.stateEngine.buildGraph();
        if (this.stateEngine.graph?.nodes.has('working-directory')) {
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'generate-commit-message': {
        const msg = await this.gitService.generateCommitMessage();
        this.postMessage({ type: 'commit-message-generated', message: msg });
        break;
      }

      case 'commit-staged': {
        let committed: boolean;
        try {
          if (typeof message.message !== 'string' || !message.message.trim()) throw new Error('Enter a commit message.');
          const identity = message.profileId ? this.getIdentityProfiles().find(profile => profile.id === message.profileId) : undefined;
          if (message.profileId && !identity) throw new Error('Selected identity no longer exists. Select a different identity.');
          committed = await withActionProgress('Committing staged changes…', async report => {
            const result = await commitStagedWithGuard(this.gitService, message.message, message.date, undefined, identity);
            report('Refreshing repository graph…');
            await this.stateEngine.buildGraph();
            return result;
          });
          this.postMessage({ type: 'commit-result', success: committed });
        } catch (error) {
          const text = error instanceof Error ? error.message : String(error);
          this.postMessage({ type: 'commit-result', success: false, error: text });
          void vscode.window.showErrorMessage(`Git Atlas: ${text}`);
          break;
        }
        if (!committed) {
          return;
        }
        vscode.window.showInformationMessage('Git Atlas: Changes committed successfully.');
        break;
      }

      case 'amend-commit': {
        const graph = this.stateEngine.graph;
        if (!graph || !graph.headHash) break;

        let wasPushed = false;
        try {
          wasPushed = await this.gitService.isCommitPushed(graph.headHash);
        } catch {
          // Ignore
        }

        try {
          await withActionProgress('Amending previous commit…', async report => {
            await this.gitService.amendCommit();
            report('Refreshing repository graph…');
            await this.stateEngine.buildGraph();
            if (this.stateEngine.graph?.nodes.has('working-directory')) {
              await this.handleNodeSelected('working-directory');
            }
          });

          if (wasPushed && graph.currentBranch) {
            const forcePush = 'Force Push (--force-with-lease)';
            const choice = await vscode.window.showWarningMessage(
              `Git Atlas: Staged changes included. The previous commit was already pushed to the remote. ` +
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
          } else {
            vscode.window.showInformationMessage('Git Atlas: Staged changes included with previous commit.');
          }
        } catch (err: any) {
          vscode.window.showErrorMessage(`Git Atlas: Failed to amend commit — ${err.message}`);
        }
        break;
      }

      case 'search-file-in-history': {
        const commits = await this.gitService.searchFileInHistory(message.filePath);
        this.postMessage({ type: 'file-search-results', filePath: message.filePath, commits });
        break;
      }

      case 'purge-file-from-history': {
        const purgeChoice = await vscode.window.showWarningMessage(
          `Are you sure you want to permanently remove "${message.filePath}" from the ENTIRE Git history? This rewrites the commits of every branch and tag, then force-pushes all rewritten branches to their remotes. This action CANNOT be undone.`,
          { modal: true },
          'Purge from History'
        );
        if (purgeChoice === 'Purge from History') {
          this.postMessage({ type: 'file-purge-started', filePath: message.filePath });
          try {
            const result = await withActionProgress(`Purging "${message.filePath}" from history…`, async report => {
              report('Rewriting history and pushing rewritten branches…');
              const result = await this.gitService.purgeFileFromHistory(message.filePath, true);
              report('Refreshing repository graph…');
              await this.stateEngine.buildGraph();
              return result;
            });
            this.postMessage({ type: 'file-purge-result', filePath: message.filePath, success: true, message: result });
            vscode.window.showInformationMessage(`Git Atlas: "${message.filePath}" has been purged from all history.`);
          } catch (err: any) {
            const errMsg = err.message || 'Unknown error during purge';
            this.postMessage({ type: 'file-purge-result', filePath: message.filePath, success: false, message: errMsg });
            vscode.window.showErrorMessage(`Git Atlas: Purge failed — ${errMsg}`);
          }
        } else {
          this.postMessage({ type: 'file-purge-cancelled', filePath: message.filePath });
        }
        break;
      }

      case 'check-mergeability': {
        const result = await this.gitService.checkMergeability(message.ref, message.action);
        this.postMessage({
          type: 'mergeability-result',
          nodeId: message.nodeId,
          ...result,
        });
        break;
      }

      case 'rebase-continue':
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Git: Continuing rebase...' },
          async () => {
            try {
              await this.gitService.rebaseContinue();
              await this.stateEngine.buildGraph();
              const state = this.stateEngine.graph?.state;
              if (state === 'rebasing') {
                vscode.window.showInformationMessage('Git Atlas: Continued to next rebase step.');
                await this.handleNodeSelected('working-directory');
              } else {
                vscode.window.showInformationMessage('Git Atlas: Rebase completed successfully.');
              }
            } catch (err: any) {
              const state = await this.gitService.getRepositoryState();
              if (state === 'rebasing') {
                vscode.window.showWarningMessage('Git Atlas: Rebase paused due to conflicts. Resolve conflicts and try again.');
                await this.stateEngine.buildGraph();
                await this.handleNodeSelected('working-directory');
              } else {
                vscode.window.showErrorMessage(`Git Atlas: Rebase continue failed — ${err.stderr || err.message}`);
              }
            }
          }
        );
        break;

      case 'rebase-skip':
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Git: Skipping rebase commit...' },
          async () => {
            try {
              await this.gitService.rebaseSkip();
              await this.stateEngine.buildGraph();
              const state = this.stateEngine.graph?.state;
              if (state === 'rebasing') {
                vscode.window.showInformationMessage('Git Atlas: Skipped commit, moved to next step.');
                await this.handleNodeSelected('working-directory');
              } else {
                vscode.window.showInformationMessage('Git Atlas: Rebase completed successfully.');
              }
            } catch (err: any) {
              vscode.window.showErrorMessage(`Git Atlas: Rebase skip failed — ${err.stderr || err.message}`);
            }
          }
        );
        break;

      case 'rebase-abort': {
        const choice = await vscode.window.showWarningMessage(
          'Are you sure you want to abort the rebase? All rebased commits will be discarded and the branch will return to its original state.',
          { modal: true },
          'Abort Rebase'
        );
        if (choice === 'Abort Rebase') {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Git: Aborting rebase...' },
            async () => {
              try {
                await this.gitService.rebaseAbort();
                await this.stateEngine.buildGraph();
                vscode.window.showInformationMessage('Git Atlas: Rebase aborted.');
              } catch (err: any) {
                vscode.window.showErrorMessage(`Git Atlas: Failed to abort rebase — ${err.stderr || err.message}`);
              }
            }
          );
        }
        break;
      }

      case 'merge-abort': {
        const choice = await vscode.window.showWarningMessage(
          'Are you sure you want to abort the merge? All merge progress will be discarded and the branch will return to its pre-merge state.',
          { modal: true },
          'Abort Merge'
        );
        if (choice === 'Abort Merge') {
          await vscode.window.withProgress(
            { location: vscode.ProgressLocation.Notification, title: 'Git: Aborting merge...' },
            async () => {
              try {
                await this.gitService.mergeAbort();
                await this.stateEngine.buildGraph();
                vscode.window.showInformationMessage('Git Atlas: Merge aborted.');
              } catch (err: any) {
                vscode.window.showErrorMessage(`Git Atlas: Failed to abort merge — ${err.stderr || err.message}`);
              }
            }
          );
        }
        break;
      }

      case 'merge-continue': {
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Git: Completing merge...' },
          async () => {
            try {
              await this.gitService.mergeContinue();
              await this.stateEngine.buildGraph();
              vscode.window.showInformationMessage('Git Atlas: Merge completed successfully.');
            } catch (err: any) {
              vscode.window.showErrorMessage(`Git Atlas: Failed to complete merge — ${err.stderr || err.message}`);
            }
          }
        );
        break;
      }

      case 'resolve-conflicts': {
        try {
          const conflictedFiles = await this.gitService.getConflictedFiles();
          if (conflictedFiles.length > 0) {
            const workspaceFolder = vscode.workspace.workspaceFolders?.[0];
            if (workspaceFolder) {
              // Open the first conflicted file in the merge editor
              const fileUri = vscode.Uri.joinPath(workspaceFolder.uri, conflictedFiles[0]);
              await vscode.commands.executeCommand('merge-conflict.accept.all-current', fileUri).then(
                () => {},
                () => {} // ignore if command doesn't exist
              );
              // Open the file so the user can see inline conflict markers
              await vscode.commands.executeCommand('vscode.open', fileUri);
              // Also try to open the built-in merge editor if available
              void vscode.commands.executeCommand('git.openMergeEditor', fileUri).then(
                () => {},
                () => {} // ignore if command not available
              );
            }
          } else {
            vscode.window.showInformationMessage('Git Atlas: No conflicted files found. You can continue the merge.');
          }
        } catch (err: any) {
          vscode.window.showErrorMessage(`Git Atlas: Failed to open conflict resolution — ${err.stderr || err.message}`);
        }
        break;
      }

      case 'check-push-status': {
        const result = await this.gitService.checkPushStatus(message.branch);
        this.postMessage({
          type: 'push-status-result',
          nodeId: message.nodeId,
          ...result,
        });
        break;
      }

      case 'get-rebase-commits': {
        const commits = await this.gitService.getRebaseCommits(message.baseRef);
        this.postMessage({
          type: 'rebase-commits-result',
          baseRef: message.baseRef,
          commits,
        });
        break;
      }

      case 'execute-interactive-rebase':
        await vscode.window.withProgress(
          { location: vscode.ProgressLocation.Notification, title: 'Git Atlas: Rebasing interactively...' },
          async () => {
            try {
              this.postMessage({ type: 'loading', loading: true });
              const result = await this.gitService.executeInteractiveRebase(
                message.baseRef,
                message.items,
                message.options
              );
              await this.stateEngine.buildGraph();

              if (result.paused) {
                vscode.window.showWarningMessage(
                  'Git Atlas: Interactive rebase paused. Resolve any conflicts or amendments, then click Continue Rebase.'
                );
                await this.handleNodeSelected('working-directory');
                this.postMessage({
                  type: 'interactive-rebase-result',
                  success: true,
                  paused: true,
                });
              } else if (result.success) {
                vscode.window.showInformationMessage('Git Atlas: Interactive rebase completed successfully.');
                this.postMessage({
                  type: 'interactive-rebase-result',
                  success: true,
                });
              } else {
                vscode.window.showErrorMessage(`Git Atlas: Interactive rebase failed — ${result.error}`);
                this.postMessage({
                  type: 'interactive-rebase-result',
                  success: false,
                  error: result.error,
                });
              }
            } catch (err: any) {
              const errMsg = err.stderr || err.message || 'Unknown error';
              vscode.window.showErrorMessage(`Git Atlas: Interactive rebase failed — ${errMsg}`);
              this.postMessage({
                type: 'interactive-rebase-result',
                success: false,
                error: errMsg,
              });
            } finally {
              this.postMessage({ type: 'loading', loading: false });
            }
          }
        );
        break;

      case 'first-commit':
        void vscode.commands.executeCommand('gitAtlas.firstCommit');
        break;
    }
  }

  /**
   * Handle a node selection from the webview.
   * Fetches full details (diff stats) and computes valid actions,
   * then sends them back to the webview for the Inspector panel.
   */
  private async handleNodeSelected(nodeId: string): Promise<void> {
    const graph = this.stateEngine.graph;
    if (!graph) return;

    const node = graph.nodes.get(nodeId);
    if (!node) return;

    // Build NodeDetails
    const details: NodeDetails = {
      nodeId: node.id,
      kind: node.kind,
      label: node.label,
    };

    // For commit nodes, fetch diff stats and include commit data
    if (node.data.kind === 'commit') {
      const commitData = node.data as CommitNodeData;

      // Fetch diff stats and co-authors in parallel
      const [diffStats, coAuthors] = await Promise.all([
        this.gitService.getDiffStats(commitData.hash),
        this.gitService.getCoAuthors(commitData.hash),
      ]);
      const totalInsertions = diffStats.reduce((sum, f) => sum + f.insertions, 0);
      const totalDeletions = diffStats.reduce((sum, f) => sum + f.deletions, 0);

      const commitDetails: NodeDetails = {
        ...details,
        hash: commitData.hash,
        author: commitData.author,
        authorEmail: commitData.authorEmail,
        ...(coAuthors.length > 0 ? { coAuthors } : {}),
        timestamp: commitData.timestamp,
        message: commitData.message,
        parentHashes: [...commitData.parentHashes],
        branches: [...commitData.branches],
        tags: [...commitData.tags],
        diffStats,
        totalInsertions,
        totalDeletions,
        totalFilesChanged: diffStats.length,
      };

      this.postMessage({
        type: 'node-details',
        nodeId,
        details: commitDetails,
      });
    } else if (node.data.kind === 'working-directory') {
      // Build diff stats from the working directory status
      const wdData = node.data;
      const allFiles = [
        ...wdData.staged.map(f => ({ path: f.path, insertions: 0, deletions: 0, isBinary: false })),
        ...wdData.modified.map(f => ({ path: f.path, insertions: 0, deletions: 0, isBinary: false })),
        ...wdData.untracked.map(p => ({ path: p, insertions: 0, deletions: 0, isBinary: false })),
        ...wdData.conflicted.map(f => ({ path: f.path, insertions: 0, deletions: 0, isBinary: false })),
      ];

      const wdDetails: NodeDetails = {
        ...details,
        message: `${wdData.staged.length} staged, ${wdData.modified.length} modified, ${wdData.untracked.length} untracked, ${wdData.conflicted.length} conflicted`,
        diffStats: allFiles,
        totalFilesChanged: allFiles.length,
        totalInsertions: 0,
        totalDeletions: 0,
        workingDirectoryStatus: {
          staged: wdData.staged,
          modified: wdData.modified,
          untracked: wdData.untracked,
          conflicted: wdData.conflicted,
        },
      };

      this.postMessage({
        type: 'node-details',
        nodeId,
        details: wdDetails,
      });
    } else {
      this.postMessage({
        type: 'node-details',
        nodeId,
        details,
      });
    }

    // Compute and send valid actions
    const actions = getValidActions(nodeId, graph);
    this.postMessage({
      type: 'valid-actions',
      nodeId,
      actions,
    });
  }

  /**
   * Generate the HTML content for the webview.
   * Reads the built React app and injects CSP + VS Code API script.
   */
  private getHtmlForWebview(webview: vscode.Webview): string {
    const distPath = path.join(
      this.extensionUri.fsPath,
      'dist',
      'webview'
    );

    // Read the built index.html
    const indexPath = path.join(distPath, 'index.html');

    // Check if built webview exists
    if (!fs.existsSync(indexPath)) {
      return this.getDevFallbackHtml(webview);
    }

    let html = fs.readFileSync(indexPath, 'utf-8');

    // Convert local resource paths to webview URIs
    const baseUri = webview.asWebviewUri(
      vscode.Uri.file(distPath)
    );

    // Replace relative paths with webview URIs
    html = html.replace(
      /(href|src)="\.?\/?assets\//g,
      `$1="${baseUri}/assets/`
    );

    // Inject CSP
    const nonce = getNonce();
    const csp = [
      `default-src 'none'`,
      `style-src ${webview.cspSource} 'unsafe-inline'`,
      `script-src 'nonce-${nonce}'`,
      `worker-src blob:`,
      `font-src ${webview.cspSource} https://fonts.gstatic.com`,
      `img-src ${webview.cspSource} data:`,
      `connect-src https://fonts.googleapis.com https://fonts.gstatic.com`,
    ].join('; ');

    // Insert CSP meta tag and add nonce to scripts
    html = html.replace(
      '<head>',
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="${csp}">`
    );

    // Add nonce to script tags
    html = html.replace(
      /<script /g,
      `<script nonce="${nonce}" `
    );

    return html;
  }

  /**
   * Fallback HTML when the webview hasn't been built yet.
   */
  private getDevFallbackHtml(_webview: vscode.Webview): string {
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

  /**
   * Map VS Code ThemeKind to our theme type.
   */
  private mapThemeKind(
    kind: vscode.ColorThemeKind
  ): 'dark' | 'light' | 'high-contrast' {
    switch (kind) {
      case vscode.ColorThemeKind.Light:
        return 'light';
      case vscode.ColorThemeKind.HighContrast:
      case vscode.ColorThemeKind.HighContrastLight:
        return 'high-contrast';
      default:
        return 'dark';
    }
  }

  override dispose(): void {
    this.panel?.dispose();
    super.dispose();
  }

  /**
   * Handle a commit message reword request from the webview.
   *
   * After a successful reword, checks if the original commit was pushed
   * to a remote and offers a --force-with-lease push to update the remote.
   */
  private async handleRewordCommit(hash: string, newMessage: string): Promise<void> {
    const graph = this.stateEngine.graph;
    if (!graph) return;

    const isHead = graph.headHash === hash;

    // Check BEFORE rewording whether the commit was pushed
    let wasPushed = false;
    try {
      wasPushed = await this.gitService.isCommitPushed(hash);
    } catch {
      // If check fails, assume not pushed — user can always push manually
    }

    try {
      this.postMessage({ type: 'loading', loading: true });
      await withActionProgress('Updating commit message…', async report => {
        await this.gitService.rewordCommitMessage(hash, newMessage, isHead);
        report('Refreshing repository graph…');
        await this.stateEngine.buildGraph();
      });

      this.postMessage({
        type: 'reword-result',
        success: true,
        hash,
      } as any);

      // If the commit was pushed, offer force-push with lease
      if (wasPushed && graph.currentBranch) {
        const forcePush = 'Force Push (--force-with-lease)';
        const choice = await vscode.window.showWarningMessage(
          `Git Atlas: Commit message updated. This commit was already pushed to the remote. ` +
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
      } else {
        vscode.window.showInformationMessage('Git Atlas: Commit message updated.');
      }
    } catch (err: any) {
      const errorMessage = err.stderr?.trim() || err.message || 'Unknown error';
      this.postMessage({
        type: 'reword-result',
        success: false,
        hash,
        error: errorMessage,
      } as any);

      vscode.window.showErrorMessage(`Git Atlas: Failed to reword commit — ${errorMessage}`);
    } finally {
      this.postMessage({ type: 'loading', loading: false });
    }
  }
}

/**
 * Generate a random nonce for CSP.
 */
function getNonce(): string {
  let text = '';
  const possible =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  for (let i = 0; i < 32; i++) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }
  return text;
}
