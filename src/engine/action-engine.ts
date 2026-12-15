import type {
  GraphNode,
  RepositoryGraph,
  ValidAction,
  CommitNodeData,
} from './types.js';

export function getValidActions(
  nodeId: string,
  graph: RepositoryGraph
): ValidAction[] {
  const node = graph.nodes.get(nodeId);
  if (!node) return [];

  switch (node.kind) {
    case 'commit':
      return getCommitActions(node, graph);
    case 'branch':
      return getBranchActions(node, graph);
    case 'remote-branch':
      return getRemoteBranchActions(node, graph);
    case 'tag':
      return getTagActions(node);
    case 'stash':
      return getStashActions();
    case 'working-directory':
      return getWorkingDirectoryActions(graph);
    case 'rebase-state':
      return getRebaseStateActions(graph);
    default:
      return [];
  }
}

function operationInProgress(graph: RepositoryGraph): boolean {
  return graph.state === 'merging' || graph.state === 'rebasing' || graph.state === 'cherry-picking';
}

function isProtectedBranch(name: string): boolean {
  return name === 'main' || name === 'master';
}

function availability(reason?: string) {
  return { enabled: !reason, disabledReason: reason };
}

function integrationActions(node: GraphNode, graph: RepositoryGraph): ValidAction[] {
  const isCommit = node.kind === 'commit';
  const current = isCommit ? node.isHead : node.isCurrentBranch;
  const destination = graph.currentBranch || 'HEAD';
  const target = isCommit ? 'this commit' : node.label;
  const rebaseLabel = isCommit ? 'onto Here' : node.kind === 'remote-branch' ? 'onto Remote' : 'Current onto This';
  const blocked = operationInProgress(graph) ? 'Resolve current operation first' : undefined;
  const reason = current ? (isCommit ? 'Cannot rebase onto the current commit' : 'Cannot rebase a branch onto itself') : undefined;
  const actions: ValidAction[] = [];
  if (!isCommit) {
    const mergeReason = current ? 'Cannot merge a branch into itself' : undefined;
    actions.push({
      kind: 'merge', label: 'Merge into Current',
      description: mergeReason ?? `Merge ${target} into ${destination}`,
      ...availability(mergeReason ?? blocked), isDangerous: false,
    });
  }
  for (const interactive of [false, true]) {
    actions.push({
      kind: interactive ? 'rebase-interactive' : 'rebase',
      label: (interactive ? 'Interactive Rebase ' : 'Rebase ') + rebaseLabel,
      description: reason ?? (interactive ? 'Interactively rebase ' : 'Rebase ') + destination + ' onto ' + target,
      ...availability(reason ?? blocked), isDangerous: true,
    });
  }
  return actions;
}

function getCommitActions(node: GraphNode, graph: RepositoryGraph): ValidAction[] {
  const data = node.data as CommitNodeData;
  const actions: ValidAction[] = [];

  const isHead = node.id === graph.headHash;
  const isOnCurrentBranch = node.isCurrentBranch;
  const hasTags = data.tags.length > 0;
  const isMergeCommit = data.parentHashes.length > 1;
  const isInSpecialState = operationInProgress(graph);

  actions.push({
    kind: 'switch',
    label: 'Switch',
    description: isHead
      ? 'You are already at this commit'
      : 'Switch to this commit (detached HEAD)',
    enabled: !isHead,
    disabledReason: isHead ? 'HEAD is already at this commit' : undefined,
    isDangerous: false,
  });

  actions.push({
    kind: 'branch',
    label: 'Create Branch',
    description: 'Create a new branch starting from this commit',
    enabled: true,
    isDangerous: false,
  });

  actions.push({
    kind: 'create-tag',
    label: hasTags ? 'Tag' : 'Create Tag',
    description: hasTags
      ? `Manage tags on this commit (${data.tags.join(', ')})`
      : 'Tag this commit with a name',
    enabled: true,
    isDangerous: false,
    args: { tags: data.tags },
  });

  actions.push({
    kind: 'cherry-pick',
    label: 'Cherry Pick',
    description: isHead
      ? 'Cannot cherry-pick HEAD onto itself'
      : isOnCurrentBranch
        ? 'This commit is already on the current branch'
        : 'Copy this commit onto the current branch',
    enabled: !isHead && !isOnCurrentBranch && !isInSpecialState,
    disabledReason: isHead
      ? 'Cannot cherry-pick HEAD onto itself'
      : isOnCurrentBranch
        ? 'Commit is already on the current branch'
        : isInSpecialState
          ? 'Resolve current operation first'
          : undefined,
    isDangerous: false,
  });

  const otherBranches = data.branches.filter(name =>
    name !== graph.currentBranch && graph.nodes.get('branch:' + name)?.kind === 'branch'
  );
  if (otherBranches.length || (!isHead && !isOnCurrentBranch)) {
    actions.push({
      kind: 'merge',
      label: `Merge into ${graph.currentBranch || 'HEAD'}`,
      description: `Merge ${otherBranches[0] ?? 'this commit'} into your current branch`,
      ...availability(isInSpecialState ? 'Resolve current operation first' : undefined),
      isDangerous: false,
    });
  }

  actions.push({
    kind: 'revert',
    label: 'Revert',
    description: isMergeCommit
      ? 'Create a new commit undoing this merge commit'
      : 'Create a new commit that undoes this commit\'s changes',
    enabled: !isInSpecialState,
    disabledReason: isInSpecialState ? 'Resolve current operation first' : undefined,
    isDangerous: false,
  });

  actions.push(...integrationActions(node, graph));

  const resetReason = isHead ? 'HEAD is already at this commit'
    : isInSpecialState ? 'Resolve current operation first' : undefined;
  for (const [kind, label, description] of [
    ['reset-soft', 'Reset (Soft)', 'Move branch pointer here, keep all changes staged'],
    ['reset-mixed', 'Reset (Mixed)', 'Move branch pointer here, keep changes as unstaged modifications'],
    ['reset', 'Reset (Hard)', '⚠️ Move branch pointer here and discard ALL uncommitted changes'],
  ] as const) {
    actions.push({
      kind, label, description: isHead ? 'HEAD is already here' : description,
      ...availability(resetReason), isDangerous: kind === 'reset',
    });
  }

  const deletableBranches = otherBranches.filter(name => !isProtectedBranch(name));
  for (const branch of deletableBranches) {
    actions.push({
      kind: 'delete-branch',
      args: { branchName: branch },
      label: `Delete Branch "${branch}"`,
      description: `Delete the local branch "${branch}"`,
      enabled: true,
      isDangerous: true,
    });
  }

  if (isHead && graph.currentBranch) {
    actions.push({
      kind: 'push',
      label: `Push "${graph.currentBranch}"`,
      description: `Push ${graph.currentBranch} to the remote`,
      enabled: !isInSpecialState,
      disabledReason: isInSpecialState ? 'Resolve current operation first' : undefined,
      isDangerous: false,
      args: { branch: graph.currentBranch },
    });
  }

  actions.push(data.isOrphaned ? {
    kind: 'delete-commit',
    label: 'Delete Lost Commit',
    description: 'Remove this commit from the HEAD reflog',
    enabled: true,
    isDangerous: true,
  } : {
    kind: 'delete-commit',
    label: 'Delete Commit',
    description: isMergeCommit
      ? 'Cannot delete a merge commit automatically'
      : 'Remove this commit from history (requires force push if already pushed)',
    enabled: !isMergeCommit && !isInSpecialState,
    disabledReason: isMergeCommit
      ? 'Cannot automatically delete merge commits'
      : isInSpecialState
        ? 'Resolve current operation first'
        : undefined,
    isDangerous: true,
  });

  return actions;
}

function getBranchActions(node: GraphNode, graph: RepositoryGraph): ValidAction[] {
  const actions: ValidAction[] = [];
  const isCurrent = node.isCurrentBranch;
  const isInSpecialState = operationInProgress(graph);

  actions.push({
    kind: 'switch',
    label: 'Switch',
    description: isCurrent ? 'Already on this branch' : 'Switch to this branch',
    enabled: !isCurrent,
    disabledReason: isCurrent ? 'Already on this branch' : undefined,
    isDangerous: false,
  });

  actions.push(...integrationActions(node, graph));

  actions.push({
    kind: 'delete-branch',
    label: 'Delete Branch',
    description: isCurrent
      ? 'Cannot delete the current branch'
      : isProtectedBranch(node.label)
        ? 'Cannot delete the main branch'
        : `Delete the local branch "${node.label}"`,
    enabled: !isCurrent && !isProtectedBranch(node.label),
    disabledReason: isCurrent
      ? 'Cannot delete the currently checked out branch'
      : isProtectedBranch(node.label)
        ? 'Cannot delete the main branch'
        : undefined,
    isDangerous: true,
  });

  actions.push({
    kind: 'push',
    label: 'Push',
    description: `Push ${node.label} to the remote`,
    enabled: !isInSpecialState,
    disabledReason: isInSpecialState ? 'Resolve current operation first' : undefined,
    isDangerous: false,
    args: { branch: node.label },
  });

  actions.push({
    kind: 'branch',
    label: 'Create Branch from Here',
    description: `Create a new branch from the tip of ${node.label}`,
    enabled: true,
    isDangerous: false,
  });

  return actions;
}

function getRemoteBranchActions(node: GraphNode, graph: RepositoryGraph): ValidAction[] {
  const actions: ValidAction[] = [];
  const protectedBranch = isProtectedBranch(node.label.slice(node.label.lastIndexOf('/') + 1));

  actions.push({
    kind: 'switch',
    label: 'Switch',
    description: 'Switch to this remote branch (detached HEAD)',
    enabled: true,
    isDangerous: false,
  });

  actions.push({
    kind: 'create-tracking-branch',
    label: 'Create Tracking Branch',
    description: `Create a new local branch that tracks ${node.label}`,
    enabled: true,
    isDangerous: false,
  });

  actions.push({
    kind: 'fetch',
    label: 'Fetch',
    description: 'Fetch latest changes from the remote',
    enabled: true,
    isDangerous: false,
  });

  actions.push(...integrationActions(node, graph));

  actions.push({
    kind: 'branch',
    label: 'Create Branch from Here',
    description: `Create a new local branch from ${node.label}`,
    enabled: true,
    isDangerous: false,
  });

  actions.push({
    kind: 'delete-remote-branch',
    label: 'Delete Remote Branch',
    description: protectedBranch
      ? 'Cannot delete the main remote branch'
      : `Delete the remote branch "${node.label}" from the remote server`,
    enabled: !protectedBranch,
    disabledReason: protectedBranch
      ? 'Cannot delete the main remote branch'
      : undefined,
    isDangerous: true,
  });

  return actions;
}

function getTagActions(node: GraphNode): ValidAction[] {
  const tagName = node.label;
  return [
    {
      kind: 'switch',
      label: 'Switch',
      description: 'Switch to this tag (detached HEAD)',
      enabled: true,
      isDangerous: false,
    },
    {
      kind: 'branch',
      label: 'Create Branch from Tag',
      description: 'Create a new branch starting from this tag',
      enabled: true,
      isDangerous: false,
    },
    {
      kind: 'push-tag',
      label: 'Push Tag to Remote',
      description: `Push tag "${tagName}" to remote (origin)`,
      enabled: true,
      isDangerous: false,
      args: { tagName, remote: 'origin' },
    },
    {
      kind: 'delete-tag',
      label: 'Delete Tag',
      description: `Delete local tag "${tagName}"`,
      enabled: true,
      isDangerous: true,
      args: { tagName },
    },
    {
      kind: 'delete-remote-tag',
      label: 'Delete Tag from Remote',
      description: `Delete tag "${tagName}" from remote (origin)`,
      enabled: true,
      isDangerous: true,
      args: { tagName, remote: 'origin' },
    },
  ];
}

function getStashActions(): ValidAction[] {
  return [
    {
      kind: 'apply-stash',
      label: 'Apply',
      description: 'Apply this stash without removing it',
      enabled: true,
      isDangerous: false,
    },
    {
      kind: 'pop-stash',
      label: 'Pop',
      description: 'Apply this stash and remove it from the stash list',
      enabled: true,
      isDangerous: false,
    },
    {
      kind: 'stash-drop',
      label: 'Drop',
      description: 'Permanently delete this stash',
      enabled: true,
      isDangerous: true,
    },
  ];
}

function getWorkingDirectoryActions(graph: RepositoryGraph): ValidAction[] {
  const actions: ValidAction[] = [];

  if (graph.state === 'rebasing') return getRebaseStateActions(graph);

  actions.push({
    kind: 'stash',
    label: 'Stash',
    description: 'Save your changes temporarily',
    enabled: true,
    isDangerous: false,
  });

  return actions;
}

function getRebaseStateActions(graph: RepositoryGraph): ValidAction[] {
  const wdNode = graph.nodes.get('working-directory');
  const hasConflicts = wdNode && wdNode.data.kind === 'working-directory' && wdNode.data.conflicted.length > 0;

  return [
    {
      kind: 'rebase-continue',
      label: 'Continue Rebase',
      description: hasConflicts
        ? 'Resolve and stage all conflicted files before continuing'
        : 'Continue to the next step of the rebase',
      enabled: !hasConflicts,
      disabledReason: hasConflicts ? 'Resolve and stage conflicts before continuing' : undefined,
      isDangerous: false,
    },
    {
      kind: 'rebase-skip',
      label: 'Skip This Commit',
      description: 'Skip the current commit and move to the next one',
      enabled: true,
      isDangerous: false,
    },
    {
      kind: 'rebase-abort',
      label: 'Abort Rebase',
      description: 'Cancel the rebase and restore original branch state',
      enabled: true,
      isDangerous: true,
    },
  ];
}
