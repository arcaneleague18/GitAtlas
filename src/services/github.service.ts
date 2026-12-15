import * as vscode from 'vscode';
import type { GitService } from './git.service.js';

import type { GitHubIssue, GitHubPullRequest, GitHubCommitStatus } from '../engine/types.js';

interface IssueResponse {
  number: number;
  title: string;
  html_url: string;
  state: GitHubIssue['state'];
  pull_request?: unknown;
}

interface PullResponse extends IssueResponse {
  head: { ref: string };
  base: { ref: string };
}

interface StatusResponse {
  state: GitHubCommitStatus['state'] | 'error';
  total_count?: number;
  statuses?: unknown[];
  target_url?: string;
  description?: string;
}

function asIssue({ number, title, html_url: url, state }: IssueResponse): GitHubIssue {
  return { number, title, url, state };
}

export class GithubService {
  private repository?: string;
  private session: vscode.AuthenticationSession | null = null;

  constructor(
    private readonly gitService: GitService,
    private readonly outputChannel: vscode.OutputChannel
  ) {}

  async initialize(promptForAuth = false): Promise<boolean> {
    this.repository = undefined;
    this.session = null;
    for (const remote of await this.gitService.getRemotes()) {
      const match = remote.fetchUrl.match(/github\.com[:/]([^/]+)\/([^/]+?)(?:\.git)?\/?$/);
      if (match) {
        this.repository = match[1] + '/' + match[2];
        break;
      }
    }
    if (!this.repository) return false;

    this.session = (await vscode.authentication.getSession('github', ['repo'], {
      createIfNone: promptForAuth,
    })) ?? null;
    return !!this.session;
  }

  private async fetchApi<T>(endpoint: string): Promise<T | null> {
    if (!this.session || !this.repository) return null;

    try {
      const url = `https://api.github.com/repos/${this.repository}${endpoint}`;
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${this.session.accessToken}`,
          Accept: 'application/vnd.github.v3+json',
        },
      });

      if (!response.ok) {
        this.outputChannel.appendLine(`[GithubService] API error ${response.status}: ${await response.text()}`);
        return null;
      }

      return (await response.json()) as T;
    } catch (err) {
      this.outputChannel.appendLine(`[GithubService] Fetch error: ${err}`);
      return null;
    }
  }

  async getPullRequests(): Promise<GitHubPullRequest[]> {
    const data = await this.fetchApi<PullResponse[]>('/pulls?state=open&per_page=30');
    if (!data) return [];

    return data.map((pr) => ({
      ...asIssue(pr),
      headBranch: pr.head.ref,
      baseBranch: pr.base.ref,
    }));
  }

  async getIssues(): Promise<GitHubIssue[]> {
    const data = await this.fetchApi<IssueResponse[]>('/issues?state=open&per_page=30');
    if (!data) return [];

    return data
      .filter((issue) => !issue.pull_request) // Issues API returns PRs too
      .map(asIssue);
  }

  async getCommitStatus(hash: string): Promise<GitHubCommitStatus | null> {
    const data = await this.fetchApi<StatusResponse>(`/commits/${hash}/status`);
    if (!data) return null;
    // GitHub also reports "pending" when no status has ever been posted.
    if (data.state === 'pending' && !(data.total_count ?? data.statuses?.length)) return null;

    if (['success', 'failure', 'pending', 'error'].includes(data.state)) {
      return {
        state: data.state === 'error' ? 'failure' : data.state,
        url: data.target_url || '',
        description: data.description || '',
      };
    }
    return null;
  }
}
