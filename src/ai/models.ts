import * as vscode from 'vscode';
import { compatibleAdapter, nativeAdapter } from './adapters.js';
import type { ModelAdapter } from './types.js';

const providers: Record<string, { label: string; baseUrl?: string; local?: boolean }> = {
  'vscode-lm': { label: 'VS Code LM' },
  openai: { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  openrouter: { label: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  groq: { label: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  nvidia: { label: 'NVIDIA', baseUrl: 'https://integrate.api.nvidia.com/v1' },
  ollama: { label: 'Ollama', baseUrl: 'http://localhost:11434/v1', local: true },
  'lm-proxy': { label: 'LM Proxy', baseUrl: 'http://localhost:4000/openai', local: true },
  custom: { label: 'Custom' },
};

export function updateProviderUrl(): Thenable<void> | undefined {
  const config = vscode.workspace.getConfiguration('gitAtlas.ai');
  const url = providers[config.get('provider', 'vscode-lm')]?.baseUrl;
  return url ? config.update('baseUrl', url, vscode.ConfigurationTarget.Global) : undefined;
}

export async function resolveModel(selectedId: string | null) {
  const config = vscode.workspace.getConfiguration('gitAtlas.ai');
  const key = config.get<string>('provider', 'vscode-lm');
  const provider = providers[key];
  const label = provider?.label ?? key;
  if (key !== 'vscode-lm') {
    const model = config.get('model', 'gpt-4o-mini');
    return {
      info: { provider: label, model, availableModels: [], selectedModelId: null },
      adapter(): ModelAdapter {
        const custom = config.inspect<string>('baseUrl');
        const baseUrl = custom?.workspaceFolderValue ?? custom?.workspaceValue ?? custom?.globalValue
          ?? provider?.baseUrl ?? config.get('baseUrl', 'https://api.openai.com/v1');
        const apiKey = config.get<string>('apiKey') || config.get<string>('openaiApiKey') || '';
        if (!apiKey && !provider?.local) throw new Error('No API key configured. Set the Git Atlas AI API key in settings.');
        return compatibleAdapter({ baseUrl, apiKey, model });
      },
    };
  }

  const seen = new Set<string>();
  const models = (await vscode.lm.selectChatModels()).filter(model => {
    const name = model.name || model.id;
    // Auto routes requests across models and does not support tool calls.
    if (name.toLowerCase() === 'auto' || model.family?.toLowerCase() === 'auto' || seen.has(name)) return false;
    seen.add(name);
    return true;
  });
  const selected = models.find(m => m.id === selectedId)
    ?? models.find(m => m.family?.toLowerCase().includes('gpt-4o'))
    ?? models[0];
  return {
    info: {
      provider: label,
      model: selected?.name || selected?.id || 'No models available',
      selectedModelId: selected?.id ?? null,
      availableModels: models.map(m => ({ id: m.id, name: m.name || m.id, vendor: m.vendor || '', family: m.family || '' })),
    },
    adapter(): ModelAdapter {
      if (!selected) throw new Error('No language model available. Install a language model provider or configure Git Atlas AI settings.');
      return nativeAdapter(selected);
    },
  };
}
