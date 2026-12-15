import type { GitService } from '../services/git.service.js';

const indexActions = ['stage-file', 'unstage-file', 'stage-all', 'unstage-all'];
const keepFiles = [...indexActions, 'commit', 'amend', 'reset-soft', 'reset-mixed'];
const supported = [...keepFiles, 'switch', 'branch', 'delete-branch', 'merge', 'squash merge',
  'rebase', 'interactive rebase', 'reword', 'cherry-pick', 'revert', 'reset'];

type Snapshot = Awaited<ReturnType<GitService['historySnapshot']>>;
type Step = { action: string; before: Snapshot; after: Snapshot; branch?: string };
const same = (a: Snapshot, b: Snapshot) => JSON.stringify(a) === JSON.stringify(b);

function describe(action: string, before: Snapshot, after: Snapshot): Step | undefined {
  if (same(before, after)) return;
  const step = { action, before, after };
  const refs = new Set([...Object.keys(before.refs), ...Object.keys(after.refs)]);
  const changed = [...refs].filter(ref => before.refs[ref] !== after.refs[ref]);
  if (action === 'switch') {
    if (!changed.length && !before.status && !after.status) return step;
    return;
  }
  if (before.ref !== after.ref) return;
  if (action === 'branch' || action === 'delete-branch') {
    const [branch] = changed;
    const created = action === 'branch';
    if (changed.length === 1 && branch.startsWith('refs/heads/') &&
        !(created ? before : after).refs[branch] && before.head === after.head &&
        before.tree === after.tree && before.status === after.status &&
        !(created ? after : before).configured.includes(branch)) return { ...step, branch };
    return;
  }
  if (changed.some(ref => ref !== before.ref)) return;
  if (indexActions.includes(action) && (before.head !== after.head || before.tree === after.tree)) return;
  if (!indexActions.includes(action) && before.head === after.head) return;
  if (!keepFiles.includes(action) && (before.status || after.status)) return;
  return step;
}

export class ActionHistory {
  private step?: Step;
  private direction: 'undo' | 'redo' = 'undo';
  private busy = false;
  private revision = 0;

  constructor(private readonly git: GitService) {}

  get available() {
    if (!this.step || this.busy) return undefined;
    return { revision: this.revision, direction: this.direction, label: this.step.action.replaceAll('-', ' ') };
  }

  private async snapshot() {
    try {
      return await this.git.historySnapshot();
    } catch {
      // Unborn HEADs and in-progress operations cannot be replayed.
      return undefined;
    }
  }

  async run<T>(action: string, execute: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Another Git action is running.');
    this.busy = true;
    const previous = this.step;
    this.step = undefined;
    try {
      const before = supported.includes(action) ? await this.snapshot() : undefined;
      const result = await execute();
      if (before) {
        const after = await this.snapshot();
        if (after && same(before, after)) this.step = previous;
        else if (after) {
          this.step = describe(action, before, after);
          this.revision++;
          this.direction = 'undo';
        }
      }
      return result;
    } finally {
      this.busy = false;
    }
  }

  async restore(direction: 'undo' | 'redo', revision = this.revision) {
    if (!this.step || this.busy || revision !== this.revision || this.direction !== direction) throw new Error('Action no longer available.');
    const { action, before, after, branch } = this.step;
    const [from, to] = direction === 'undo' ? [after, before] : [before, after];
    this.busy = true;
    const git = this.git;
    try {
      if (!same(await git.historySnapshot(), from)) throw new Error('Repository changed. Undo/redo cancelled.');
      if (branch) {
        if (to.refs[branch]) await git.exec(['update-ref', branch, to.refs[branch], '']);
        else await git.exec(['update-ref', '-d', branch, from.refs[branch]]);
      } else if (action === 'switch') {
        await git.exec(['switch', '--no-overwrite-ignore', ...(to.ref ? [to.ref.slice('refs/heads/'.length)] : ['--detach', to.head])]);
      } else {
        // Two-tree checkout rejects local edits and untracked collisions. Never hard reset.
        const trees = (a: Snapshot, b: Snapshot) => keepFiles.includes(action)
          ? ['read-tree', b.tree] : ['read-tree', '-m', '-u', a.tree, b.tree];
        if (from.tree !== to.tree) await git.exec(trees(from, to));
        if (from.head !== to.head) {
          try {
            await git.exec(['update-ref', '-m', 'Git Atlas ' + direction + ' ' + action, from.ref || 'HEAD', to.head, from.head]);
          } catch (error) {
            if (from.tree !== to.tree) await git.exec(trees(to, from));
            throw error;
          }
        }
      }
      if (!same(await git.historySnapshot(), to)) throw new Error('Repository differs after restore. Inspect Git status before continuing.');
      this.revision++;
      this.direction = direction === 'undo' ? 'redo' : 'undo';
    } catch (error) {
      this.step = undefined;
      throw error;
    } finally {
      this.busy = false;
    }
  }
}
