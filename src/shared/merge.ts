import type { MergeStrategy } from './graph.js';

export function mergeCommands(ref: string, strategy?: MergeStrategy, message?: string): string[][] {
  const subject = message?.trim();
  if (strategy === 'squash') {
    // Git stages a squash without creating MERGE_HEAD. A separate commit records the result.
    return [['merge', '--squash', '--', ref], ['commit', '-m', subject || 'Squash merge ' + ref]];
  }

  const args = ['merge'];
  if (strategy === 'no-ff' || strategy === 'ff-only') args.push('--' + strategy);
  if (subject) args.push('-m', subject);
  return [[...args, ref]];
}
