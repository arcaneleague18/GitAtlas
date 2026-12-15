export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'user' | 'assistant' | 'system' | 'tool';
  content: string;
  tool_calls?: ToolCall[];
  tool_call_id?: string;
  name?: string;
}

export interface ToolResult { success: boolean; output: string; cancelled?: boolean }
export interface PreparedTool {
  readonly args: ToolArgs;
  execute(): Promise<ToolResult>;
}
export type ToolArgs = Record<string, unknown>;
export type ModelAdapter = (messages: ChatMessage[], signal: AbortSignal, onText: (text: string) => void) => Promise<{ content: string; toolCalls: ToolCall[] }>;
