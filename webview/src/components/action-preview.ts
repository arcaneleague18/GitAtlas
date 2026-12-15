import type { ActionArgs, ActionKind, NodeDetails } from '../types';
import { mergeCommands } from '../../../src/shared/merge';

export const ACTION_ICONS: Partial<Record<ActionKind, string>> = {
  switch: '↗',
  branch: '⎇',
  merge: '⤵',
  rebase: '⤴',
  'rebase-interactive': '⚙',
  'cherry-pick': '🍒',
  reset: '⟲',
  'reset-soft': '⟲',
  'reset-mixed': '⟲',
  revert: '↩',
  push: '↑',
  fetch: '↓',
  commit: '✓',
  'delete-branch': '✕',
  'create-tag': '🏷',
  'push-tag': '↑',
  'delete-tag': '✕',
  'delete-remote-tag': '✕',
  stash: '📦',
  'apply-stash': '📤',
  'pop-stash': '📤',
  'reword': '✏️',
  'rebase-continue': '►',
  'rebase-skip': '»',
  'rebase-abort': '✕',
  'create-tracking-branch': '⎇',
};

interface ImpactLine {
  icon: string;
  text: string;
}

export function getGraphImpact(
  kind: ActionKind,
  details: NodeDetails,
  shortHead: string,
  currentBranch: string | null,
  targetShort: string,
  args: ActionArgs
): ImpactLine[] {
  const branchDisplay = currentBranch ?? `detached at ${shortHead}`;

  switch (kind) {
    case 'create-tracking-branch': {
      const name = args.branchName || details.label.replace(/^[^/]+\//, '');
      return [
        { icon: '⎇', text: `A new local branch "${name}" will be created tracking ${details.label}` },
        { icon: '●', text: `Upstream will be set to ${details.label} for push/pull synchronization` },
        { icon: args.switch ? '→' : '●', text: args.switch ? `HEAD will switch to "${name}"` : `Current branch (${branchDisplay}) remains checked out` },
      ];
    }
    case 'switch':
      return [
        { icon: '→', text: `HEAD will move from ${branchDisplay} to ${details.label}` },
        { icon: '📂', text: 'Working directory files will be updated to match' },
      ];

    case 'branch':
      return [
        { icon: '⎇', text: `A new branch will be created at commit ${targetShort}` },
        { icon: '●', text: 'No changes to your current working directory' },
      ];

    case 'merge':
      return [
        { icon: '⤵', text: `${details.label} will be merged into ${branchDisplay}` },
        { icon: '●', text: args.mergeStrategy === 'squash' ? 'One single-parent commit will be created. The source branch stays unchanged.' : 'Git will fast-forward or create a merge commit according to the strategy.' },
        { icon: '📂', text: 'Working directory may have conflicts to resolve' },
      ];

    case 'rebase':
      return [
        { icon: '⤴', text: `Current branch will be replayed on top of ${details.label}` },
        { icon: '●', text: 'Commit hashes will change (history rewrite)' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'rebase-interactive':
      return [
        { icon: '⚙', text: `Interactive rebase session replaying commits onto ${details.label}` },
        { icon: '●', text: 'You can reorder, squash, edit, reword, or drop individual commits' },
        { icon: '⚠', text: 'Commit hashes will change (history rewrite)' },
      ];

    case 'cherry-pick':
      return [
        { icon: '🍒', text: `Commit ${targetShort} will be copied onto ${branchDisplay}` },
        { icon: '●', text: 'A new commit with the same changes will be created' },
      ];

    case 'revert':
      return [
        { icon: '↩', text: `Changes from ${targetShort} will be undone` },
        { icon: '●', text: 'A new revert commit will be created on the current branch' },
      ];

    case 'reset':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '🗑', text: 'All commits after this point become unreachable' },
        { icon: '⚠', text: 'Working directory changes will be LOST (hard reset)' },
      ];

    case 'reset-soft':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '📋', text: 'All changes will remain staged (ready to commit)' },
      ];

    case 'reset-mixed':
      return [
        { icon: '⟲', text: `HEAD will move back to ${targetShort}` },
        { icon: '📂', text: 'All changes will be unstaged but preserved in working directory' },
      ];

    case 'delete-branch':
      return [
        { icon: '✕', text: `Branch ${args.branchName ?? details.label} will be deleted` },
        { icon: '●', text: 'Commits unique to this branch may become unreachable' },
      ];

    case 'create-tag': {
      const name = args.tagName ? ` "${args.tagName}"` : '';
      return [
        { icon: '🏷', text: `Tag${name} will be created at commit ${targetShort}` },
        { icon: '●', text: 'Tags are permanent markers in the history' },
      ];
    }

    case 'push-tag': {
      const tagText = args.allTags?.length ? 'All tags on this commit' : `Tag "${args.tagName || '<tag>'}"`;
      const remote = args.remote || 'origin';
      return [
        { icon: '↑', text: `${tagText} will be pushed to remote (${remote})` },
        { icon: '☁', text: 'Remote repository will be updated with the tag' },
      ];
    }

    case 'delete-tag': {
      const tagText = args.tagName ? ` "${args.tagName}"` : '';
      return [
        { icon: '✕', text: `Local tag${tagText} will be deleted` },
        { icon: '●', text: 'Commits in history remain unaffected' },
      ];
    }

    case 'delete-remote-tag': {
      const tagText = args.tagName ? ` "${args.tagName}"` : '';
      const remote = args.remote || 'origin';
      return [
        { icon: '✕', text: `Tag${tagText} will be deleted from remote (${remote})` },
        { icon: '☁', text: 'Remote repository will no longer reference this tag' },
      ];
    }

    case 'push':
      return [
        { icon: '↑', text: `Local commits will be pushed to the remote` },
        {
          icon: '☁',
          text: args.setUpstream
            ? 'Remote branch will be published and configured as upstream'
            : 'Remote branch will be updated to match local',
        },
      ];

    case 'fetch':
      return [
        { icon: '↓', text: 'Latest changes will be downloaded from remote' },
        { icon: '●', text: 'No changes to your local branches or working directory' },
      ];

    case 'stash':
      return [
        { icon: '📦', text: 'Your uncommitted changes will be saved temporarily' },
        { icon: '📂', text: 'Working directory will be cleaned to match HEAD' },
      ];

    case 'apply-stash':
    case 'pop-stash':
      return [
        { icon: '📤', text: 'Stashed changes will be restored to working directory' },
        { icon: kind === 'pop-stash' ? '🗑' : '●', text: kind === 'pop-stash' ? 'The stash entry will be removed' : 'The stash entry will be kept' },
      ];

    case 'commit':
      return [
        { icon: '✓', text: 'A new commit will be created from staged changes' },
        { icon: '●', text: `It will become the new HEAD on ${branchDisplay}` },
      ];

    case 'delete-commit':
      return [
        { icon: '✕', text: `Commit ${targetShort} will be removed from history` },
        { icon: '●', text: 'Subsequent commits will be rebased' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'reword':
      return [
        { icon: '✏️', text: `The message of commit ${targetShort} will be rewritten` },
        { icon: '●', text: 'Commit hash will change (history rewrite)' },
        { icon: '⚠', text: 'Force push may be needed if already pushed' },
      ];

    case 'rebase-continue':
      return [
        { icon: '►', text: 'Staged resolutions will be committed and next rebase step executed' },
        { icon: '●', text: 'Rebase will continue until all steps are complete or another conflict arises' },
      ];

    case 'rebase-skip':
      return [
        { icon: '»', text: 'The patch for the current commit will be skipped and omitted from history' },
        { icon: '●', text: 'Rebase sequence will proceed directly to the next commit' },
      ];

    case 'rebase-abort':
      return [
        { icon: '✕', text: 'The in-progress rebase operation will be aborted' },
        { icon: '⟲', text: 'Working tree and branch HEAD will be restored to pre-rebase state' },
      ];

    default:
      return [
        { icon: '⚡', text: `${kind} will be executed on ${details.label}` },
      ];
  }
}

/**
 * Returns the exact git commands that will be executed for a given action.
 */
export function getGitCommands(
  kind: ActionKind,
  details: NodeDetails,
  currentBranch: string | null,
  headHash: string,
  actionArgs: ActionArgs
): string[] {
  const { pushMode, mergeStrategy, mergeMessage } = actionArgs;
  const shortHash = details.hash?.substring(0, 7) ?? details.label;
  const label = details.label;
  // For actions that accept either a branch name or a commit hash,
  // use the branch name if the node is a branch, otherwise use the hash.
  const isBranch = details.kind === 'branch' || details.kind === 'remote-branch';
  const ref = isBranch ? label : shortHash;

  switch (kind) {
    case 'switch':
      // Branches use `git switch`, commits use `git switch --detach`
      return isBranch
        ? [`git switch ${ref}`]
        : [`git switch --detach ${ref}`];

    case 'branch':
      return [`git branch <name> ${shortHash}`];

    case 'create-tracking-branch': {
      const localName = actionArgs.branchName || label.replace(/^[^/]+\//, '');
      const shouldSwitch = actionArgs.switch !== false;
      return shouldSwitch
        ? [`git switch -c ${localName} --track ${label}`]
        : [`git branch --track ${localName} ${label}`];
    }

    case 'delete-branch':
      return [`git branch -D ${actionArgs.branchName ?? label}`];

    case 'delete-remote-branch': {
      const parts = label.split('/');
      const remote = parts[0];
      const branch = parts.slice(1).join('/');
      return [`git push ${remote} --delete ${branch}`];
    }

    case 'merge':
      return mergeCommands(isBranch ? label : details.hash || ref, mergeStrategy, mergeMessage)
        .map(args => 'git ' + args.map((arg, i) => args[i - 1] === '-m' ? JSON.stringify(arg) : arg).join(' '));

    case 'rebase':
    case 'rebase-interactive': {
      const flags = kind === 'rebase-interactive' ? ['-i'] : [];
      if (actionArgs.autostash) flags.push('--autostash');
      if (actionArgs.rebaseMerges) flags.push('--rebase-merges');
      const flagStr = flags.length > 0 ? ` ${flags.join(' ')}` : '';
      return [`git rebase${flagStr} ${ref}`];
    }

    case 'rebase-continue':
      return ['git rebase --continue'];

    case 'rebase-skip':
      return ['git rebase --skip'];

    case 'rebase-abort':
      return ['git rebase --abort'];

    case 'cherry-pick':
      return [`git cherry-pick ${shortHash}`];

    case 'revert':
      return [`git revert ${shortHash}`];

    case 'reset':
      return [`git reset --hard ${shortHash}`];

    case 'reset-soft':
      return [`git reset --soft ${shortHash}`];

    case 'reset-mixed':
      return [`git reset --mixed ${shortHash}`];

    case 'create-tag': {
      const name = actionArgs.tagName || '<name>';
      const msg = actionArgs.tagMessage;
      if (msg) {
        return [`git tag -a ${name} -m "${msg.replace(/"/g, '\\"')}" ${shortHash}`];
      }
      return [`git tag ${name} ${shortHash}`];
    }

    case 'push-tag': {
      const remote = actionArgs.remote || 'origin';
      if (actionArgs.allTags && Array.isArray(actionArgs.allTags) && actionArgs.allTags.length > 0) {
        return [`git push ${remote} ${actionArgs.allTags.join(' ')}`];
      }
      const tag = actionArgs.tagName || '<tag>';
      return [`git push ${remote} ${tag}`];
    }

    case 'delete-tag': {
      const tag = actionArgs.tagName || '<tag>';
      return [`git tag -d ${tag}`];
    }

    case 'delete-remote-tag': {
      const remote = actionArgs.remote || 'origin';
      const tag = actionArgs.tagName || '<tag>';
      return [`git push ${remote} --delete ${tag}`];
    }

    case 'commit': {
      const msg = actionArgs.message ? actionArgs.message.replace(/"/g, '\\"') : '<message>';
      const date = actionArgs.date;
      if (date) {
        return [`git commit --date="${date}" -m "${msg}"`];
      }
      return [`git commit -m "${msg}"`];
    }

    case 'stash':
      return [`git stash push -m "<message>"`];

    case 'apply-stash':
      return [`git stash apply stash@{${details.stashIndex ?? 0}}`];

    case 'pop-stash':
      return [`git stash pop stash@{${details.stashIndex ?? 0}}`];

    case 'stash-drop':
      return [`git stash drop stash@{${details.stashIndex ?? 0}}`];

    case 'push': {
      const pushFlag = pushMode === 'force' ? ' --force' : pushMode === 'force-with-lease' ? ' --force-with-lease' : '';
      const targetBranch = actionArgs.branch || (isBranch ? label : currentBranch) || currentBranch;
      const remote = actionArgs.remote || 'origin';
      const setUpstream = actionArgs.setUpstream ? ' --set-upstream' : '';
      return targetBranch
        ? [`git push${setUpstream} ${remote} ${targetBranch}${pushFlag}`]
        : [`git push${pushFlag}`];
    }

    case 'fetch':
      return [`git fetch --all`];

    case 'delete-commit':
      return [
        `git rebase --onto ${shortHash}^ ${shortHash}`,
      ];

    case 'reword':
      // HEAD commit: simple amend; non-HEAD: interactive rebase
      if (details.hash && details.hash === headHash) {
        return [
          `git commit --amend -m "<new message>"`,
        ];
      }
      return [
        `GIT_SEQUENCE_EDITOR="sed -i 's/^pick ${shortHash}/reword ${shortHash}/'" git rebase -i ${shortHash}^`,
        `git commit --amend -m "<new message>"`,
        `git rebase --continue`,
      ];

    default:
      return [`git ${kind} ${ref}`];
  }
}
