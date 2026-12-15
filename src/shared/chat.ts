import type { ToolName } from '../ai/tools.js';

export type ChatRequest =
  | { type: 'ready' }
  | { type: 'chat-request'; text: string; runId: string }
  | { type: 'cancel-chat' | 'clear-chat'; runId: string | null }
  | { type: 'select-model'; modelId: string }
  | { type: 'open-settings' };

export interface ModelInfo {
  provider: string;
  model: string;
  selectedModelId: string | null;
  availableModels: { id: string; name: string; vendor: string; family: string }[];
}

export interface ToolCallData {
  id: string;
  name: ToolName;
  args: Record<string, unknown>;
  reason: string;
  isDangerous: boolean;
}

export type AgentEvent =
  | { type: 'chat-response-chunk'; chunk: string; done: boolean }
  | { type: 'chat-response-new' | 'dismiss-streaming' }
  | { type: 'tool-call-request' | 'tool-call-executing'; toolCall: ToolCallData }
  | { type: 'tool-call-result'; id: string; success: boolean; output: string }
  | { type: 'chat-error' | 'chat-request-rejected'; error: string }
  | { type: 'run-completed'; status: string };

export type ChatReply =
  | ({ type: 'model-info' } & ModelInfo)
  | ({ runId: string } & AgentEvent);
