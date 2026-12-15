import type {
  RepositoryGraph, GraphNode, GraphEdge, CommitNodeData, BranchNodeData, TagNodeData,
  StashNodeData, WorkingDirectoryNodeData, RebaseStateNodeData,
  RawCommit, RawBranch, RawTag, RawStash, RawStatus,
} from './types.js';

function groupByTarget<T>(refs: T[], target: (ref: T) => string | undefined): Map<string, T[]> {
  const grouped = new Map<string, T[]>();
  for (const ref of refs) {
    const hash = target(ref);
    if (!hash) continue;
    const group = grouped.get(hash) ?? [];
    group.push(ref);
    grouped.set(hash, group);
  }
  return grouped;
}

// A local feature/x and origin/feature/x at the same tip share a label.
function branchLabels(branches: RawBranch[]): string[] {
  const locals = new Set(branches.filter(b => !b.isRemote).map(b => b.name));
  return branches
    .filter(b => !b.isRemote || !locals.has(b.name.slice(b.name.indexOf('/') + 1)))
    .map(b => b.name);
}

interface GraphInputs {
  commits: RawCommit[];
  branches: RawBranch[];
  tags: RawTag[];
  stashes: RawStash[];
  status: RawStatus;
}

export function createRepositoryGraph(
  { commits, branches, tags, stashes, status }: GraphInputs,
  metadata: Omit<RepositoryGraph, 'nodes' | 'edges'>,
): RepositoryGraph {
  const { headHash, currentBranch, state, rebaseProgress } = metadata;
  const nodes = new Map<string, GraphNode>();
  const edges: GraphEdge[] = [];

  function connect(source: string, target: string | undefined, kind: GraphEdge['kind'], label = '') {
    if (target) edges.push({ id: source + '->' + target, source, target, kind, label });
  }

  const byHash = new Map<string, string>();
  for (const commit of commits) {
    byHash.set(commit.hash, commit.hash);
    byHash.set(commit.shortHash, commit.hash);
  }

  const commitBranches = groupByTarget(branches, b => byHash.get(b.tipHash));
  const commitTags = groupByTarget(tags, t => byHash.get(t.targetHash));
  for (const commit of commits) {
    const branchesOnCommit = branchLabels(commitBranches.get(commit.hash) ?? []);
    const tagsOnCommit = commitTags.get(commit.hash)?.map(tag => tag.name) ?? [];

    const commitNode: GraphNode = {
      id: commit.hash,
      kind: 'commit',
      label: commit.message,
      isHead: commit.hash === headHash,
      isCurrentBranch: branchesOnCommit.includes(currentBranch ?? ''),
      data: {
        kind: 'commit',
        hash: commit.hash,
        shortHash: commit.shortHash,
        message: commit.message,
        author: commit.author,
        authorEmail: commit.authorEmail,
        timestamp: commit.timestamp,
        parentHashes: commit.parentHashes,
        branches: branchesOnCommit,
        tags: tagsOnCommit,
        filesChanged: 0, // Lazy-loaded for performance
        isOrphaned: commit.isOrphaned === true,
      } satisfies CommitNodeData,
    };

    nodes.set(commit.hash, commitNode);
    for (const parentHash of commit.parentHashes) connect(commit.hash, parentHash, 'parent');
  }

  for (const branch of branches) {
    const branchNode: GraphNode = {
      id: `branch:${branch.name}`,
      kind: branch.isRemote ? 'remote-branch' : 'branch',
      label: branch.name,
      isHead: false,
      isCurrentBranch: branch.isCurrent,
      data: {
        kind: 'branch',
        name: branch.name,
        isRemote: branch.isRemote,
        isCurrent: branch.isCurrent,
        upstream: branch.upstream,
        tipCommitHash: branch.tipHash,
        aheadBehind: branch.aheadBehind,
      } satisfies BranchNodeData,
    };
    nodes.set(branchNode.id, branchNode);
    connect(branchNode.id, byHash.get(branch.tipHash), 'branch-tip', branch.name);
  }

  for (const tag of tags) {
    const tagNode: GraphNode = {
      id: `tag:${tag.name}`,
      kind: 'tag',
      label: tag.name,
      isHead: false,
      isCurrentBranch: false,
      data: {
        kind: 'tag',
        name: tag.name,
        targetHash: tag.targetHash,
        message: tag.message,
        tagger: tag.tagger,
        date: tag.date,
      } satisfies TagNodeData,
    };
    nodes.set(tagNode.id, tagNode);
    connect(tagNode.id, byHash.get(tag.targetHash), 'tag-target', tag.name);
  }

  for (const stash of stashes) {
    const stashNode: GraphNode = {
      id: `stash:${stash.index}`,
      kind: 'stash',
      label: stash.message,
      isHead: false,
      isCurrentBranch: false,
      data: {
        kind: 'stash',
        index: stash.index,
        message: stash.message,
        parentHash: stash.parentHash,
        timestamp: stash.timestamp,
      } satisfies StashNodeData,
    };
    nodes.set(stashNode.id, stashNode);
    connect(stashNode.id, byHash.get(stash.parentHash), 'stash-parent');
  }

  const wdNode: GraphNode = {
    id: 'working-directory',
    kind: 'working-directory',
    label: 'Working Directory',
    isHead: false,
    isCurrentBranch: false,
    data: {
      kind: 'working-directory',
      modified: status.modified,
      staged: status.staged,
      untracked: status.untracked,
      conflicted: status.conflicted,
    } satisfies WorkingDirectoryNodeData,
  };
  nodes.set(wdNode.id, wdNode);
  if (state === 'rebasing') {
    const rebaseNode: GraphNode = {
      id: 'rebase-state',
      kind: 'rebase-state',
      label: `Rebase (${rebaseProgress?.currentStep ?? 1}/${rebaseProgress?.totalSteps ?? '?'})`,
      isHead: false,
      isCurrentBranch: false,
      data: {
        kind: 'rebase-state',
        onto: rebaseProgress?.onto ?? '',
        currentStep: rebaseProgress?.currentStep ?? 1,
        totalSteps: rebaseProgress?.totalSteps ?? 1,
      } satisfies RebaseStateNodeData,
    };
    nodes.set(rebaseNode.id, rebaseNode);
    const onto = rebaseProgress?.onto && byHash.get(rebaseProgress.onto);
    connect(rebaseNode.id, onto || headHash, 'parent', 'rebasing onto');
  }

  return { ...metadata, nodes, edges };
}
