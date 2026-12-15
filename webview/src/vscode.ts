import type { ChatRequest } from '../../src/shared/chat';
import type { WebviewToExtensionMessage } from './types';

interface VSCodeApi {
  postMessage(message: WebviewToExtensionMessage | ChatRequest): void;
}

// VS Code permits only one acquisition per webview. The standalone Vite view has no host.
const api = (window as Window & { acquireVsCodeApi?: () => VSCodeApi }).acquireVsCodeApi?.();

export function postMessage(message: WebviewToExtensionMessage | ChatRequest): void {
  if (api) api.postMessage(message);
  else console.log('[VSCode Bridge] Message (dev mode):', message);
}
