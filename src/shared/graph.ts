import type { GitIdentity, GitIdentityProfile } from '../utils/git-identity.js';
export type { GitIdentity, GitIdentityProfile } from '../utils/git-identity.js';

export type NodeKind =
  | 'commit'
  | 'working-directory'
  | 'branch'
  | 'remote-branch'
  | 'tag'
  | 'stash'
  | 'rebase-state';

export interface GraphNode {
  /** Unique identifier (commit hash, branch name, "working-directory", etc.) */
  readonly id: string;
  readonly kind: NodeKind;
  readonly label: string;
  readonly data: NodeData;
  readonly isHead: boolean;
  readonly isCurrentBranch: boolean;
}

export type NodeData =
  | CommitNodeData
  | BranchNodeData
  | TagNodeData
  | StashNodeData
  | WorkingDirectoryNodeData
  | RebaseStateNodeData;

export interface CommitNodeData {
  readonly kind: 'commit';
  readonly hash: string;
  readonly shortHash: string;
  readonly message: string;
  readonly author: string;
  readonly authorEmail: string;
  readonly timestamp: number;
  readonly parentHashes: readonly string[];
  readonly branches: readonly string[];
  readonly tags: readonly string[];
  readonly filesChanged: number;
  readonly isOrphaned: boolean;
}

export interface BranchNodeData {
  readonly kind: 'branch';
  readonly name: string;
  readonly isRemote: boolean;
  readonly isCurrent: boolean;
  readonly upstream: string | null;
  readonly tipCommitHash: string;
  readonly aheadBehind: { ahead: number; behind: number } | null;
}

export interface TagNodeData {
  readonly kind: 'tag';
  readonly name: string;
  readonly targetHash: string;
  readonly message: string | null;
  readonly tagger: string | null;
  readonly date: number | null;
}

export interface StashNodeData {
  readonly kind: 'stash';
  readonly index: number;
  readonly message: string;
  readonly parentHash: string;
  readonly timestamp: number;
}

export interface WorkingDirectoryNodeData {
  readonly kind: 'working-directory';
  readonly modified: readonly FileChange[];
  readonly staged: readonly FileChange[];
  readonly untracked: readonly string[];
  readonly conflicted: readonly FileChange[];
}

export interface RebaseStateNodeData {
  readonly kind: 'rebase-state';
  readonly onto: string;
  readonly currentStep: number;
  readonly totalSteps: number;
}

export type EdgeKind =
  | 'parent'          // structural: commit parent relationship
  | 'branch-tip'      // structural: branch points to commit
  | 'tag-target'      // structural: tag points to commit
  | 'stash-parent';

export type ActionKind =
  | 'commit'
  | 'switch'
  | 'merge'
  | 'rebase'
  | 'reset'
  | 'reset-soft'
  | 'reset-mixed'
  | 'cherry-pick'
  | 'revert'
  | 'push'
  | 'fetch'
  | 'branch'
  | 'delete-branch'
  | 'delete-commit'
  | 'delete-remote-branch'
  | 'create-tag'
  | 'stash'
  | 'stash-drop'
  | 'apply-stash'
  | 'pop-stash'
  | 'reword'
  | 'rebase-continue'
  | 'rebase-skip'
  | 'rebase-abort'
  | 'rebase-interactive'
  | 'merge-abort'
  | 'merge-continue'
  | 'create-tracking-branch'
  | 'push-tag'
  | 'delete-tag'
  | 'delete-remote-tag';

export interface GraphEdge {
  readonly id: string;
  readonly source: string;
  readonly target: string;
  readonly kind: EdgeKind;
  readonly label: string;
}

export type FileChangeStatus = 'added' | 'modified' | 'deleted' | 'renamed' | 'copied' | 'conflicted';

export interface FileChange {
  readonly path: string;
  readonly status: FileChangeStatus;
  readonly oldPath?: string;
}

export type RepositoryState =
  | 'clean'
  | 'dirty'
  | 'merging'
  | 'rebasing'
  | 'cherry-picking'
  | 'reverting'
  | 'bisecting';

export interface RepositoryGraph {
  readonly totalCommitCount: number;
  readonly hasAgentSessions: boolean;
  readonly showAgentSessions: boolean;
  readonly hasMore: boolean;
  readonly showLostCommits: boolean;
  readonly nodes: ReadonlyMap<string, GraphNode>;
  readonly edges: readonly GraphEdge[];
  readonly headHash: string;
  readonly currentBranch: string | null;
  readonly state: RepositoryState;
  readonly timestamp: number;
  readonly remotes: readonly RawRemote[];
  readonly rebaseProgress?: RebaseProgress;
}

export interface RebaseProgress {
  readonly currentStep: number;
  readonly totalSteps: number;
  readonly onto: string;
  readonly branch: string;
}

export type MergeStrategy = 'ff' | 'no-ff' | 'ff-only' | 'squash';

export interface ActionArgs {
  branch?: string | null;
  branchName?: string;
  switch?: boolean;
  pushMode?: 'normal' | 'force' | 'force-with-lease';
  remote?: string;
  setUpstream?: boolean;
  mergeStrategy?: MergeStrategy;
  mergeMessage?: string;
  autostash?: boolean;
  rebaseMerges?: boolean;
  tagName?: string;
  tagMessage?: string;
  defaultTag?: string;
  allTags?: string[];
  tags?: readonly string[];
  message?: string;
  date?: string;
  profileId?: string;
  stagedCount?: number;
}

export interface ValidAction {
  readonly kind: ActionKind;
  readonly label: string;
  readonly description: string;
  readonly enabled: boolean;
  readonly disabledReason?: string;
  readonly isDangerous: boolean;
  readonly args?: ActionArgs;
}

export interface DiffFileStat {
  readonly path: string;
  readonly insertions: number;
  readonly deletions: number;
  readonly isBinary: boolean;
}

export interface NodeDetails {
  readonly stashIndex?: number;
  readonly nodeId: string;
  readonly kind: NodeKind;
  readonly label: string;
  readonly hash?: string;
  readonly author?: string;
  readonly authorEmail?: string;
  readonly coAuthors?: readonly { readonly name: string; readonly email: string }[];
  readonly timestamp?: number;
  readonly message?: string;
  readonly parentHashes?: readonly string[];
  readonly branches?: readonly string[];
  readonly tags?: readonly string[];
  readonly diffStats?: readonly DiffFileStat[];
  readonly totalInsertions?: number;
  readonly totalDeletions?: number;
  readonly totalFilesChanged?: number;
  readonly workingDirectoryStatus?: {
    readonly staged: readonly { readonly path: string; readonly status: string }[];
    readonly modified: readonly { readonly path: string; readonly status: string }[];
    readonly untracked: readonly string[];
    readonly conflicted: readonly { readonly path: string; readonly status: string }[];
  };
}

export interface GitHubIssue {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'closed';
}

export interface GitHubPullRequest extends GitHubIssue {
  headBranch: string;
  baseBranch: string;
}

export interface GitHubCommitStatus {
  state: 'success' | 'failure' | 'pending';
  url: string;
  description: string;
}

export interface PreviewData {
  readonly action: ActionKind;
  readonly nodeId: string;
}

export interface GitHubContext {
  pullRequests: Record<string, GitHubPullRequest>; // keyed by branch name
  issues: GitHubIssue[];
  commitStatuses: Record<string, GitHubCommitStatus>; // keyed by commit hash
}

export type RebaseAction = 'pick' | 'reword' | 'edit' | 'squash' | 'fixup' | 'drop';

export interface RebaseCommitItem {
  readonly hash: string;
  readonly shortHash: string;
  readonly subject: string;
  readonly author: string;
  readonly authorEmail: string;
  readonly timestamp: number;
  action: RebaseAction;
  newMessage?: string;
}

export interface MergeabilityResult {
  canMerge: boolean;
  status: 'clean' | 'conflicts' | 'up-to-date' | 'fast-forward' | 'error';
  conflictFiles: string[];
  aheadBehind: { ahead: number; behind: number };
  message: string;
}

export interface PushStatusResult {
  readonly isRemoteUpdated: boolean;
  readonly status: 'up-to-date' | 'behind' | 'diverged' | 'new-branch' | 'no-remote' | 'unreachable' | 'error';
  readonly aheadBehind: { readonly ahead: number; readonly behind: number };
  readonly conflictFiles: readonly string[];
  readonly hasConflicts: boolean;
  readonly message: string;
  readonly remoteBranch?: string;
}

export type ExtensionToWebviewMessage =
  | { type: 'identities-update'; profiles: GitIdentityProfile[]; configured: GitIdentity; selectedProfileId: string }
  | { type: 'identity-result'; success: boolean; error?: string; message?: string }
  | { type: 'commit-result'; success: boolean; error?: string }
  | { type: 'graph-update'; graph: SerializedGraph }
  | { type: 'theme-change'; theme: 'dark' | 'light' | 'high-contrast' }
  | { type: 'node-focus'; nodeId: string }
  | { type: 'loading'; loading: boolean }
  | { type: 'node-details'; nodeId: string; details: NodeDetails }
  | { type: 'valid-actions'; nodeId: string; actions: ValidAction[] }
  | { type: 'preview-action'; preview: PreviewData }
  | { type: 'clear-preview' }
  | { type: 'github-context'; context: GitHubContext }
  | { type: 'commit-message-generated'; message: string }
  | { type: 'file-search-results'; filePath: string; commits: { hash: string; shortHash: string; message: string; author: string; date: string }[] }
  | { type: 'file-purge-started'; filePath: string }
  | { type: 'file-purge-cancelled'; filePath: string }
  | { type: 'file-purge-result'; filePath: string; success: boolean; message: string }
  | ({ type: 'mergeability-result'; nodeId: string } & MergeabilityResult)
  | { type: 'rebase-commits-result'; baseRef: string; commits: RebaseCommitItem[]; error?: string }
  | { type: 'interactive-rebase-result'; success: boolean; paused?: boolean; error?: string }
  | ({ type: 'push-status-result'; nodeId: string } & PushStatusResult)
  | { type: 'settings-update'; settings: { nodeSpacing: number; rankSpacing: number } };

export type WebviewToExtensionMessage =
  | { type: 'ready' }
  | { type: 'layout-error'; message: string }
  | { type: 'node-selected'; nodeId: string }
  | { type: 'action-requested'; action: ActionKind; nodeId: string; args?: ActionArgs }
  | { type: 'open-file'; path: string }
  | { type: 'show-diff'; commitHash: string; filePath: string }
  | { type: 'show-blame'; commitHash: string; filePath: string }
  | { type: 'refresh' }
  | { type: 'restore-action'; revision: number; direction: 'undo' | 'redo' }
  | {
      type: 'pull';
      remote?: string;
      branch?: string;
      pullAll?: boolean;
      rebase?: boolean;
      autostash?: boolean;
    }
  | { type: 'delete-lost-commits'; hashes: string[] | 'all' }
  | { type: 'toggle-lost-commits'; enabled: boolean }
  | { type: 'toggle-agent-sessions'; enabled: boolean }
  | { type: 'load-more' }
  | { type: 'edit-remote-url' }
  | { type: 'remove-remote-url' }
  | { type: 'reword-commit'; hash: string; newMessage: string }
  | { type: 'stage-file'; path: string }
  | { type: 'unstage-file'; path: string }
  | { type: 'stage-all' }
  | { type: 'unstage-all' }
  | { type: 'discard-all' }
  | { type: 'discard-file'; path: string }
  | { type: 'generate-commit-message' }
  | { type: 'request-identities' }
  | { type: 'save-identity'; profile: GitIdentityProfile }
  | { type: 'delete-identity'; profileId: string }
  | { type: 'select-identity'; profileId: string }
  | { type: 'set-git-identity'; identity: GitIdentity; scope: 'local' | 'global' }
  | { type: 'commit-staged'; message: string; date?: string; profileId?: string }
  | { type: 'amend-commit' }
  | { type: 'search-file-in-history'; filePath: string }
  | { type: 'purge-file-from-history'; filePath: string }
  | { type: 'check-mergeability'; nodeId: string; ref: string; action?: 'merge' | 'rebase' }
  | { type: 'inspect-conflict'; ref: string; filePath: string; headHash: string }
  | { type: 'check-push-status'; nodeId: string; branch?: string }
  | { type: 'rebase-continue' }
  | { type: 'rebase-skip' }
  | { type: 'rebase-abort' }
  | { type: 'merge-abort' }
  | { type: 'merge-continue' }
  | { type: 'resolve-conflicts' }
  | { type: 'get-rebase-commits'; baseRef: string; headRef?: string; includeBase?: boolean }
  | { type: 'execute-interactive-rebase'; baseRef: string; items: RebaseCommitItem[]; options?: { includeBase?: boolean; autostash?: boolean; rebaseMerges?: boolean } };

export interface SerializedGraph extends Omit<RepositoryGraph, 'nodes'> {
  history?: { revision: number; direction: 'undo' | 'redo'; label: string };
  readonly nodes: readonly [string, GraphNode][];
}

export interface RawRemote {
  name: string;
  fetchUrl: string;
  pushUrl: string;
}
