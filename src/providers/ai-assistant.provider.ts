import type { ChatRequest, ChatReply, AgentEvent } from '../shared/chat.js';
import * as vscode from 'vscode';
import { webviewHtml } from './webview-html.js';
import { randomUUID } from 'crypto';
import { runAgent } from '../ai/runner.js';
import { boundedHistory } from '../ai/history.js';
import { resolveModel, updateProviderUrl } from '../ai/models.js';
import { agentContext } from '../ai/context.js';
import { prepareGitTool } from '../ai/git-tools.js';
import { cancellable, checkCancelled } from '../utils/cancellation.js';
import type { ChatMessage, ModelAdapter } from '../ai/types.js';
import { RepositoryStateEngine } from '../engine/state-engine.js';
import { GithubIntegrationEngine } from '../engine/github-integration.js';
import { DisposableBase } from '../utils/disposable.js';
import type { GitService } from '../services/git.service.js';

export class AiAssistantProvider
  extends DisposableBase
  implements vscode.WebviewViewProvider {
  public static readonly viewType = 'gitAtlas.aiAssistant';

  private view: vscode.WebviewView | null = null;
  private chatHistory: ChatMessage[] = [];
  private activeRun: { id: string; controller: AbortController } | null = null;
  private chatGeneration = 0;
  private selectedVscodeLmModelId: string | null = null;

  constructor(
    private readonly extensionUri: vscode.Uri,
    private readonly stateEngine: RepositoryStateEngine,
    private readonly githubIntegration: GithubIntegrationEngine,
    private readonly gitService: GitService
  ) {
    super();

    this.register(vscode.workspace.onDidChangeConfiguration(async event => {
      if (event.affectsConfiguration('gitAtlas.ai.provider')) await updateProviderUrl();
      if (this.view && (event.affectsConfiguration('gitAtlas.ai.provider') || event.affectsConfiguration('gitAtlas.ai.model'))) {
        await this.sendModelInfo();
      }
    }));
  }

  resolveWebviewView(
    webviewView: vscode.WebviewView,
    _context: vscode.WebviewViewResolveContext,
    _token: vscode.CancellationToken
  ): void {
    this.view = webviewView;

    webviewView.webview.options = {
      enableScripts: true,
      localResourceRoots: [
        vscode.Uri.joinPath(this.extensionUri, 'dist', 'webview'),
      ],
    };

    webviewView.webview.html = webviewHtml(this.extensionUri, webviewView.webview, 'ai');

    webviewView.webview.onDidReceiveMessage(
      async (message: ChatRequest) => {
        if (!message || typeof message.type !== 'string') return;
        switch (message.type) {
          case 'ready':
            this.sendModelInfo();
            break;
          case 'chat-request':
            await this.handleChatRequest(message.text, message.runId);
            break;
          case 'clear-chat':
            if (message.runId && this.activeRun && message.runId !== this.activeRun.id) break;
            this.chatGeneration++;
            this.activeRun?.controller.abort();
            this.chatHistory = [];
            break;
          case 'cancel-chat':
            if (!message.runId || message.runId === this.activeRun?.id) this.activeRun?.controller.abort();
            break;
          case 'open-settings':
            void vscode.commands.executeCommand(
              'workbench.action.openSettings',
              'gitAtlas.ai'
            );
            break;
          case 'select-model':
            this.selectedVscodeLmModelId = message.modelId;
            this.sendModelInfo();
            break;
        }
      },
      undefined,
      this.disposables
    );
  }

  private async handleChatRequest(userMessage: unknown, requestedId?: unknown): Promise<void> {
    if (!this.view) return;
    const runId = typeof requestedId === 'string' && requestedId.trim() && requestedId.length <= 200 ? requestedId : randomUUID();
    if (this.activeRun) {
      if (this.activeRun.id === runId) return;
      this.postToWebview({ type: 'chat-request-rejected', runId, error: 'Another agent run is still active.' });
      this.postToWebview({ type: 'run-completed', runId, status: 'rejected' });
      return;
    }
    if (typeof userMessage !== 'string' || !userMessage.trim() || userMessage.length > 8000) {
      this.postToWebview({ type: 'chat-error', runId, error: 'Enter a message of 1-8000 characters.' });
      this.postToWebview({ type: 'run-completed', runId, status: 'failed' });
      return;
    }
    const controller = new AbortController();
    this.activeRun = { id: runId, controller };
    const generation = this.chatGeneration;
    const emit = (event: AgentEvent) => {
      if (generation === this.chatGeneration) this.postToWebview({ ...event, runId });
    };
    let messages: ChatMessage[] = [];
    let status: string = 'failed';
    try {
      await cancellable(this.stateEngine.buildGraph(), controller.signal);
      const adapter = await cancellable(this.createAdapter(), controller.signal);
      checkCancelled(controller.signal);
      messages = [
        { role: 'system', content: agentContext(this.stateEngine.graph, this.githubIntegration.context) },
        ...boundedHistory(this.chatHistory),
        { role: 'user', content: userMessage.trim() },
      ];
      status = await runAgent({ messages, adapter, signal: controller.signal, emit,
        prepare: (name, args) => prepareGitTool(this.gitService, name, args, controller.signal),
        approve: async (name, args, dangerous) => {
          const details = Object.entries(args).map(([key, value]) => key + ': ' + JSON.stringify(value)).join('\n');
          const choice = await vscode.window.showInformationMessage(
            'Git Atlas AI wants to execute: ' + name,
            { modal: true, detail: (dangerous ? 'WARNING: This action rewrites history, deletes data, or publishes changes.\n\n' : '') + details },
            'Execute Action', 'Deny'
          );
          return choice === 'Execute Action';
        },
        refresh: async () => { await this.stateEngine.buildGraph(); return agentContext(this.stateEngine.graph, this.githubIntegration.context); },
      });
      if (status === 'limited' || status === 'denied') {
        const content = status === 'limited'
          ? 'Execution limit reached. Completed tool results are shown above; remaining work was stopped. Send a new request to continue.'
          : 'Action denied. The remaining actions were skipped.';
        messages.push({ role: 'assistant', content });
        emit({ type: 'chat-response-new' });
        emit({ type: 'chat-response-chunk', chunk: content, done: false });
        emit({ type: 'chat-response-chunk', chunk: '', done: true });
      }
    } catch (error) {
      status = controller.signal.aborted ? 'cancelled' : 'failed';
      emit({ type: 'chat-error', error: controller.signal.aborted
        ? 'Run stopped. Any Git command already in progress was allowed to finish; no further actions will run.'
        : error instanceof Error ? error.message : String(error) });
    } finally {
      if (generation === this.chatGeneration && messages.length) this.chatHistory = boundedHistory(messages);
      this.activeRun = null;
      this.postToWebview({ type: 'run-completed', runId, status });
    }
  }

  private async createAdapter(): Promise<ModelAdapter> {
    return (await resolveModel(this.selectedVscodeLmModelId)).adapter();
  }

  private async sendModelInfo(): Promise<void> {
    const { info } = await resolveModel(this.selectedVscodeLmModelId);
    if (info.availableModels.length) this.selectedVscodeLmModelId = info.selectedModelId;
    this.postToWebview({ type: 'model-info', ...info });
  }

  override dispose(): void {
    this.chatGeneration++;
    this.activeRun?.controller.abort();
    super.dispose();
  }

  private postToWebview(message: ChatReply): void {
    this.view?.webview.postMessage(message);
  }
}
