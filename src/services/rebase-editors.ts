import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { normalizeRebase } from '../shared/rebase.js';
import type { RebaseCommitItem } from '../engine/types.js';

type RunWithEditors = (env: Record<string, string>) => Promise<void>;

// Git invokes editors via sh even on Windows. Use forward slashes and quote
// literal paths so a temp directory containing shell characters still works.
function shellPath(file: string): string {
  return "'" + file.replace(/\\/g, '/').replace(/'/g, "'\\''") + "'";
}

async function withEditors(
  prepare: (dir: string) => Promise<{ sequence: string; editor?: string }>,
  run: RunWithEditors,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'git-atlas-'));
  try {
    const { sequence, editor } = await prepare(dir);
    const script = join(dir, 'sequence.sh');
    await writeFile(script, 'set -e\n' + sequence + '\n');
    await run({ GIT_SEQUENCE_EDITOR: 'sh ' + shellPath(script), GIT_EDITOR: editor ?? 'true' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

export function withRewordEditor(hash: string, message: string, run: RunWithEditors): Promise<void> {
  if (!/^[a-f0-9]+$/i.test(hash)) throw new Error('Invalid commit hash.');
  return withEditors(async dir => {
    const messageFile = join(dir, 'message');
    const editor = join(dir, 'edit.sh');
    await writeFile(messageFile, message);
    await writeFile(editor, 'cp ' + shellPath(messageFile) + ' "$1"\n');
    return {
      // Git chooses unique object prefixes and can abbreviate todo commands.
      // Refuse to run a modified plan unless exactly one entry matched.
      sequence: `awk -v target="${hash}" '
        ($1 == "pick" || $1 == "p") && index(target, $2) == 1 {
          sub(/^[^ ]+ /, "reword "); matches++
        }
        ($1 == "merge" || $1 == "m") && $2 == "-C" && index(target, $3) == 1 {
          sub(/ -C /, " -c "); matches++
        }
        { print }
        END { if (matches != 1) exit 1 }
      ' "$1" > ${shellPath(join(dir, 'todo'))}
cp ${shellPath(join(dir, 'todo'))} "$1"`,
      editor: 'sh ' + shellPath(editor),
    };
  }, run);
}

export function withTodoEditor(items: RebaseCommitItem[], run: RunWithEditors): Promise<void> {
  return withEditors(async dir => {
    const todo: string[] = [];
    const copies: string[] = [];
    for (const item of normalizeRebase(items.filter(i => i.shortHash?.trim()))) {
      if (!/^[a-f0-9]+$/i.test(item.shortHash)) throw new Error('Invalid commit hash.');
      const subject = item.subject.replace(/[\r\n]/g, ' ');
      const target = item.shortHash + ' ' + subject;
      if (item.action === 'reword' && item.newMessage && item.newMessage.trim() !== subject.trim()) {
        // Git can pause for hours before executing an amend. Keep its message
        // beside git-rebase-todo so Git owns it through continue and abort.
        const name = 'git-atlas-message-' + copies.length;
        const file = join(dir, name);
        await writeFile(file, item.newMessage.trim());
        copies.push(`cp ${shellPath(file)} "$(dirname "$1")/${name}"`);
        todo.push('pick ' + target, `exec git commit --amend -F "$(git rev-parse --git-path rebase-merge)/${name}"`);
      } else {
        todo.push(item.action + ' ' + target);
      }
    }
    if (!todo.length) throw new Error('No valid commits to rebase.');
    const todoFile = join(dir, 'todo');
    await writeFile(todoFile, todo.join('\n') + '\n');
    return { sequence: [...copies, 'cp ' + shellPath(todoFile) + ' "$1"'].join('\n') };
  }, run);
}
