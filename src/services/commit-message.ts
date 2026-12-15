import * as vscode from 'vscode';
import type { GitService } from './git.service.js';
import type { RawStatus } from '../engine/types.js';

export async function generateCommitMessage(git: Pick<GitService, 'getStatus' | 'exec'>): Promise<string> {
  const status = await git.getStatus();
  const hasStaged = status.staged.length > 0;
  const hasModified = status.modified.length > 0;
  const untracked = status.untracked;

  if (!hasStaged && !hasModified && untracked.length === 0) {
    return 'chore: commit changes';
  }

  // The file list still supports a suggestion when a diff cannot be read.
  let diff = await git.exec(hasStaged ? ['diff', '--cached'] : ['diff']).catch(() => '');

  // Limit diff size to avoid token limits
  if (diff.length > 10000) {
    diff = diff.substring(0, 10000) + '\n... (diff truncated)';
  }

  const context = `Diff:\n${diff}\nUntracked files:\n${untracked.join('\n')}`;

  try {
    const models = await vscode.lm.selectChatModels();
    const model = models.find(m => m.vendor === 'copilot' && m.family === 'gpt-4o') || models[0];

    if (model) {
      const prompt = `You are an expert developer. Generate a concise, conventional commit message based on the following changes. Do NOT wrap the output in quotes or markdown blocks. Just return the commit message text. Use the format "type: description".

${context}`;

      const response = await model.sendRequest([
        vscode.LanguageModelChatMessage.User(prompt)
      ]);

      let result = '';
      for await (const chunk of response.text) {
        result += chunk;
      }

      return result.trim().replace(/^['"`]+|['"`]+$/g, '');
    }
  } catch (e) {
    console.error('Failed to generate commit message with LM:', e);
  }

  return fallbackMessage(status);
}

function fallbackMessage(status: RawStatus): string {
  const files = [
    ...status.staged.map((f) => f.path),
    ...status.modified.map((f) => f.path),
    ...status.untracked,
  ];

  const mainFile = files[0]!;
  const basename = mainFile.split(/[/\\]/).pop() || mainFile;

  let prefix = 'feat';
  if (mainFile.includes('css') || mainFile.includes('style')) prefix = 'style';
  else if (mainFile.includes('test') || mainFile.includes('spec')) prefix = 'test';
  else if (mainFile.includes('doc') || mainFile.endsWith('.md')) prefix = 'docs';
  else if (mainFile.includes('config') || mainFile.endsWith('.json')) prefix = 'chore';
  return `${prefix}: update ${basename}${files.length > 1 ? ` and ${files.length - 1} other file${files.length > 2 ? 's' : ''}` : ''}`;
}
