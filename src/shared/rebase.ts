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
