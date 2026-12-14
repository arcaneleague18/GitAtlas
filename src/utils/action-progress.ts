import * as vscode from 'vscode';

/** Keep an indeterminate notification active until the operation actually settles. */
export async function withActionProgress<T>(
  title: string,
  task: (report: (message: string) => void) => Promise<T>,
): Promise<T> {
  return await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Git Atlas: ${title}`, cancellable: false },
    async progress => {
      const report = (message: string) => progress.report({ message });
      report('Running Git operation…');
      return await task(report);
    },
  );
}