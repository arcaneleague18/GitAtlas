import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { AiAssistantApp } from './AiAssistantApp';

import './styles/index.css';
import './styles/graph.css';
import './styles/nodes.css';
import './styles/inspector.css';
import './styles/working-directory-node.css';
import './styles/action-preview.css';
import './styles/ai-assistant.css';
import './styles/interactive-rebase.css';
import './styles/pull-modal.css';

declare global {
  interface Window {
    __GITVIS_VIEW__?: string;
  }
}

const root = document.getElementById('root');
if (!root) {
  throw new Error('Root element not found');
}

const isAiView = window.__GITVIS_VIEW__ === 'ai';

ReactDOM.createRoot(root).render(
  <React.StrictMode>
    {isAiView ? <AiAssistantApp /> : <App />}
  </React.StrictMode>
);
