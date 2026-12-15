import { useEffect } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import { useGraphStore } from './store/graph.store';
import { useVSCodeMessage } from './hooks/useVSCodeMessage';
import { postMessage } from './vscode';
import { GraphView } from './components/GraphView';

export function App() {
  const theme = useGraphStore(state => state.theme);
  useVSCodeMessage(message => {
    const store = useGraphStore.getState();
    switch (message.type) {
      case 'graph-update': return store.setGraph(message.graph);
      case 'theme-change': return store.setTheme(message.theme);
      case 'node-focus': return store.focusNode(message.nodeId);
      case 'loading': return store.setLoading(message.loading);
      case 'node-details': return store.setNodeDetails(message.details);
      case 'valid-actions': return store.setValidActions(message.nodeId, message.actions);
      case 'preview-action': return store.setPreviewState(message.preview);
      case 'clear-preview': return store.setPreviewState(null);
      case 'github-context': return store.setGithubContext(message.context);
      case 'settings-update': return store.setGraphSettings(message.settings);
    }
  });

  useEffect(() => {
    document.body.className = `theme-${theme}`;
  }, [theme]);

  useEffect(() => {
    postMessage({ type: 'ready' });
  }, []);

  return (
    <ReactFlowProvider>
      <GraphView />
    </ReactFlowProvider>
  );
}
