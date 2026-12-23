import { useCallback, useEffect, useRef } from 'react';
import { useReactFlow, useStoreApi } from '@xyflow/react';
import { useGraphStore } from '../store/graph.store';

export function useCommitNavigation() {
  const flow = useReactFlow();
  const viewport = useStoreApi();
  const focusNode = useGraphStore(state => state.focusNode);
  const frame = useRef<number | null>(null);
  useEffect(() => () => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
  }, []);

  return useCallback((hash: string) => {
    const node = flow.getNode(hash) ?? useGraphStore.getState().nodes.find(n => n.id === hash);
    if (!node) return;
    focusNode(hash, false);
    if (frame.current !== null) cancelAnimationFrame(frame.current);

    const { width, height } = viewport.getState();
    // Leave room for the search dialog on the right.
    const anchorX = width / 2 - 170;
    const anchorY = height / 2;
    const { x, y, zoom } = flow.getViewport();
    const startX = (anchorX - x) / zoom;
    const startY = (anchorY - y) / zoom;
    const dx = node.position.x + (node.measured?.width ?? node.width ?? 220) / 2 - startX;
    const dy = node.position.y + (node.measured?.height ?? node.height ?? 80) / 2 - startY;
    const distance = Math.hypot(dx, dy);
    const targetZoom = zoom > 0.85 ? 0.8 : Math.max(0.68, zoom);
    const dip = Math.min(zoom, targetZoom) * Math.min(0.28, Math.max(0.12, distance * 0.0002 + 0.1));
    const duration = Math.min(880, Math.max(580, 520 + Math.sqrt(distance) * 9.5));
    const start = performance.now();

    function step(now: number) {
      const t = Math.min(1, Math.max(0, (now - start) / duration));
      const eased = t < 0.5 ? 16 * t ** 5 : 1 - (-2 * t + 2) ** 5 / 2;
      const scale = Math.max(0.25, zoom + (targetZoom - zoom) * eased - Math.sin(Math.PI * eased) * dip);
      void flow.setViewport({
        x: anchorX - (startX + dx * eased) * scale,
        y: anchorY - (startY + dy * eased) * scale,
        zoom: scale,
      });
      frame.current = t < 1 ? requestAnimationFrame(step) : null;
    }
    frame.current = requestAnimationFrame(step);
  }, [flow, viewport, focusNode]);
}
