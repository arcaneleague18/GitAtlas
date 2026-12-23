import { execFile } from 'child_process';
import { promisify } from 'util';
import { FIELD_SEP, deleteLostEntries, lostEntries, readCommits, readLostCommits, REPOSITORY_REFS, SESSION_REFS } from './git-history.js';
import { withRewordEditor, withTodoEditor } from './rebase-editors.js';
import { purgeFileFromHistory } from './history-purge.js';
import { aheadBehind as compareBranchTips, checkMergeability, checkPushStatus, defaultRemote, listRemoteNames, upstreamRef } from './git-comparison.js';
import { mergeCommands } from '../shared/merge.js';
import { validateGitIdentity, type GitIdentity } from '../utils/git-identity.js';
import { parseGitStatus } from '../utils/git-status.js';
import * as fs from 'fs';
import * as path from 'path';
import * as vscode from 'vscode';
import type {
  RawCommit,
  MergeStrategy,
  RawBranch,
  RawTag,
  RawStash,
  RawRemote,
  RawStatus,
  RawHead,
  RepositoryState,
  DiffFileStat,
  PushStatusResult,
  RebaseProgress,
  RebaseCommitItem,
} from '../engine/types.js';

const execFileAsync = promisify(execFile);

const MAX_BUFFER = 50 * 1024 * 1024;

const SENSITIVE_PATTERNS: { pattern: RegExp; description: string }[] = [
  // Environment / secrets
  { pattern: /(\/|^)\.env(\..*)?$/i, description: 'Environment variables (may contain secrets)' },
  { pattern: /(\/|^)\.env\.local$/i, description: 'Local environment variables' },
  { pattern: /(\/|^)secrets?\.(json|ya?ml|toml|ini|cfg)$/i, description: 'Secrets configuration file' },
  { pattern: /(\/|^)credentials?\.(json|ya?ml|toml|ini|cfg)$/i, description: 'Credentials file' },
  { pattern: /(\/|^)\.secret$/i, description: 'Secret file' },
  { pattern: /\.(pem|key|p12|pfx|jks|keystore)$/i, description: 'Private key / certificate' },
  { pattern: /(\/|^)id_rsa/i, description: 'SSH private key' },
  { pattern: /(\/|^)\.aws\//i, description: 'AWS credentials directory' },
  { pattern: /(\/|^)\.gcp\//i, description: 'GCP credentials directory' },
  // Config files that often contain secrets
  { pattern: /(\/|^)firebase[\w-]*config\.(json|js|ts)$/i, description: 'Firebase configuration (may contain API keys)' },
  { pattern: /(\/|^)serviceAccount(Key)?\.(json)$/i, description: 'Service account key' },
  // Build / cache / logs
  { pattern: /(\/|^)__pycache__\//i, description: 'Python bytecode cache' },
  { pattern: /(\/|^)\.pytest_cache\//i, description: 'Pytest cache' },
  { pattern: /(\/|^)node_modules\//i, description: 'Node.js dependencies' },
  { pattern: /(\/|^)\.next\//i, description: 'Next.js build output' },
  { pattern: /(\/|^)dist\//i, description: 'Build output' },
  { pattern: /(\/|^)build\//i, description: 'Build output' },
  { pattern: /(\/|^)logs?\//i, description: 'Log files directory' },
  { pattern: /\.log$/i, description: 'Log file' },
  // IDE / OS
  { pattern: /(\/|^)\.DS_Store$/i, description: 'macOS metadata' },
  { pattern: /(\/|^)Thumbs\.db$/i, description: 'Windows thumbnail cache' },
  { pattern: /(\/|^)\.idea\//i, description: 'JetBrains IDE config' },
];

export class GitService {
  private gitPath: string = 'git';
  constructor(
    private readonly workspaceRoot: string,
    private readonly outputChannel: vscode.OutputChannel,
  ) {}

  async initialize(): Promise<void> {
    try {
      const gitExtension = vscode.extensions.getExtension('vscode.git');
      if (gitExtension) {
        const git = gitExtension.isActive
          ? gitExtension.exports
          : await gitExtension.activate();
        const api = git.getAPI(1);
        if (api?.git?.path) {
          this.gitPath = api.git.path;
          return;
        }
      }
    } catch {
      // Fall back to PATH
    }

    try {
      await this.exec(['--version']);
    } catch {
      throw new Error(
        'Git not found. Please install Git or ensure it is on your PATH.'
      );
    }
  }

  public async exec(
    args: string[],
    cwd?: string,
    extraEnv?: Record<string, string>,
    timeoutMs?: number
  ): Promise<string> {
    const cmd = `git ${args.join(' ')}`;
    this.outputChannel.appendLine(`[GitService] > ${cmd}`);

    try {
      const { stdout } = await execFileAsync(this.gitPath, args, {
        cwd: cwd ?? this.workspaceRoot,
        maxBuffer: MAX_BUFFER,
        windowsHide: true,
        timeout: timeoutMs,
        env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', ...extraEnv },
      });
      if (stdout.trim().length > 0) {
        this.outputChannel.appendLine(stdout.trim());
      }
      return stdout;
    } catch (err: any) {
      if (err.stderr) {
        this.outputChannel.appendLine(`[GitService] ERROR: ${err.stderr.trim()}`);
      }
      throw err;
    }
  }

  async historySnapshot() {
    const [dir, head, branch, refs, status, config, worktrees] = await Promise.all([
      this.exec(['rev-parse', '--absolute-git-dir']),
      this.exec(['rev-parse', '--verify', 'HEAD']),
      this.exec(['branch', '--show-current']),
      this.exec(['for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes', 'refs/tags', 'refs/stash']),
      this.exec(['status', '--porcelain=v1', '-z', '-uall', '--ignore-submodules=none']),
      this.exec(['config', '--local', '--name-only', '--list']),
      this.exec(['worktree', 'list', '--porcelain', '-z']),
    ]);
    const markers = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply',
      'sequencer', 'BISECT_START', 'index.lock'];
    if (markers.some(name => fs.existsSync(path.join(dir.trim(), name)))) {
      throw new Error('Finish the current Git operation before using undo or redo.');
    }
    const tree = (await this.exec(['write-tree'])).trim();
    const modified = status ? await this.exec(['ls-files', '-z', '--modified', '--others', '--exclude-standard']) : '';
    const files = await Promise.all(modified.split('\0').filter(Boolean).map(async file => {
      const stat = await fs.promises.lstat(path.join(this.workspaceRoot, file)).catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      return [file, stat?.size, stat?.mtimeMs, stat?.ctimeMs];
    }));
    return {
      head: head.trim(), ref: branch.trim() ? 'refs/heads/' + branch.trim() : '', tree, status, files, worktrees,
      refs: Object.fromEntries(refs.trim().split(/\r?\n/).filter(Boolean).map(line => line.split(' '))) as Record<string, string>,
      configured: [...config.matchAll(/^branch\.(.+)\.[^.]+$/gm)].map(match => 'refs/heads/' + match[1]),
    };
  }

  async isGitRepository(): Promise<boolean> {
    try {
      await this.exec(['rev-parse', '--is-inside-work-tree']);
      return true;
    } catch {
      return false;
    }
  }

  async initRepository(): Promise<void> {
    await this.exec(['init']);
    this.outputChannel.appendLine('[GitService] Initialized new git repository.');
  }

  async blame(root: string, file: string, ref?: string) {
    if (ref && !/^(?:[a-f0-9]{40}|[a-f0-9]{64})(?:~1)?$/.test(ref)) throw new Error('Invalid blame revision.');
    if (!file || path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('Choose a file in this repository.');
    const { stdout } = await execFileAsync(this.gitPath, [
      '--literal-pathspecs', 'blame', '--incremental', '--encoding=UTF-8', ...(ref ? [ref] : []), '--', file,
    ], { cwd: root, maxBuffer: MAX_BUFFER, windowsHide: true, timeout: 30000 });
    // Incremental blame emits metadata only once per commit, in discovery order.
    type Attribution = { hash: string; author: string; date: string; summary: string };
    const commits = new Map<string, Attribution>();
    const lines: Attribution[] = [];
    let current: Attribution | undefined;
    for (const line of stdout.split(/\r?\n/)) {
      const header = /^([0-9a-f]{40,64}) \d+ (\d+) (\d+)$/.exec(line);
      if (header) {
        const [, hash, start, count] = header;
        current = commits.get(hash) ?? { hash, author: '', date: '', summary: '' };
        commits.set(hash, current);
        for (let i = 0; i < Number(count); i++) lines[Number(start) - 1 + i] = current;
      } else if (current) {
        if (line.startsWith('author ')) current.author = line.slice(7);
        if (line.startsWith('author-time ')) current.date = new Date(Number(line.slice(12)) * 1000).toLocaleDateString();
        if (line.startsWith('summary ')) current.summary = line.slice(8);
      }
    }
    return lines;
  }

  async getRepositoryRoot(): Promise<string> {
    const root = await this.exec(['rev-parse', '--show-toplevel']);
    return root.trim();
  }

  async getHead(): Promise<RawHead> {
    try {
      const branch = (
        await this.exec(['symbolic-ref', '--short', 'HEAD'])
      ).trim();
      const hash = (await this.exec(['rev-parse', 'HEAD'])).trim();
      return { hash, branch, isDetached: false };
    } catch {
      try {
        const hash = (await this.exec(['rev-parse', 'HEAD'])).trim();
        return { hash, branch: null, isDetached: true };
      } catch {
        return { hash: '', branch: null, isDetached: false };
      }
    }
  }

  async getTotalCommitCount(): Promise<number> {
    const count = await this.exec(['rev-list', '--count', '--use-bitmap-index', ...REPOSITORY_REFS]);
    return Number(count.trim());
  }

  getAgentSessions(maxCount: number): Promise<RawCommit[]> {
    return readCommits(this, maxCount, ['--topo-order', ...SESSION_REFS]);
  }

  async getLog(maxCount = 500, includeReflog = false): Promise<RawCommit[]> {
    const commits = await readCommits(this, maxCount, ['--topo-order', ...REPOSITORY_REFS]);
    if (includeReflog) {
      const knownHashes = new Set(commits.map(c => c.hash));
      commits.push(...await readLostCommits(this, maxCount, knownHashes));
    }
    return commits;
  }

  getLostCommits(): Promise<Map<string, number[]>> {
    return lostEntries(this);
  }

  deleteLostCommits(hashes: readonly string[]): Promise<void> {
    return deleteLostEntries(this, hashes);
  }

  async getBranches(): Promise<RawBranch[]> {
    let stdout: string;
    try {
      stdout = await this.exec([
        'branch',
        '-a',
        '--format',
        [
          '%(refname:short)',
          '%(HEAD)',
          '%(upstream:short)',
          '%(objectname)',
          '%(refname)'
        ].join(FIELD_SEP),
      ]);
    } catch {
      return [];
    }

    const lines = stdout.trim().split('\n').filter(Boolean);
    const branches: RawBranch[] = [];

    for (const line of lines) {
      const fields = line.split(FIELD_SEP);
      const name = fields[0]?.trim() ?? '';
      const isCurrent = fields[1]?.trim() === '*';
      const upstream = fields[2]?.trim() || null;
      const tipHash = fields[3]?.trim() ?? '';
      const fullRef = fields[4]?.trim() ?? '';

      // Ignore symbolic remote HEADs (e.g. refs/remotes/origin/HEAD)
      if (!name || name.startsWith('(') || fullRef.endsWith('/HEAD')) continue;
      const isRemote = fullRef.startsWith('refs/remotes/');

      let aheadBehind: { ahead: number; behind: number } | null = null;
      if (upstream && !isRemote) {
        try {
          aheadBehind = await compareBranchTips(this, name, upstream);
        } catch {
          // Upstream may not exist
        }
      }

      branches.push({
        name,
        isRemote,
        isCurrent,
        upstream,
        tipHash,
        aheadBehind,
      });
    }

    return branches;
  }

  async getStatus(): Promise<RawStatus> {
    let stdout: string;
    try {
      stdout = await this.exec([
        'status',
        '--porcelain=2',
        '-z',
        '--untracked-files=all',
      ]);
    } catch {
      return { modified: [], staged: [], untracked: [], conflicted: [] };
    }

    return parseGitStatus(stdout);
  }

  async getStashes(): Promise<RawStash[]> {
    let stdout: string;
    try {
      stdout = await this.exec([
        'stash',
        'list',
        `--format=${['%H', '%gd', '%gs', '%at', '%P'].join(FIELD_SEP)}`,
      ]);
    } catch {
      return [];
    }

    if (!stdout.trim()) {
      return [];
    }

    return stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line, idx) => {
        const fields = line.split(FIELD_SEP);
        return {
          index: idx,
          hash: fields[0] ?? '',
          message: fields[2] ?? `stash@{${idx}}`,
          timestamp: parseInt(fields[3] ?? '0', 10),
          parentHash: (fields[4] ?? '').split(' ')[0] ?? '',
        };
      });
  }

  async getTags(): Promise<RawTag[]> {
    let stdout: string;
    try {
      stdout = await this.exec([
        'tag',
        '-l',
        '--format',
        [
          '%(refname:short)',
          '%(objectname)',
          '%(*objectname)',
          '%(contents:subject)',
          '%(taggername)',
          '%(creatordate:unix)',
        ].join(FIELD_SEP),
      ]);
    } catch {
      return [];
    }

    if (!stdout.trim()) {
      return [];
    }

    return stdout
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line) => {
        const fields = line.split(FIELD_SEP);
        const dateStr = fields[5]?.trim();
        return {
          name: fields[0]?.trim() ?? '',
          targetHash: fields[2]?.trim() || fields[1]?.trim() || '',
          message: fields[3]?.trim() || null,
          tagger: fields[4]?.trim() || null,
          date: dateStr ? parseInt(dateStr, 10) : null,
        };
      });
  }

  async getRemotes(): Promise<RawRemote[]> {
    let stdout: string;
    try {
      stdout = await this.exec(['remote', '-v']);
    } catch {
      return [];
    }

    if (!stdout.trim()) {
      return [];
    }

    const remoteMap = new Map<string, RawRemote>();
    const lines = stdout.trim().split('\n').filter(Boolean);

    for (const line of lines) {
      const match = line.match(/^(\S+)\s+(\S+)\s+\((fetch|push)\)/);
      if (!match) continue;

      const [, name, url, type] = match;
      if (!name || !url) continue;

      const existing = remoteMap.get(name) ?? {
        name,
        fetchUrl: '',
        pushUrl: '',
      };

      if (type === 'fetch') {
        existing.fetchUrl = url;
      } else {
        existing.pushUrl = url;
      }

      remoteMap.set(name, existing);
    }

    return Array.from(remoteMap.values());
  }

  private async rebaseDirectory(): Promise<string | undefined> {
    for (const name of ['rebase-merge', 'rebase-apply']) {
      const location = await this.exec(['rev-parse', '--git-path', name]);
      const dir = path.resolve(this.workspaceRoot, location.trim());
      if (fs.existsSync(dir)) return dir;
    }
    return undefined;
  }

  async getRepositoryState(status?: RawStatus): Promise<RepositoryState> {
    const hasRef = (ref: string) => this.exec(['rev-parse', '--verify', ref]).then(() => true, () => false);
    if (await hasRef('MERGE_HEAD')) return 'merging';
    if (await this.rebaseDirectory()) return 'rebasing';
    if (await hasRef('CHERRY_PICK_HEAD')) return 'cherry-picking';

    const changes = status ?? await this.getStatus();
    return Object.values(changes).some(files => files.length > 0) ? 'dirty' : 'clean';
  }

  async getCoAuthors(commitHash: string): Promise<{ name: string; email: string }[]> {
    try {
      const body = await this.exec([
        'log',
        '-1',
        '--format=%b',
        commitHash,
      ]);

      const coAuthors: { name: string; email: string }[] = [];
      const regex = /Co-authored-by:\s*(.+?)\s*<([^>]+)>/gi;
      let match: RegExpExecArray | null;
      while ((match = regex.exec(body)) !== null) {
        coAuthors.push({ name: match[1]!.trim(), email: match[2]!.trim() });
      }
      return coAuthors;
    } catch {
      return [];
    }
  }

  async getDiffStats(commitHash: string): Promise<DiffFileStat[]> {
    try {
      // --numstat outputs: insertions deletions path
      // -m is needed for merge commits (which have multiple parents);
      // without it, diff-tree silently produces no output for merges.
      // --first-parent diffs against the first parent only (the branch
      // being merged *into*), which is the most intuitive view.
      const output = await this.exec([
        'diff-tree',
        '--no-commit-id',
        '--numstat',
        '-z',
        '--no-renames',
        '--root',
        '-m',
        '--first-parent',
        '-r',
        commitHash,
      ]);

      const lines = output.split('\0').filter(Boolean);
      const stats: DiffFileStat[] = [];

      for (const line of lines) {
        const parts = line.split('\t');
        if (parts.length >= 3) {
          const insStr = parts[0]!.trim();
          const delStr = parts[1]!.trim();
          const path = parts.slice(2).join('\t');

          const isBinary = insStr === '-' || delStr === '-';
          stats.push({
            path,
            insertions: isBinary ? 0 : parseInt(insStr, 10) || 0,
            deletions: isBinary ? 0 : parseInt(delStr, 10) || 0,
            isBinary,
          });
        }
      }

      return stats;
    } catch {
      return [];
    }
  }

  async switchRef(ref: string): Promise<void> {
    try {
      await this.exec(['switch', ref]);
    } catch {
      await this.exec(['switch', '--detach', ref]);
    }
  }

  async createBranch(name: string, ref?: string): Promise<void> {
    const args = ['branch', name];
    if (ref) {
      args.push(ref);
    }
    await this.exec(args);
  }

  async createTrackingBranch(localBranch: string, remoteBranch: string, shouldSwitch: boolean = true): Promise<void> {
    if (shouldSwitch) {
      try {
        await this.exec(['switch', '-c', localBranch, '--track', remoteBranch]);
      } catch {
        await this.exec(['checkout', '-b', localBranch, '--track', remoteBranch]);
      }
    } else {
      await this.exec(['branch', '--track', localBranch, remoteBranch]);
    }
  }

  async deleteBranch(name: string, force = false): Promise<void> {
    await this.exec(['branch', force ? '-D' : '-d', name]);
  }

  async deleteRemoteBranch(remote: string, branch: string): Promise<void> {
    await this.exec(['push', remote, '--delete', branch]);
  }

  async merge(ref: string, strategy?: MergeStrategy, message?: string): Promise<void> {
    const [merge, commit] = mergeCommands(ref, strategy, message);
    if (commit && (await this.exec(['status', '--porcelain', '--untracked-files=no'])).trim()) {
      throw new Error('Commit or stash tracked changes before a squash merge.');
    }
    await this.exec(merge);
    if (commit) {
      if (!(await this.exec(['diff', '--cached', '--name-only'])).trim()) {
        throw new Error('No changes to squash into the current branch.');
      }
      await this.exec(commit);
    }
  }

  async mergeAbort(): Promise<void> {
    await this.exec(['merge', '--abort']);
  }

  async mergeContinue(): Promise<void> {
    // `git commit` with no extra args will pick up the merge state
    // and create the merge commit with the default merge message.
    await this.exec(['commit', '--no-edit']);
  }

  async getConflictedFiles(): Promise<string[]> {
    return (await this.getStatus()).conflicted.map(file => file.path);
  }

  async inspectConflict(ref: string, file: string, expectedHead: string) {
    if (typeof ref !== 'string' || !ref || typeof file !== 'string' || !file ||
        path.isAbsolute(file) || file.split(/[\\/]/).includes('..')) throw new Error('Invalid conflict preview request.');
    const resolve = async (revision: string) =>
      (await this.exec(['rev-parse', '--verify', '--end-of-options', revision + '^{commit}'])).trim();
    const current = await resolve('HEAD');
    if (current !== expectedHead) throw new Error('HEAD changed. Refresh the action preview and inspect again.');
    const incoming = await resolve(ref);
    let output: string;
    try {
      output = await this.exec(['-c', 'merge.conflictStyle=diff3', 'merge-tree', '--write-tree', '--name-only', '-z', current, incoming]);
    } catch (error: any) {
      if (error.code !== 1 || typeof error.stdout !== 'string') throw error;
      output = error.stdout;
    }
    const [tree, ...records] = output.split('\0');
    const files = records.slice(0, records.indexOf(''));
    if (!/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(tree) || !files.includes(file)) {
      throw new Error('This file no longer has a predicted conflict. Refresh the action preview.');
    }
    const blob = async (revision: string) => {
      const entry = await this.exec(['--literal-pathspecs', 'ls-tree', '-z', revision, '--', file]);
      if (!entry) return undefined;
      const match = /^\d+ blob ([a-f0-9]+)\t/.exec(entry);
      if (!match) throw new Error('This conflict involves a directory or submodule. Inspect its commits in the graph.');
      return match[1];
    };
    const [ours, preview] = await Promise.all([blob(current), blob(tree)]);
    if (await resolve('HEAD') !== current || await resolve(ref) !== incoming) {
      throw new Error('Repository changed while inspecting. Refresh the action preview.');
    }
    return { ours, preview };
  }

  checkMergeability(ref: string, action: 'merge' | 'rebase' = 'merge') {
    return checkMergeability(this, ref, action);
  }

  async checkPushStatus(branchName?: string): Promise<PushStatusResult> {
    return checkPushStatus(this, branchName?.trim() || (await this.getHead()).branch || undefined);
  }

  async rebase(ref: string, options?: { autostash?: boolean; rebaseMerges?: boolean }): Promise<void> {
    const args = ['rebase'];
    if (options?.autostash) {
      args.push('--autostash');
    }
    if (options?.rebaseMerges) {
      args.push('--rebase-merges');
    }
    args.push(ref);
    await this.exec(args);
  }

  async rebaseContinue(): Promise<void> {
    await this.exec(['rebase', '--continue'], undefined, { GIT_EDITOR: 'true' });
  }

  async rebaseSkip(): Promise<void> {
    await this.exec(['rebase', '--skip']);
  }

  async rebaseAbort(): Promise<void> {
    await this.exec(['rebase', '--abort']);
  }

  async getRebaseProgress(): Promise<RebaseProgress | undefined> {
    const dir = await this.rebaseDirectory();
    if (!dir) return undefined;
    // Git's apply and merge backends do not always expose every progress file.
    const read = (name: string) => fs.promises.readFile(path.join(dir, name), 'utf8').then(s => s.trim(), () => '');
    const [step, total, onto, branch] = await Promise.all([read('msgnum'), read('end'), read('onto'), read('head-name')]);
    return {
      currentStep: parseInt(step, 10) || 1,
      totalSteps: parseInt(total, 10) || 1,
      onto,
      branch: branch.replace(/^refs\/heads\//, ''),
    };
  }

  private async resolveCommit(ref: string) {
    // A failed lookup must never turn a stale selection into a root rebase.
    const line = await this.exec(['rev-list', '--parents', '--max-count=1', '--end-of-options', ref + '^{commit}']);
    const [hash, parent] = line.trim().split(/\s+/);
    if (!hash) throw new Error('Cannot resolve commit ' + ref);
    return { hash, parent };
  }

  private async runHistoryRewrite(run: () => Promise<void>): Promise<void> {
    if (await this.rebaseDirectory()) throw new Error('Finish or abort the current rebase first.');
    try {
      await run();
    } catch (error) {
      if (await this.rebaseDirectory()) await this.rebaseAbort();
      throw error;
    }
  }

  async getRebaseCommits(baseRef: string, includeBase = false): Promise<RebaseCommitItem[]> {
    try {
      const { hash, parent } = await this.resolveCommit(baseRef);
      const range = parent ? (includeBase ? parent : hash) + '..HEAD' : 'HEAD';
      const commits = await readCommits(this, undefined, ['--reverse', range]);
      if (includeBase && (commits[0]?.hash !== hash || commits.some(c => c.parentHashes.length > 1))) {
        throw new Error('Select a linear range ending at HEAD.');
      }
      return commits.map(({ hash, shortHash, message, author, authorEmail, timestamp }) => ({
        hash, shortHash, subject: message, author, authorEmail, timestamp, action: 'pick',
      }));
    } catch (err: any) {
      this.outputChannel.appendLine(`[GitService] Failed to get rebase commits: ${err.message}`);
      return [];
    }
  }

  async executeInteractiveRebase(
    baseRef: string,
    items: RebaseCommitItem[],
    options?: { includeBase?: boolean; autostash?: boolean; rebaseMerges?: boolean }
  ): Promise<{ success: boolean; paused?: boolean; error?: string }> {
    if (await this.rebaseDirectory()) return { success: false, error: 'Finish or abort the current rebase first.' };
    try {
      const { hash, parent } = await this.resolveCommit(baseRef);
      const args = ['rebase', '-i'];
      if (options?.autostash ?? true) args.push('--autostash');
      if (options?.rebaseMerges) args.push('--rebase-merges');
      {
        const expected = await this.getRebaseCommits(baseRef, options?.includeBase);
        const hashes = new Set(items.map(item => item.hash));
        if (hashes.size !== items.length || expected.length !== items.length ||
            expected.some(item => !hashes.has(item.hash)) || items.some(item => !item.hash.startsWith(item.shortHash) || !item.shortHash) || !items.some(item => item.action !== 'drop')) {
          throw new Error('History changed or invalid selection. Reopen interactive rebase.');
        }
      }
      args.push(parent ? (options?.includeBase ? parent : hash) : '--root');
      await withTodoEditor(items, async env => { await this.exec(args, undefined, env); });
      // An edit step exits successfully but leaves the rebase in progress.
      return await this.rebaseDirectory() ? { success: true, paused: true } : { success: true };
    } catch (err: any) {
      if (await this.rebaseDirectory()) return { success: true, paused: true };
      return { success: false, error: err.stderr?.trim() || err.message || 'Unknown error during interactive rebase' };
    }
  }

  async cherryPick(hash: string): Promise<void> {
    await this.exec(['cherry-pick', hash]);
  }

  async reset(hash: string, mode: 'soft' | 'mixed' | 'hard'): Promise<void> {
    await this.exec(['reset', `--${mode}`, hash]);
  }

  async revert(hash: string): Promise<void> {
    await this.exec(['revert', hash]);
  }

  async createTag(name: string, ref?: string, message?: string): Promise<void> {
    const args = ['tag'];
    if (message) {
      args.push('-a', name, '-m', message);
    } else {
      args.push(name);
    }
    if (ref) {
      args.push(ref);
    }
    await this.exec(args);
  }

  async deleteTag(name: string): Promise<void> {
    await this.exec(['tag', '-d', name]);
  }

  async pushTag(tag: string | string[], remote: string = 'origin'): Promise<void> {
    const tags = Array.isArray(tag) ? tag : [tag];
    await this.exec(['push', remote, ...tags]);
  }

  async deleteRemoteTag(tag: string, remote: string = 'origin'): Promise<void> {
    await this.exec(['push', remote, '--delete', tag]);
  }

  async push(
    branch?: string,
    mode?: 'normal' | 'force-with-lease' | 'force',
    setUpstream?: boolean,
    remote?: string
  ): Promise<void> {
    const args = ['push'];
    if (mode === 'force-with-lease') args.push('--force-with-lease');
    else if (mode === 'force') args.push('--force');

    let targetBranch = branch?.trim();
    if (!targetBranch) {
      try {
        targetBranch = (await this.exec(['branch', '--show-current'])).trim() || undefined;
      } catch {
        // ignore
      }
    }

    const targetRemote = remote || defaultRemote(await listRemoteNames(this));
    const shouldSetUpstream = setUpstream ?? (targetBranch && !await upstreamRef(this, targetBranch));

    if (shouldSetUpstream) {
      args.push('--set-upstream');
    }

    if (targetBranch) {
      args.push(targetRemote, targetBranch);
    }
    await this.exec(args);
  }

  async fetch(remote?: string): Promise<void> {
    const args = ['fetch', '--prune'];
    if (remote) {
      args.push(remote);
    }
    await this.exec(args);
  }

  async pullWithOptions(options: {
    remote?: string;
    branch?: string;
    pullAll?: boolean;
    rebase?: boolean;
    autostash?: boolean;
  }): Promise<void> {
    const { remote, branch, pullAll, rebase, autostash } = options;

    const args = ['pull'];
    if (pullAll) {
      try {
        await this.exec(['fetch', '--all', '--prune']);
      } catch (err) {
        console.warn('Git Atlas: fetch --all --prune warning:', err);
      }
      args.push('--all');
    }
    if (rebase) args.push('--rebase');
    if (autostash) args.push('--autostash');
    if (!pullAll && remote) {
      args.push(remote);
      if (branch) args.push(branch);
    }
    await this.exec(args);
    if (pullAll) await this.fastForwardTrackingBranches();
  }

  private async fastForwardTrackingBranches(): Promise<void> {
    try {
      const branches = await this.getBranches();
      const localTrackingBranches = branches.filter(
        (b) => !b.isRemote && !b.isCurrent && b.upstream
      );
      for (const b of localTrackingBranches) {
        try {
          const slashIdx = b.upstream!.indexOf('/');
          if (slashIdx > 0) {
            const remote = b.upstream!.substring(0, slashIdx);
            const remoteBranch = b.upstream!.substring(slashIdx + 1);
            await this.exec(['fetch', remote, `${remoteBranch}:${b.name}`]);
          }
        } catch {
          // Normal if non-fast-forward; ignore without failing whole pull
        }
      }
    } catch {
      // Non-critical background task
    }
  }

  show(ref: string, relativePath: string): Promise<string> {
    return this.exec(['show', `${ref}:${relativePath}`]);
  }

  async getGitIdentity(): Promise<GitIdentity> {
    const read = async (key: string) => {
      try {
        return (await this.exec(['config', '--get', key])).trim();
      } catch (error) {
        if ((error as { code?: number }).code === 1) return '';
        throw error;
      }
    };
    const [name, email] = await Promise.all([read('user.name'), read('user.email')]);
    return { name, email };
  }

  async setGitIdentity(identity: GitIdentity, scope: 'local' | 'global'): Promise<void> {
    const valid = validateGitIdentity(identity);
    if (scope !== 'local' && scope !== 'global') throw new Error('Invalid Git config scope.');
    await this.exec(['config', `--${scope}`, '--replace-all', 'user.name', valid.name]);
    await this.exec(['config', `--${scope}`, '--replace-all', 'user.email', valid.email]);
  }

  async createCommit(message: string, date?: string, identity?: GitIdentity): Promise<void> {
    const status = await this.getStatus();
    if (status.staged.length === 0) throw new Error('No staged files. Stage the intended files before committing.');
    if (status.conflicted.length > 0) throw new Error('Resolve conflicts before committing.');
    const extraEnv: Record<string, string> = {};
    if (identity) {
      const valid = validateGitIdentity(identity);
      extraEnv.GIT_AUTHOR_NAME = valid.name;
      extraEnv.GIT_AUTHOR_EMAIL = valid.email;
      extraEnv.GIT_COMMITTER_NAME = valid.name;
      extraEnv.GIT_COMMITTER_EMAIL = valid.email;
    }
    if (date) {
      extraEnv.GIT_AUTHOR_DATE = date;
      extraEnv.GIT_COMMITTER_DATE = date;
    }
    await this.exec(['commit', '-m', message], undefined, extraEnv);
  }

  async amendCommit(): Promise<void> {
    await this.exec(['commit', '--amend', '--no-edit']);
  }

  async stageFile(relativePath: string): Promise<void> {
    await this.exec(['--literal-pathspecs', 'add', '--', relativePath]);
  }

  async unstageFile(relativePath: string): Promise<void> {
    try {
      await this.exec(['--literal-pathspecs', 'restore', '--staged', '--', relativePath]);
    } catch {
      await this.exec(['--literal-pathspecs', 'reset', 'HEAD', '--', relativePath]);
    }
  }

  async stageAll(): Promise<void> {
    await this.exec(['add', '-A']);
  }

  async unstageAll(): Promise<void> {
    try {
      await this.exec(['restore', '--staged', '.']);
    } catch {
      await this.exec(['reset', 'HEAD']);
    }
  }

  async discardFile(relativePath: string): Promise<void> {
    try {
      await this.exec(['--literal-pathspecs', 'restore', '--', relativePath]);
    } catch {
      await this.exec(['--literal-pathspecs', 'clean', '-f', '--', relativePath]);
    }
  }

  async discardAll(): Promise<void> {
    await this.exec(['restore', '.']);
    await this.exec(['clean', '-fd']);
  }

  checkSensitiveFiles(filePaths: string[]): { path: string; description: string }[] {
    const warnings: { path: string; description: string }[] = [];
    for (const filePath of filePaths) {
      const normalized = filePath.replace(/\\/g, '/');
      for (const { pattern, description } of SENSITIVE_PATTERNS) {
        if (pattern.test(normalized)) {
          warnings.push({ path: filePath, description });
          break; // One warning per file is enough
        }
      }
    }
    return warnings;
  }

  async addToGitignore(pattern: string): Promise<void> {
    const gitignorePath = path.join(this.workspaceRoot, '.gitignore');
    let content = '';
    try {
      content = fs.readFileSync(gitignorePath, 'utf-8');
    } catch {
      // File doesn't exist yet — we'll create it
    }

    const lines = content.split('\n').map(l => l.trim());
    if (lines.includes(pattern.trim())) {
      return; // Already present
    }

    const newLine = content.endsWith('\n') || content === '' ? '' : '\n';
    fs.writeFileSync(gitignorePath, content + newLine + pattern + '\n', 'utf-8');

    try {
      await this.exec(['rm', '--cached', '--ignore-unmatch', pattern]);
    } catch {
      // Ignore — may not be tracked
    }
  }

  async searchFileInHistory(filePath: string): Promise<{
    hash: string;
    shortHash: string;
    message: string;
    author: string;
    date: string;
  }[]> {
    try {
      const output = await this.exec([
        'log', '--all', '--full-history',
        '--format=%H|%h|%s|%an|%ai',
        '--', filePath,
      ]);
      const lines = output.trim().split('\n').filter(Boolean);
      return lines.map(line => {
        const [hash, shortHash, message, author, date] = line.split('|');
        return { hash, shortHash, message, author, date };
      });
    } catch {
      return [];
    }
  }

  purgeFileFromHistory(filePath: string, forcePush = false): Promise<string> {
    return purgeFileFromHistory(this, filePath, forcePush);
  }

  async createStash(message?: string): Promise<void> {
    const args = ['stash', 'push', '--include-untracked'];
    if (message) {
      args.push('-m', message);
    }
    await this.exec(args);
  }

  async applyStash(index: number): Promise<void> {
    await this.exec(['stash', 'apply', `stash@{${index}}`]);
  }

  async popStash(index: number): Promise<void> {
    await this.exec(['stash', 'pop', `stash@{${index}}`]);
  }

  async dropStash(index: number): Promise<void> {
    await this.exec(['stash', 'drop', `stash@{${index}}`]);
  }

  async rewordCommitMessage(hash: string, newMessage: string, isHead: boolean): Promise<void> {
    if (isHead) {
      // --only leaves unrelated staged changes out of the amended commit.
      await this.exec(['commit', '--amend', '--only', '-m', newMessage]);
      return;
    }
    const commit = await this.resolveCommit(hash);
    await withRewordEditor(commit.hash, newMessage, env => this.runHistoryRewrite(async () => {
      await this.exec(['rebase', '-i', '--autostash', '--rebase-merges', commit.parent ?? '--root'], undefined, env);
    }));
  }

  async isCommitPushed(hash: string): Promise<boolean> {
    try {
      const stdout = await this.exec(['branch', '-r', '--contains', hash]);
      return stdout.trim().length > 0;
    } catch {
      return false;
    }
  }

  async forcePushWithLease(branch?: string): Promise<void> {
    await this.push(branch, 'force-with-lease');
  }

  async deleteCommit(hash: string): Promise<void> {
    try {
      await this.exec(['merge-base', '--is-ancestor', hash, 'HEAD']);
    } catch {
      throw new Error(`Commit ${hash.substring(0, 7)} is not in the history of the current branch. Please switch to a branch that contains this commit first.`);
    }

    const commit = await this.resolveCommit(hash);
    if (!commit.parent) throw new Error('Cannot delete the root commit of the repository.');

    try {
      await this.runHistoryRewrite(async () => {
        await this.exec(['rebase', '--onto', commit.parent, commit.hash]);
      });
    } catch (err: any) {
      const output = (err.stdout || '') + ' ' + (err.stderr || '');
      const isConflict = output.toLowerCase().includes('conflict') || output.toLowerCase().includes('could not apply');

      if (isConflict) {
        throw new Error('Cannot delete this commit because subsequent commits depend on its changes. The operation was safely aborted.');
      }
      throw err;
    }
  }
}
