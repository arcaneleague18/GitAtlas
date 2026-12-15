import { useEffect, useLayoutEffect, useRef } from 'react';
import type { ExtensionToWebviewMessage } from '../types';

export function useVSCodeMessage(handler: (message: ExtensionToWebviewMessage) => void): void {
  const latest = useRef(handler);
  useLayoutEffect(() => { latest.current = handler; }, [handler]);

  useEffect(() => {
    const listener = ({ data }: MessageEvent<ExtensionToWebviewMessage>) => {
      if (typeof data?.type === 'string') latest.current(data);
    };
    window.addEventListener('message', listener);
    return () => window.removeEventListener('message', listener);
  }, []);
}
