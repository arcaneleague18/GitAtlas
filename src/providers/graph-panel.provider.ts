import * as vscode from 'vscode';
import { webviewHtml } from './webview-html.js';
import { advanceOperation, updateRemote, updateWorkingTree } from './repository-actions.js';
import { openConflictEditor } from '../utils/conflicts.js';
import { GitContentProvider } from './git-content.provider.js';
import { nodeDetails } from './node-details.js';
import { IdentityProfiles } from './identity-profiles.js';
import type { GithubIntegrationEngine } from '../engine/github-integration.js';
import type { RepositoryStateEngine } from '../engine/state-engine.js';
import { getValidActions } from '../engine/action-engine.js';
import { commitStagedWithGuard } from '../engine/commit-guard.js';
import { DisposableBase } from '../utils/disposable.js';
import { withActionProgress, offerForcePush } from '../utils/action-progress.js';
import { generateCommitMessage } from '../services/commit-message.js';
import type { GitService } from '../services/git.service.js';
import type { ActionExecutor } from '../engine/action-executor.js';
import type {
  ExtensionToWebviewMessage,
  WebviewToExtensionMessage,
} from '../engine/types.js';

export class GraphPanelProvider extends DisposableBase {
  private readonly identities: IdentityProfiles;
  private panel: vscode.WebviewPanel | null = null;
  private deletingLostCommits = false;
  private webviewReady = false;
  private pendingMessages: ExtensionToWebviewMessage[] = [];

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly stateEngine: RepositoryStateEngine,
    private readonly gitService: GitService,
    private readonly actionExecutor: ActionExecutor,
    identityState: vscode.Memento,
    private readonly github: GithubIntegrationEngine,
  ) {
    super();
    this.identities = new IdentityProfiles(gitService, identityState, message => this.postMessage(message));

    this.register(stateEngine.onDidChangeGraph(() => this.sendGraph()));
    this.register(github.onDidChangeContext(context => this.postMessage({ type: 'github-context', context })));

    this.register(
      vscode.window.onDidChangeActiveColorTheme((theme) => {
        this.postMessage({
          type: 'theme-change',
          theme: this.mapThemeKind(theme.kind),
        });
      })
    );

    this.register(
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration('gitAtlas.graph')) {
          this.sendGraphSettings();
        }
        if (e.affectsConfiguration('gitAtlas.identityProfiles')) {
          void this.identities.send().catch(error => vscode.window.showErrorMessage(`Git Atlas: ${error.message}`));
        }
      })
    );
  }

  private sendGraph(): void {
    const graph = this.stateEngine.graph;
    if (graph) this.postMessage({
      type: 'graph-update',
      graph: { ...this.stateEngine.serializeGraph(graph), history: this.actionExecutor.history.available },
    });
  }

  private sendGraphSettings(): void {
    const config = vscode.workspace.getConfiguration('gitAtlas.graph');
    const nodeSpacing = config.get<number>('nodeSpacing', 360);
    const rankSpacing = config.get<number>('rankSpacing', 60);
    this.postMessage({
      type: 'settings-update',
      settings: { nodeSpacing, rankSpacing },
    });
  }

  createOrShow(): void {
    if (this.panel) {
      this.panel.reveal(vscode.ViewColumn.One);
      return;
    }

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

    this.panel.webview.html = webviewHtml(this.extensionUri, this.panel.webview, 'graph');

    this.panel.webview.onDidReceiveMessage(
      (message: WebviewToExtensionMessage) => {
        void this.handleWebviewMessage(message).catch(error => vscode.window.showErrorMessage('Git Atlas: ' + String(error)));
      },
      undefined,
      this.disposables
    );

    this.panel.onDidDispose(
      () => {
        this.panel = null;
        this.webviewReady = false;
        this.pendingMessages = [];
      },
      undefined,
      this.disposables
    );

    this.panel.iconPath = vscode.Uri.joinPath(
      this.extensionUri,
      'resources',
      'icons/main_icon.png'
    );
  }

  focusNode(nodeId: string): void {
    this.createOrShow();
    void this.selectInGraph(nodeId);
  }

  private async selectInGraph(nodeId: string): Promise<void> {
    // The webview drops details for nodes other than the current selection.
    this.postMessage({ type: 'node-focus', nodeId });
    await this.handleNodeSelected(nodeId);
  }

  private postMessage(message: ExtensionToWebviewMessage): void {
    if (!this.panel) return;

    if (!this.webviewReady) {
      // Snapshots are read on ready. Only queue events that cannot be reconstructed.
      if (!['graph-update', 'github-context', 'settings-update', 'theme-change'].includes(message.type)) {
        this.pendingMessages.push(message);
      }
      return;
    }

    void this.panel.webview.postMessage(message);
  }

  async refresh(): Promise<void> {
    await this.withLoading(async () => {
      await vscode.window.withProgress(
        { location: vscode.ProgressLocation.SourceControl, title: 'Git Atlas: Fetching...' },
        async () => {
          try {
            await this.gitService.fetch();
            await this.stateEngine.buildGraph();
            void vscode.window.showInformationMessage('Git Atlas: Refreshed');
          } catch (err) {
            console.error('Git Atlas: Fetch failed', err);
            void vscode.window.showErrorMessage('Git Atlas: Failed to fetch from remote.');
          }
        }
      );
    });
  }

  private async withLoading(task: () => Promise<void>): Promise<void> {
    this.postMessage({ type: 'loading', loading: true });
    try {
      await task();
    } finally {
      this.postMessage({ type: 'loading', loading: false });
    }
  }

  private async handleWebviewMessage(message: WebviewToExtensionMessage): Promise<void> {
    switch (message.type) {
      case 'layout-error':
        void vscode.window.showErrorMessage(
          'Git Atlas: Unable to lay out graph — ' + message.message,
          'Retry'
        ).then(choice => {
          if (choice === 'Retry') this.sendGraph();
        });
        break;
      case 'ready':
        this.webviewReady = true;
        this.sendGraph();
        this.postMessage({ type: 'github-context', context: this.github.context });
        this.postMessage({ type: 'theme-change', theme: this.mapThemeKind(vscode.window.activeColorTheme.kind) });
        for (const pending of this.pendingMessages) this.postMessage(pending);
        this.pendingMessages = [];
        this.sendGraphSettings();
        await this.identities.send().catch(error => {
          this.postMessage({ type: 'identity-result', success: false, error: error.message });
        });
        break;

      case 'request-identities':
      case 'save-identity':
      case 'delete-identity':
      case 'select-identity':
      case 'set-git-identity':
        await this.identities.handle(message);
        break;

      case 'node-selected':
        await this.handleNodeSelected(message.nodeId);
        break;

      case 'restore-action':
        try {
          if (!Number.isSafeInteger(message.revision)) throw new Error('Invalid history revision.');
          await this.actionExecutor.history.restore(message.direction, message.revision);
        } finally {
          await this.stateEngine.buildGraph();
        }
        break;

      case 'refresh':
        await this.refresh();
        break;

      case 'pull': {
        const target = message.pullAll ? 'from all branches'
          : message.branch ? (message.remote || 'origin') + '/' + message.branch : 'from remote';
        await this.withLoading(async () => {
          await withActionProgress('Pulling ' + target + '…', async () => {
            await this.actionExecutor.history.run('pull', () => this.gitService.pullWithOptions(message));
            await this.stateEngine.buildGraph();
          });
          void vscode.window.showInformationMessage('Git Atlas: Successfully pulled ' + target + '.');
        });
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

      case 'show-blame':
        if (typeof message.filePath === 'string' && typeof message.commitHash === 'string' &&
            /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(message.commitHash)) {
          const { filePath, commitHash } = message;
          let ref = commitHash;
          try {
            await this.gitService.exec(['cat-file', '-e', ref + ':' + filePath]);
          } catch {
            ref += '~1';
            await this.gitService.exec(['cat-file', '-e', ref + ':' + filePath]);
            void vscode.window.showInformationMessage('Git Atlas is showing blame before the file was deleted.');
          }
          const editor = await vscode.window.showTextDocument(GitContentProvider.revision(ref, filePath));
          if (editor === vscode.window.activeTextEditor) await vscode.commands.executeCommand('gitAtlas.toggleBlame');
        }
        break;

      case 'show-diff':
        if (message.commitHash && message.filePath) {
          await GitContentProvider.showDiff(message.commitHash, message.filePath);
        }
        break;

      case 'action-requested': {
        const result = await this.actionExecutor.handleActionRequest(
          message.action, message.nodeId, msg => this.postMessage(msg), message.args
        );
        if (result.mergeConflicts) {
          await this.selectInGraph('working-directory');
        } else {
          await this.handleNodeSelected(message.nodeId);
        }
        break;
      }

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
          if (choice === 'Delete') await this.actionExecutor.history.run('cleanup', () => this.gitService.deleteLostCommits(hashes));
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
        await this.stateEngine.buildGraph();
        break;

      case 'toggle-lost-commits':
        this.stateEngine.setShowLostCommits(message.enabled);
        await this.stateEngine.buildGraph();
        break;

      case 'load-more':
        this.stateEngine.loadMore();
        await this.stateEngine.buildGraph();
        break;

      case 'edit-remote-url':
      case 'remove-remote-url':
        if (await updateRemote(this.gitService, message.type)) await this.stateEngine.buildGraph();
        break;

      case 'reword-commit':
      case 'amend-commit':
        await this.rewriteCommit(message);
        break;

      case 'stage-file':
      case 'unstage-file':
      case 'stage-all':
      case 'unstage-all':
      case 'discard-file':
      case 'discard-all':
        if (await this.actionExecutor.history.run(message.type, () => updateWorkingTree(this.gitService, message))) {
          await this.stateEngine.buildGraph();
          await this.handleNodeSelected('working-directory');
        }
        break;

      case 'generate-commit-message': {
        const msg = await generateCommitMessage(this.gitService);
        this.postMessage({ type: 'commit-message-generated', message: msg });
        break;
      }

      case 'commit-staged': {
        let committed: boolean;
        try {
          if (typeof message.message !== 'string' || !message.message.trim()) throw new Error('Enter a commit message.');
          const identity = this.identities.resolve(message.profileId);
          committed = await withActionProgress('Committing staged changes…', async report => {
            const result = await this.actionExecutor.history.run('commit', () =>
              commitStagedWithGuard(this.gitService, message.message, { date: message.date, identity }));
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
              const result = await this.actionExecutor.history.run('purge', () => this.gitService.purgeFileFromHistory(message.filePath, true));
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

      case 'inspect-conflict': {
        const { ours, preview } = await this.gitService.inspectConflict(message.ref, message.filePath, message.headHash);
        const uri = (blob?: string) => vscode.Uri.from({
          scheme: GitContentProvider.scheme, path: '/' + message.filePath,
          query: JSON.stringify({ blob: blob ?? null }),
        });
        await vscode.commands.executeCommand('vscode.diff', uri(ours), uri(preview),
          message.filePath + ' — Current ↔ Predicted conflict (base included)', { preview: true });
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
      case 'rebase-skip':
      case 'rebase-abort':
      case 'merge-abort':
      case 'merge-continue':
        await advanceOperation(this.gitService, this.stateEngine, message.type, () => this.selectInGraph('working-directory'));
        break;

      case 'resolve-conflicts': {
        try {
          await openConflictEditor(this.gitService);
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
        const commits = await this.gitService.getRebaseCommits(message.baseRef, message.includeBase);
        this.postMessage({
          type: 'rebase-commits-result',
          baseRef: message.baseRef,
          commits,
        });
        break;
      }

      case 'execute-interactive-rebase': {
        // The modal owns its busy state and must stay mounted to receive errors.
        const result = await withActionProgress('Rebasing interactively…', async report => {
          const outcome = await this.actionExecutor.history.run('interactive rebase', () =>
            this.gitService.executeInteractiveRebase(message.baseRef, message.items, message.options));
          report('Refreshing repository graph…');
          await this.stateEngine.buildGraph();
          return outcome;
        }).catch(error => ({
          success: false, paused: false, error: error instanceof Error ? error.message : String(error),
        }));
        this.postMessage({ type: 'interactive-rebase-result', ...result });
        if (result.paused) {
          void vscode.window.showWarningMessage(
            'Git Atlas: Interactive rebase paused. Resolve any conflicts or amendments, then click Continue Rebase.'
          );
          await this.selectInGraph('working-directory');
        } else if (result.success) {
          void vscode.window.showInformationMessage('Git Atlas: Interactive rebase completed successfully.');
        } else {
          void vscode.window.showErrorMessage(`Git Atlas: Interactive rebase failed — ${result.error}`);
        }
        break;
      }

    }
  }

  private async handleNodeSelected(nodeId: string): Promise<void> {
    const graph = this.stateEngine.graph;
    if (!graph) return;

    const node = graph.nodes.get(nodeId);
    if (!node) return;

    const details = await nodeDetails(this.gitService, node);
    this.postMessage({ type: 'node-details', nodeId, details });
    this.postMessage({ type: 'valid-actions', nodeId, actions: getValidActions(nodeId, graph) });
  }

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

  private async rewriteCommit(
    message: Extract<WebviewToExtensionMessage, { type: 'amend-commit' | 'reword-commit' }>
  ): Promise<void> {
    const graph = this.stateEngine.graph;
    if (!graph?.headHash) return;

    const reword = message.type === 'reword-commit';
    const hash = reword ? message.hash : graph.headHash;
    const wasPushed = await this.gitService.isCommitPushed(hash).catch(() => false);
    if (reword) this.postMessage({ type: 'loading', loading: true });
    try {
      await withActionProgress(reword ? 'Updating commit message…' : 'Amending previous commit…', async report => {
        if (reword) await this.actionExecutor.history.run('reword', () =>
          this.gitService.rewordCommitMessage(hash, message.newMessage, hash === graph.headHash));
        else await this.actionExecutor.history.run('amend', () => this.gitService.amendCommit());
        report('Refreshing repository graph…');
        await this.stateEngine.buildGraph();
        if (!reword) await this.handleNodeSelected('working-directory');
      });
      const success = reword ? 'Commit message updated.' : 'Staged changes included with previous commit.';
      if (wasPushed && graph.currentBranch) {
        await offerForcePush(this.gitService, this.stateEngine, graph.currentBranch,
          `Git Atlas: ${success} This commit was already pushed to the remote. ` +
          `You need to force-push to update the remote branch "${graph.currentBranch}".`);
      } else {
        void vscode.window.showInformationMessage('Git Atlas: ' + success);
      }
    } catch (err: any) {
      const error = err.stderr?.trim() || err.message || 'Unknown error';
      void vscode.window.showErrorMessage(`Git Atlas: Failed to ${reword ? 'reword' : 'amend'} commit — ${error}`);
    } finally {
      if (reword) this.postMessage({ type: 'loading', loading: false });
    }
  }
}
