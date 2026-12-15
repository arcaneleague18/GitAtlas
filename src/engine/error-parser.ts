import * as vscode from 'vscode';

export async function reportGitError(output: vscode.OutputChannel, stderr: string, action: string) {
  output.appendLine(`[Git Atlas] ${action} failed at ${new Date().toISOString()}\n${stderr}`);
  const explanation = await explainGitErrorWithAi(stderr, action);
  let message: string;
  if (explanation) {
    output.appendLine('[AI Explanation] ' + explanation);
    message = action + ' failed: ' + explanation;
  } else {
    const parsed = parseGitError(stderr, action);
    message = `${parsed.message} ${parsed.reason}\n${parsed.nextSteps}`;
  }
  const choice = await vscode.window.showErrorMessage('Git Atlas — ' + message, 'View Details');
  if (choice === 'View Details') output.show();
}

async function explainGitErrorWithAi(
  stderr: string,
  action: string
): Promise<string | null> {
  try {
    let model: vscode.LanguageModelChat | undefined;

    const copilotModels = await vscode.lm.selectChatModels({ vendor: 'copilot', family: 'gpt-4o' });
    model = copilotModels[0];

    if (!model) {
      const allModels = await vscode.lm.selectChatModels();
      model = allModels[0];
    }

    if (!model) return null;

    const prompt = `You are a Git expert assistant embedded in a VS Code extension called Git Atlas.
A user just tried to perform a Git "${action}" operation and it failed with the following error output:

\`\`\`
${stderr}
\`\`\`

In 2-3 sentences, explain in plain English:
1. WHY this error happened.
2. What the user should do next to fix it.

Be concise, friendly, and specific. Do not use bullet points, headers, or markdown formatting.
Reply ONLY with the explanation text.`;

    const messages = [vscode.LanguageModelChatMessage.User(prompt)];
    const response = await model.sendRequest(messages, {});

    let fullText = '';
    for await (const chunk of response.stream) {
      if (chunk instanceof vscode.LanguageModelTextPart) {
        fullText += chunk.value;
      }
    }

    return fullText.trim() || null;
  } catch {
    // Language models can be unavailable or the user can deny access.
    return null;
  }
}

function parseGitError(stderr: string, action: string) {
  const lowerErr = stderr.toLowerCase();

  if (lowerErr.includes('conflict') || lowerErr.includes('automatic merge failed')) {
    return {
      message: `${capitalize(action)} resulted in conflicts.`,
      reason: 'Git could not automatically resolve differences between the branches.',
      nextSteps: 'Resolve the conflicts in the affected files, then commit the results to finish the merge.',
    };
  }

  if (
    lowerErr.includes('your local changes to the following files would be overwritten') ||
    lowerErr.includes('please commit your changes or stash them')
  ) {
    return {
      message: `Cannot ${action} because you have uncommitted changes.`,
      reason: 'The operation would overwrite files you are currently working on.',
      nextSteps: 'Stash or commit your current changes before trying again.',
    };
  }

  if (lowerErr.includes('you need to resolve your current index first') || lowerErr.includes('unmerged files')) {
    return {
      message: `Cannot ${action} with unresolved conflicts.`,
      reason: 'Your repository is currently in the middle of a conflict resolution.',
      nextSteps: 'Resolve all conflicts and commit, or abort the current operation (e.g., `git merge --abort`).',
    };
  }

  if (lowerErr.includes('you are in \'detached head\' state')) {
    return {
      message: `Warning: Detached HEAD state.`,
      reason: 'You checked out a specific commit rather than a branch.',
      nextSteps: 'If you want to keep any new commits you create, create a new branch here.',
    };
  }

  if (lowerErr.includes('already exists')) {
    return {
      message: `Cannot create branch.`,
      reason: 'A branch with that name already exists.',
      nextSteps: 'Choose a different name or delete the existing branch first.',
    };
  }

  return {
    message: `Git ${action} failed.`,
    reason: stderr ? stderr.split('\n')[0] : 'An unexpected error occurred during the Git operation.',
    nextSteps: 'Check the Git Atlas output channel for more details.',
  };
}

function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}
