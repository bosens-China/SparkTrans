import { useEffect, useRef } from 'react';
import { renderMarkdownContent } from '@/src/dom/markdown-renderer';

interface ChatMarkdownProps {
  content: string;
  streaming?: boolean;
  onNotify?: (text: string, tone: 'success' | 'error') => void;
}

export function ChatMarkdown({ content, streaming = false, onNotify }: ChatMarkdownProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const timersRef = useRef(new Map<HTMLButtonElement, ReturnType<typeof setTimeout>>());
  const renderVersionRef = useRef(0);
  const throttleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRenderAtRef = useRef(0);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      if (throttleTimerRef.current) clearTimeout(throttleTimerRef.current);
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;

    const execute = () => {
      lastRenderAtRef.current = Date.now();
      const version = ++renderVersionRef.current;
      void renderMarkdownContent({
        document: el.ownerDocument,
        container: el,
        content,
        codeCopyTimers: timersRef.current,
        streaming,
        isStale: () => version !== renderVersionRef.current,
        onNotify,
      });
    };

    if (throttleTimerRef.current) {
      clearTimeout(throttleTimerRef.current);
      throttleTimerRef.current = null;
    }

    if (!streaming) {
      execute();
      return;
    }

    const elapsed = Date.now() - lastRenderAtRef.current;
    if (elapsed >= 80) {
      execute();
    } else {
      throttleTimerRef.current = setTimeout(execute, 80 - elapsed);
    }
  }, [content, streaming, onNotify]);

  return <div ref={ref} className="markdown-body assistant-body" />;
}
