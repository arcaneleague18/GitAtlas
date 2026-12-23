import type { RebaseAction, RebaseCommitItem } from './graph.js';

export function needsPreviousCommit(action: RebaseAction): boolean {
  return action === 'squash' || action === 'fixup';
}

// Git cannot fold the first retained commit into a dropped predecessor.
export function normalizeRebase(items: readonly RebaseCommitItem[]): RebaseCommitItem[] {
  const first = items.findIndex(item => item.action !== 'drop');
  return items.map((item, index) =>
    index === first && needsPreviousCommit(item.action) ? { ...item, action: 'pick' } : item
  );
}

export function applyRebaseAction(items: RebaseCommitItem[], selected: ReadonlySet<string>, action: RebaseAction) {
  const group = items.filter(item => selected.has(item.hash));
  if (!group.length) return items;
  if (needsPreviousCommit(action)) {
    if (group.length < 2) return items;
    const index = items.indexOf(group[0]!);
    const rest = items.filter(item => !selected.has(item.hash));
    rest.splice(index, 0, ...group.map((item, i): RebaseCommitItem => ({
      ...item, action: i ? action : 'pick',
    })));
    return rest;
  }
  return normalizeRebase(items.map(item => selected.has(item.hash)
    ? { ...item, action, newMessage: action === 'reword' ? item.newMessage ?? item.subject : item.newMessage }
    : item));
}
