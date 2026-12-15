import * as vscode from 'vscode';
import type { GitService } from '../services/git.service.js';
import { DisposableBase } from '../utils/disposable.js';
import type { RepositoryGraph, SerializedGraph } from './types.js';
import { createRepositoryGraph } from './repository-graph.js';

const PAGE_SIZE = 500;
const MAX_COMMITS = 10000;

export class RepositoryStateEngine extends DisposableBase {
  private readonly _onDidChangeGraph = new vscode.EventEmitter<RepositoryGraph>();
  readonly onDidChangeGraph = this._onDidChangeGraph.event;

  private _graph: RepositoryGraph | null = null;
  private _showLostCommits = false;
  private _currentMaxCount: number;
  private _showAgentSessions = false;

  constructor(private readonly gitService: GitService) {
    super();
    this.register(this._onDidChangeGraph);
    const config = vscode.workspace.getConfiguration('gitAtlas');
    this._currentMaxCount = config.get<number>('maxCommits', PAGE_SIZE);
    this._showLostCommits = config.get<boolean>('showLostCommits', false);
  }

  get graph(): RepositoryGraph | null {
    return this._graph;
  }

  setShowLostCommits(enabled: boolean): void {
    this._showLostCommits = enabled;
  }

  setShowAgentSessions(enabled: boolean): void {
    this._showAgentSessions = enabled;
  }

  loadMore(): void {
    this._currentMaxCount = Math.min(MAX_COMMITS, this._currentMaxCount + PAGE_SIZE);
  }

  private activeBuild: Promise<RepositoryGraph> | null = null;
  private pendingBuild: Promise<RepositoryGraph> | null = null;
  private graphFingerprint = '';

  buildGraph(): Promise<RepositoryGraph> {
    if (this.activeBuild) {
      if (!this.pendingBuild) {
        this.pendingBuild = this.activeBuild.catch(() => undefined).then(() => {
          this.pendingBuild = null;
          return this.buildGraph();
        });
      }
      return this.pendingBuild;
    }
    this.activeBuild = this.buildSnapshot().finally(() => { this.activeBuild = null; });
    return this.activeBuild;
  }

  private async buildSnapshot(): Promise<RepositoryGraph> {
    const statusPromise = this.gitService.getStatus();
    const limit = this._currentMaxCount;
    const showLostCommits = this._showLostCommits;
    const showAgentSessions = this._showAgentSessions;
    const [head, commits, branches, tags, stashes, remotes, status, repoState, totalCommitCount, sessions] =
      await Promise.all([
        this.gitService.getHead(),
        this.gitService.getLog(limit, showLostCommits),
        this.gitService.getBranches(),
        this.gitService.getTags(),
        this.gitService.getStashes(),
        this.gitService.getRemotes(),
        statusPromise,
        statusPromise.then(status => this.gitService.getRepositoryState(status)),
        this.gitService.getTotalCommitCount(),
        this.gitService.getAgentSessions(showAgentSessions ? limit + 1 : 1),
      ]);

    const hasAgentSessions = sessions.length > 0;
    const hasMore = limit < MAX_COMMITS && (
      totalCommitCount > limit || (showAgentSessions && sessions.length > limit) ||
      (showLostCommits && commits.filter(c => c.isOrphaned).length >= limit)
    );
    if (showAgentSessions) commits.push(...sessions.slice(0, limit));

    const rebaseProgress = repoState === 'rebasing' ? await this.gitService.getRebaseProgress() : undefined;
    const graph = createRepositoryGraph({ commits, branches, tags, stashes, status }, {
      totalCommitCount, hasAgentSessions, showAgentSessions, showLostCommits, hasMore,
      headHash: head.hash,
      currentBranch: head.branch,
      state: repoState,
      timestamp: Date.now(),
      remotes,
      rebaseProgress,
    });

    this._graph = graph;
    const { timestamp: _timestamp, ...snapshot } = this.serializeGraph(graph);
    const fingerprint = JSON.stringify(snapshot);
    if (fingerprint !== this.graphFingerprint) {
      this.graphFingerprint = fingerprint;
      this._onDidChangeGraph.fire(graph);
    }
    return graph;
  }

  serializeGraph(graph: RepositoryGraph): SerializedGraph {
    return { ...graph, nodes: Array.from(graph.nodes.entries()) };
  }
}
