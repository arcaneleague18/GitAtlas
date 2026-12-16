import * as vscode from 'vscode';
import * as path from 'path';
import { commitStagedWithGuard } from './engine/commit-guard.js';
import { GitService } from './services/git.service.js';
import { RepositoryStateEngine } from './engine/state-engine.js';
import { SidebarProvider } from './providers/sidebar.provider.js';
import { GraphPanelProvider } from './providers/graph-panel.provider.js';
import { ActionExecutor } from './engine/action-executor.js';
import { GithubService } from './services/github.service.js';
import { GithubIntegrationEngine } from './engine/github-integration.js';
import { AiAssistantProvider } from './providers/ai-assistant.provider.js';
import { GitContentProvider } from './providers/git-content.provider.js';
import { debounce } from './utils/disposable.js';

const REFRESH_INTERVAL = 5000;
const FS_DEBOUNCE = 1000;

export async function activate(
  context: vscode.ExtensionContext
): Promise<void> {
  const workspaceRoot = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
  if (!workspaceRoot) {
    registerPlaceholderSidebar(context);
    return;
  }

  const outputChannel = vscode.window.createOutputChannel('Git Atlas');
  context.subscriptions.push(outputChannel);

  const gitService = new GitService(workspaceRoot, outputChannel);
  try {
    await gitService.initialize();
  } catch (err) {
    vscode.window.showErrorMessage(
      `Git Atlas: ${err instanceof Error ? err.message : 'Failed to initialize Git'}`
    );
    registerPlaceholderSidebar(context);
    return;
  }

  context.subscriptions.push(vscode.workspace.registerTextDocumentContentProvider(
    GitContentProvider.scheme, new GitContentProvider(gitService)
  ));

  context.subscriptions.push(
    vscode.commands.registerCommand('gitAtlas.initRepository', async () => {
      try {
        await gitService.initRepository();
        vscode.window.showInformationMessage('Git Atlas: Repository initialized!');
        // Reload the window so the extension re-activates with the new .git directory
        await vscode.commands.executeCommand('workbench.action.reloadWindow');
      } catch (err) {
        vscode.window.showErrorMessage(
          `Git Atlas: Failed to initialize repository — ${err instanceof Error ? err.message : err}`
        );
      }
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitAtlas.publishToGitHub', async () => {
      try {
        const head = await gitService.getHead();
        if (head.branch && head.branch !== 'main') {
          await gitService.exec(['branch', '-m', 'main']);
        }
      } catch (err) {
        outputChannel.appendLine('Could not rename branch before publishing: ' + String(err));
      }
      try {
        await vscode.commands.executeCommand('git.publish');
      } catch {
        vscode.window.showErrorMessage(
          'Git Atlas: Could not publish to GitHub. Make sure the Git extension is enabled.'
        );
      }
    })
  );

  const isRepo = await gitService.isGitRepository();
  if (!isRepo) {
    registerPlaceholderSidebar(context);
    return;
  }

  const stateEngine = new RepositoryStateEngine(gitService);
  context.subscriptions.push(stateEngine);

  const actionExecutor = new ActionExecutor(gitService, stateEngine, outputChannel);

  const githubService = new GithubService(gitService, outputChannel);
  const githubIntegration = new GithubIntegrationEngine(githubService, stateEngine);
  context.subscriptions.push(githubIntegration);

  const sidebarProvider = new SidebarProvider(stateEngine, githubIntegration);
  context.subscriptions.push(sidebarProvider);

  const treeView = vscode.window.createTreeView('gitAtlas.sidebar', {
    treeDataProvider: sidebarProvider,
    showCollapseAll: true,
  });
  
  const repoRoot = await gitService.getRepositoryRoot();
  if (repoRoot) {
    treeView.title = path.basename(repoRoot);
    context.subscriptions.push(GitContentProvider.registerBlame(gitService, repoRoot));
  }
  
  context.subscriptions.push(treeView);

  const graphPanel = new GraphPanelProvider(
    context.extensionUri,
    stateEngine,
    gitService,
    actionExecutor,
    context.workspaceState,
    githubIntegration
  );
  context.subscriptions.push(graphPanel);

  const aiAssistant = new AiAssistantProvider(
    context.extensionUri,
    stateEngine,
    githubIntegration,
    gitService
  );
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(
      AiAssistantProvider.viewType,
      aiAssistant,
      { webviewOptions: { retainContextWhenHidden: true } }
    )
  );
  context.subscriptions.push(aiAssistant);

  context.subscriptions.push(
    vscode.commands.registerCommand('gitAtlas.openGraph', () => {
      graphPanel.createOrShow();
    })
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitAtlas.refresh', () => graphPanel.refresh())
  );

  context.subscriptions.push(
    vscode.commands.registerCommand(
      'gitAtlas.selectNode',
      (nodeId: string) => {
        graphPanel.focusNode(nodeId);
      }
    )
  );

  context.subscriptions.push(
    vscode.commands.registerCommand('gitAtlas.firstCommit', async () => {
      const message = await vscode.window.showInputBox({
        prompt: 'Enter your first commit message',
        placeHolder: 'Initial commit',
        value: 'Initial commit',
      });
      if (!message) return; // user cancelled

      try {
        await gitService.stageAll();
        if (!await commitStagedWithGuard(gitService, message)) return;
        vscode.window.showInformationMessage(`Git Atlas: First commit created!`);
        await stateEngine.buildGraph();
      } catch (err) {
        vscode.window.showErrorMessage(
          `Git Atlas: Failed to create commit — ${err instanceof Error ? err.message : err}`
        );
      }
    })
  );

  try {
    await stateEngine.buildGraph();
  } catch (err) {
    console.error('Git Atlas: Failed to build initial graph', err);
  }

  // Eagerly request language model access so first-time users see the
  // Copilot permission prompt immediately instead of on first AI chat use.
  void vscode.lm?.selectChatModels().then(undefined, error => outputChannel.appendLine(String(error)));

  const refresh = async () => {
    try {
      await stateEngine.buildGraph();
    } catch (error) {
      outputChannel.appendLine('Git Atlas: Auto-refresh failed ' + String(error));
    }
  };
  const scheduleRefresh = debounce(refresh, FS_DEBOUNCE);
  const handleChange = (uri: vscode.Uri) => {
    // Reading the index can create temporary Git lock files.
    if (!uri.fsPath.endsWith('index.lock')) scheduleRefresh();
  };
  context.subscriptions.push(scheduleRefresh);
  for (const pattern of ['.git/**', '**/*']) {
    const watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(workspaceRoot, pattern));
    watcher.onDidChange(handleChange);
    watcher.onDidCreate(handleChange);
    watcher.onDidDelete(handleChange);
    context.subscriptions.push(watcher);
  }

  // Watchers can miss updates to Git metadata outside the workspace in linked worktrees.
  const interval = setInterval(refresh, REFRESH_INTERVAL);
  context.subscriptions.push({ dispose: () => clearInterval(interval) });
  console.log('Git Atlas activated');
}

function registerPlaceholderSidebar(
  context: vscode.ExtensionContext
): void {
  const placeholder: vscode.TreeDataProvider<vscode.TreeItem> = {
    getTreeItem: (element) => element,
    getChildren: () => {
      const initItem = new vscode.TreeItem(
        'Initialize Repository',
        vscode.TreeItemCollapsibleState.None
      );
      initItem.iconPath = new vscode.ThemeIcon('add');
      initItem.command = {
        command: 'gitAtlas.initRepository',
        title: 'Initialize Repository',
      };
      initItem.tooltip = 'Create a new Git repository in this folder';

      return [initItem];
    },
  };

  context.subscriptions.push(
    vscode.window.createTreeView('gitAtlas.sidebar', {
      treeDataProvider: placeholder,
    })
  );

}
