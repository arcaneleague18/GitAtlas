import * as vscode from 'vscode';
import type { GithubService } from '../services/github.service.js';
import type { RepositoryStateEngine } from './state-engine.js';
import { DisposableBase } from '../utils/disposable.js';
import type { GitHubContext } from './types.js';

const REFRESH_MS = 60_000;

function emptyContext(): GitHubContext {
  return { pullRequests: {}, issues: [], commitStatuses: {} };
}

export class GithubIntegrationEngine extends DisposableBase {
  private readonly _onDidChangeContext = new vscode.EventEmitter<GitHubContext>();
  readonly onDidChangeContext = this._onDidChangeContext.event;
  private currentContext = emptyContext();
  private authPrompted = false;
  private updating = false;
  private lastUpdate = 0;

  constructor(
    private readonly githubService: GithubService,
    private readonly stateEngine: RepositoryStateEngine
  ) {
    super();
    this.register(this._onDidChangeContext);
    this.register(
      this.stateEngine.onDidChangeGraph(() => this.updateGithubContext())
    );
    // Unchanged local snapshots no longer emit graph events. Keep remote CI,
    // PRs and issues fresh independently of local repository activity.
    const timer = setInterval(() => void this.updateGithubContext(), REFRESH_MS);
    this.register({ dispose: () => clearInterval(timer) });
  }

  private async updateGithubContext() {
    if (this.updating || Date.now() - this.lastUpdate < REFRESH_MS) return;
    this.updating = true;
    this.lastUpdate = Date.now();
    try {
      this.currentContext = await this.fetchGithubContext();
      this._onDidChangeContext.fire(this.currentContext);
    } catch (err) {
      console.error('[GithubIntegrationEngine] Failed to update context', err);
    } finally {
      this.updating = false;
    }
  }

  private async fetchGithubContext(): Promise<GitHubContext> {
    const shouldPrompt = !this.authPrompted;
    this.authPrompted = true;
    if (!await this.githubService.initialize(shouldPrompt)) return emptyContext();
    const graph = this.stateEngine.graph;
    if (!graph) return emptyContext();

    const [issues, prs] = await Promise.all([
      this.githubService.getIssues(),
      this.githubService.getPullRequests(),
    ]);
    const pullRequests = Object.fromEntries(prs.map(pr => [pr.headBranch, pr]));

    // Limit API requests to HEAD and branch tips with open pull requests.
    const hashes = new Set<string>();
    if (graph.headHash) hashes.add(graph.headHash);
    for (const edge of graph.edges) {
      if (edge.kind !== 'branch-tip') continue;
      const node = graph.nodes.get(edge.source);
      if (!node) continue;
      const branch = node.kind === 'remote-branch' ? node.label.replace(/^[^/]+\//, '') : node.label;
      if (Object.hasOwn(pullRequests, branch)) hashes.add(edge.target);
    }

    const commitStatuses: GitHubContext['commitStatuses'] = {};
    for (const hash of hashes) {
      const status = await this.githubService.getCommitStatus(hash);
      if (status) commitStatuses[hash] = status;
    }
    return { issues, pullRequests, commitStatuses };
  }

  public get context(): GitHubContext {
    return this.currentContext;
  }
}
