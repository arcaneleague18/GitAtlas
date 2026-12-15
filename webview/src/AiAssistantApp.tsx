import type { ChatReply, ModelInfo, ToolCallData } from '../../src/shared/chat';
import { useState, useRef, useEffect, useCallback } from 'react';
import { postMessage } from './vscode';
import { ChatMarkdown } from './components/ChatMarkdown';
import { AiAssistantIcon, AiAgentIcon, AiChatIcon, userIcon } from '../../resources/icons';

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant' | 'tool-request' | 'tool-executing' | 'tool-result';
  content: string;
  isStreaming?: boolean;
  toolCall?: ToolCallData;
  toolResult?: { success: boolean; output: string };
}

const TOOLS: Record<ToolCallData['name'], [string, string]> = {
  switch: ['🔀', 'Switch'],
  create_branch: ['🌿', 'Create Branch'],
  delete_branch: ['🗑️', 'Delete Branch'],
  merge: ['🔗', 'Merge'],
  rebase: ['📐', 'Rebase'],
  cherry_pick: ['🍒', 'Cherry Pick'],
  revert: ['↩️', 'Revert'],
  reset: ['⚠️', 'Reset'],
  create_tag: ['🏷️', 'Create Tag'],
  delete_tag: ['🗑️', 'Delete Tag'],
  delete_commit: ['💀', 'Delete Commit'],
  reword_commit: ['✏️', 'Reword Commit'],
  push: ['⬆️', 'Push'],
  fetch_remote: ['⬇️', 'Fetch'],
  commit: ['💾', 'Commit'],
  stage_files: ['📋', 'Stage Files'],
  unstage_files: ['📄', 'Unstage Files'],
  discard_changes: ['🚮', 'Discard Changes'],
  purge_file_from_history: ['🛡️', 'Purge File from History'],
  create_stash: ['📦', 'Stash'],
  apply_stash: ['📤', 'Apply Stash'],
  pop_stash: ['📤', 'Pop Stash'],
  drop_stash: ['🗑️', 'Drop Stash'],
  get_status: ['📊', 'Get Status'],
  get_log: ['📜', 'Get Log'],
  get_diff: ['📝', 'Get Diff'],
};

function formatToolArgs(args: Record<string, unknown>): [string, string][] {
  return Object.entries(args)
    .filter(([key]) => key !== 'reason')
    .map(([key, value]) => [
      key.replace(/_/g, ' '),
      Array.isArray(value) ? value.join(', ') : String(value),
    ]);
}

export function AiAssistantApp() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [modelInfo, setModelInfo] = useState<ModelInfo | null>(null);
  const [showModelPicker, setShowModelPicker] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const activeRunRef = useRef<string | null>(null);
  const clearedRef = useRef(false);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);
  useEffect(() => {
    const handleMessage = (event: MessageEvent<ChatReply>) => {
      const message = event.data;
      if (!message || typeof message.type !== 'string') return;
      if (message.type !== 'model-info' && (!activeRunRef.current || message.runId !== activeRunRef.current)) return;
      if (message.type === 'run-completed') {
        activeRunRef.current = null;
        setMessages(previous => previous.map(item => item.isStreaming ? { ...item, isStreaming: false } : item));
        setIsLoading(false);
        clearedRef.current = false;
        return;
      }
      if (clearedRef.current && message.type !== 'model-info') return;

      switch (message.type) {
        case 'chat-response-chunk': {
          setMessages(previous => previous.map(item => item.isStreaming
            ? { ...item, content: item.content + message.chunk, isStreaming: !message.done }
            : item));
          break;
        }

        case 'chat-response-new': {
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: '',
              isStreaming: true,
            },
          ]);
          setIsLoading(true);
          break;
        }

        case 'dismiss-streaming': {
          setMessages((prev) => prev.filter((m) => !(m.isStreaming && !m.content)));
          break;
        }

        case 'tool-call-request':
        case 'tool-call-executing': {
          const { toolCall, runId } = message;
          const id = runId + ':' + toolCall.id;
          const role = message.type === 'tool-call-request' ? 'tool-request' : 'tool-executing';
          const card: ChatMessage = { id, role, content: '', toolCall };
          setMessages(previous => previous.some(item => item.id === id)
            ? previous.map(item => item.id === id ? card : item)
            : [...previous, card]);
          break;
        }

        case 'tool-call-result': {
          const { id, success, output } = message;
          setMessages((prev) => {
            return prev.map((m) =>
              m.id === message.runId + ':' + id
                ? {
                    ...m,
                    role: 'tool-result' as const,
                    toolResult: { success, output },
                  }
                : m
            );
          });
          break;
        }

        case 'chat-request-rejected':
        case 'chat-error': {
          setMessages((prev) => {
            const updated = prev.filter((m) => !m.isStreaming);
            return [
              ...updated,
              {
                id: `err-${Date.now()}`,
                role: 'assistant' as const,
                content: `⚠️ **Error:** ${message.error}`,
              },
            ];
          });

          break;
        }

        case 'model-info': {
          setModelInfo({
            provider: message.provider,
            model: message.model,
            selectedModelId: message.selectedModelId,
            availableModels: message.availableModels,
          });
          break;
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);
  useEffect(() => {
    postMessage({ type: 'ready' });
  }, []);

  const handleSubmit = useCallback(() => {
    const text = input.trim();
    if (!text || isLoading || activeRunRef.current) return;
    const runId = crypto.randomUUID();
    activeRunRef.current = runId;
    clearedRef.current = false;

    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
    };

    const assistantPlaceholder: ChatMessage = {
      id: crypto.randomUUID(),
      role: 'assistant',
      content: '',
      isStreaming: true,
    };

    setMessages((prev) => [...prev, userMsg, assistantPlaceholder]);
    setInput('');
    setIsLoading(true);

    postMessage({ type: 'chat-request', text, runId });
  }, [input, isLoading]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        handleSubmit();
      }
    },
    [handleSubmit]
  );

  const handleClear = useCallback(() => {
    setMessages([]);
    clearedRef.current = !!activeRunRef.current;
    postMessage({ type: 'clear-chat', runId: activeRunRef.current });
  }, []);

  return (
    <div className="ai-assistant">
      <div className="ai-header">
        <div className="ai-header-title">
          <span className="ai-header-icon" style={{ display: 'inline-flex', alignItems: 'center' }}>
            <img src={AiAssistantIcon} style={{ width: '3em', height: '3em' }} alt="AI Assistant" />
          </span>
          AI Assistant<span className="ai-agentic-badge">Agentic</span>
        </div>
        {messages.length > 0 && (
          <button
            className="ai-clear-btn"
            onClick={handleClear}
            title="Clear chat"
          >
            ✕
          </button>
        )}
      </div>
      <div className="ai-messages">
        {messages.length === 0 ? (
          <div className="ai-welcome">
            <div className="ai-welcome-icon"><img src={AiAgentIcon} style={{ width: '3em', height: '3em' }} alt="AI Assistant" /></div>
            <div className="ai-welcome-title">Git Atlas AI</div>
            <div className="ai-welcome-subtitle">
              I can answer questions <strong>and execute actions</strong> on your repository
            </div>
            <div className="ai-suggestions">
              {[
                'Create a feature branch',
                'Stage all files and commit',
                'What changed in the last 5 commits?',
                'Cherry-pick the latest commit from main',
              ].map((suggestion) => (
                <button
                  key={suggestion}
                  className="ai-suggestion-chip"
                  onClick={() => {
                    setInput(suggestion);
                    inputRef.current?.focus();
                  }}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            if (msg.role === 'tool-request' || msg.role === 'tool-executing' || msg.role === 'tool-result') {
              return (
                <ToolCallCard
                  key={msg.id}
                  msg={msg}
                />
              );
            }
            return (
              <div
                key={msg.id}
                className={`ai-message ${msg.role}`}
              >
                <div className={`ai-message-avatar ${msg.role === 'user' ? 'user' : 'assistant'}`}>
                  {msg.role === 'user' ? (<img src={userIcon} style={{ width: '1.2em', height: '1.2em' }} alt="User"/>) : (
                    <img src={AiChatIcon} style={{ width: '1.5em', height: '1.5em' }} alt="AI Assistant" />
                  )}
                </div>
                <div className="ai-message-content">
                  {msg.role === 'assistant' ? (
                    <div
                      className={`ai-markdown ${msg.isStreaming ? 'streaming' : ''}`}
                    >
                      <ChatMarkdown text={msg.content || ''} />
                    </div>
                  ) : (
                    <div className="ai-user-text">{msg.content}</div>
                  )}
                  {msg.isStreaming && !msg.content && (
                    <div className="ai-typing-indicator">
                      <span></span>
                      <span></span>
                      <span></span>
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={messagesEndRef} style={{ height: '32px', flexShrink: 0 }} />
      </div>
      <div className="ai-input-area">
        {showModelPicker && modelInfo?.availableModels && modelInfo.availableModels.length > 0 && (
          <div className="ai-model-picker">
            <div className="ai-model-picker-header">Model</div>
            {modelInfo.availableModels.map((m) => (
              <button
                key={m.id}
                className={`ai-model-picker-item ${m.id === modelInfo.selectedModelId ? 'selected' : ''}`}
                onClick={() => {
                  postMessage({ type: 'select-model', modelId: m.id });
                  setShowModelPicker(false);
                }}
              >
                <span className="ai-model-picker-name">{m.name}</span>
                {m.id === modelInfo.selectedModelId && <span className="ai-model-picker-check">✓</span>}
              </button>
            ))}
          </div>
        )}
        <div className="ai-input-toolbar">
          {modelInfo && (
            <button
              className="ai-model-chip"
              onClick={() => {
                if (modelInfo.availableModels && modelInfo.availableModels.length > 0) {
                  setShowModelPicker(!showModelPicker);
                } else {
                  postMessage({ type: 'open-settings' });
                }
              }}
              title={`Provider: ${modelInfo.provider}\nModel: ${modelInfo.model}\nClick to change`}
            >
              <span className="ai-model-dot" />
              {modelInfo.model}
              {modelInfo.availableModels && modelInfo.availableModels.length > 0 && (
                <span className="ai-model-caret">{showModelPicker ? '▾' : '▴'}</span>
              )}
            </button>
          )}
        </div>
        <div className="ai-input-row">
          <textarea
            ref={inputRef}
            className="ai-input"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={isLoading ? 'Thinking...' : 'Ask or command your repository...'}
            disabled={isLoading}
            rows={1}
          />
          <button
            className="ai-send-btn"
            onClick={isLoading ? () => postMessage({ type: 'cancel-chat', runId: activeRunRef.current }) : handleSubmit}
            disabled={!isLoading && !input.trim()}
            title={isLoading ? 'Stop agent' : 'Send message'}
          >
            {isLoading ? (
              <span aria-label="Stop agent">■</span>
            ) : (
              '→'
            )}
          </button>
        </div>
      </div>
    </div>
  );
}

interface ToolCallCardProps {
  msg: ChatMessage;
}

function ToolCallCard({ msg }: ToolCallCardProps) {
  const tc = msg.toolCall;
  if (!tc) return null;

  const [icon, label] = TOOLS[tc.name];
  const params = formatToolArgs(tc.args);
  const isPending = msg.role === 'tool-request';
  const isExecuting = msg.role === 'tool-executing';
  const isDone = msg.role === 'tool-result';

  return (
    <div
      className={`ai-tool-card ${tc.isDangerous ? 'dangerous' : ''} ${
        isPending ? 'pending' : isExecuting ? 'executing' : isDone ? 'done' : ''
      } ${isDone && msg.toolResult ? (msg.toolResult.success ? 'success' : 'error') : ''}`}
    >
      <div className="ai-tool-header">
        <span className="ai-tool-icon">{icon}</span>
        <span className="ai-tool-name">{label}</span>
        {isPending && (
          <span className="ai-tool-badge pending">Awaiting Approval</span>
        )}
        {isExecuting && (
          <span className="ai-tool-badge executing">Executing…</span>
        )}
        {isDone && msg.toolResult?.success && (
          <span className="ai-tool-badge success">✓ Done</span>
        )}
        {isDone && !msg.toolResult?.success && (
          <span className="ai-tool-badge error">✗ Failed</span>
        )}
      </div>
      <div className="ai-tool-reason">
        <span className="ai-tool-reason-label">Reason:</span>
        <span>{tc.reason}</span>
      </div>
      {params.length > 0 && (
        <div className="ai-tool-params">
          {params.map(([key, value]) => (
            <div key={key} className="ai-tool-param">
              <span className="ai-tool-param-key">{key}</span>
              <span className="ai-tool-param-value">{value}</span>
            </div>
          ))}
        </div>
      )}
      {tc.isDangerous && isPending && (
        <div className="ai-tool-warning">
          [Warning] This is a destructive action that may not be easily undone.
        </div>
      )}
      {isPending && (
        <div className="ai-tool-actions" style={{ marginTop: '8px', width: '100%', textAlign: 'center' }}>
          <span style={{ fontSize: '11px', color: '#8b949e', fontStyle: 'italic' }}>
            Please check the popup in the center of your screen to approve or deny.
          </span>
        </div>
      )}
      {isExecuting && (
        <div className="ai-tool-executing">
          <span className="ai-tool-spinner" />
          <span>Running...</span>
        </div>
      )}
      {isDone && msg.toolResult && (
        <div className={`ai-tool-output ${msg.toolResult.success ? 'success' : 'error'}`}>
          <pre>{msg.toolResult.output}</pre>
        </div>
      )}
    </div>
  );
}
