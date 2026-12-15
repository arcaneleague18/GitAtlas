import * as vscode from 'vscode';
import type { ActionArgs, ActionKind, GraphNode } from './types.js';

const confirmations = {
  reset: 'Reset (Hard)',
  'delete-branch': 'Delete Branch',
  'delete-commit': 'Delete Commit',
} as const;

const tagPrompts = {
  'push-tag': 'Select tag to push to remote',
  'delete-tag': 'Select tag to delete',
  'delete-remote-tag': 'Select tag to delete from remote',
};

async function selectTag(action: keyof typeof tagPrompts, node: GraphNode, args: ActionArgs) {
  if (args.tagName) return args.tagName;
  if (node.kind === 'tag') return node.label;
  const tags = node.data.kind === 'commit' ? node.data.tags : [];
  if (tags.length === 1) return tags[0];
  if (tags.length) return vscode.window.showQuickPick(tags, { placeHolder: tagPrompts[action] });
  if (action === 'push-tag') {
    return vscode.window.showInputBox({ prompt: 'Enter tag name to push', placeHolder: 'v1.0.0' });
  }
  return undefined;
}

// Graph nodes are shared snapshots. A cancelled or concurrent prompt must never
// leave inputs on the node for a subsequent request to consume.
export async function prepareAction(
  action: ActionKind,
  node: GraphNode,
  args: ActionArgs = {}
): Promise<ActionArgs | undefined> {
  switch (action) {
    case 'reset':
    case 'delete-branch':
    case 'delete-commit': {
      const confirm = confirmations[action];
      const choice = await vscode.window.showWarningMessage(
        `Are you sure you want to perform a ${action} on ${action === 'delete-branch' ? args.branchName ?? node.label : node.label}? This action cannot be easily undone.`,
        { modal: true },
        confirm
      );
      return choice === confirm ? args : undefined;
    }
    case 'branch':
    case 'create-tracking-branch': {
      const tracking = action === 'create-tracking-branch';
      if (tracking && args.branchName?.trim()) return args;
      const value = tracking ? node.label.replace(/^[^/]+\//, '') : undefined;
      const branchName = (await vscode.window.showInputBox({
        prompt: tracking ? `Enter local branch name to track "${node.label}"` : 'Enter new branch name',
        value,
        placeHolder: value ?? 'feature/my-new-branch',
        validateInput: input => input.trim() ? null : 'Branch name cannot be empty',
      }))?.trim();
      return branchName ? { ...args, branchName } : undefined;
    }
    case 'create-tag': {
      if (args.tagName) return args;
      const tagName = await vscode.window.showInputBox({
        prompt: 'Enter tag name', placeHolder: 'v1.0.0',
      });
      if (!tagName) return undefined;
      const tagMessage = await vscode.window.showInputBox({
        prompt: 'Enter tag message (leave empty for lightweight tag)',
        placeHolder: 'Release version 1.0.0',
      });
      return tagMessage === undefined ? undefined : { ...args, tagName, tagMessage: tagMessage || undefined };
    }
    case 'push-tag':
    case 'delete-tag':
    case 'delete-remote-tag': {
      if (action === 'push-tag' && args.allTags?.length) return args;
      const tagName = await selectTag(action, node, args);
      return tagName ? { ...args, tagName } : undefined;
    }
    case 'commit':
    case 'reword': {
      const reword = action === 'reword';
      const message = (await vscode.window.showInputBox({
        prompt: reword ? 'Enter new commit message' : 'Enter commit message',
        placeHolder: reword ? 'New commit message' : 'feat: add awesome feature',
        value: reword && node.data.kind === 'commit' ? node.data.message : undefined,
        validateInput: value => value.trim() ? null : 'Commit message cannot be empty',
      }))?.trim();
      return message ? { ...args, message } : undefined;
    }
    case 'stash': {
      const message = await vscode.window.showInputBox({
        prompt: 'Enter stash message (optional)', placeHolder: 'Work in progress',
      });
      return message === undefined ? undefined : { ...args, message: message || undefined };
    }
    default:
      return args;
  }
}
