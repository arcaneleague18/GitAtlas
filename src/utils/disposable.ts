import * as vscode from 'vscode';

export abstract class DisposableBase implements vscode.Disposable {
  protected readonly disposables: vscode.Disposable[] = [];

  protected register<T extends vscode.Disposable>(disposable: T): T {
    this.disposables.push(disposable);
    return disposable;
  }

  dispose(): void {
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables.length = 0;
  }
}

export function debounce(fn: () => void, delayMs: number): (() => void) & vscode.Disposable {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const debounced = () => {
    clearTimeout(timer);
    timer = setTimeout(fn, delayMs);
  };
  debounced.dispose = () => clearTimeout(timer);
  return debounced;
}
