import { useEffect, useLayoutEffect, useRef, useState } from 'react';

interface TooltipState {
  text: string;
  anchorX: number;
  x: number;
  y: number;
  placement: 'top' | 'bottom';
  visible: boolean;
}

const SHOW_DELAY_MS = 260;

export function ChatTooltipHost({ containerRef }: { containerRef: React.RefObject<HTMLDivElement | null> }) {
  const [tip, setTip] = useState<TooltipState>({
    text: '',
    anchorX: 0,
    x: 0,
    y: 0,
    placement: 'top',
    visible: false,
  });
  const tipRef = useRef<HTMLDivElement | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const activeElRef = useRef<HTMLElement | null>(null);

  useLayoutEffect(() => {
    if (!tip.visible || !tipRef.current) return;
    const width = tipRef.current.offsetWidth;
    if (!width) return;
    const half = width / 2;
    const clamped = Math.min(window.innerWidth - half - 10, Math.max(half + 10, tip.anchorX));
    if (Math.abs(clamped - tip.x) > 0.5) {
      setTip((prev) => ({ ...prev, x: clamped }));
    }
  }, [tip.visible, tip.text, tip.anchorX, tip.x]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const hide = () => {
      clearTimer();
      activeElRef.current = null;
      setTip((prev) => (prev.visible ? { ...prev, visible: false } : prev));
    };

    const showFor = (el: HTMLElement) => {
      const text = el.dataset.tip?.trim();
      if (!text) return;
      if (el.dataset.tipTruncate === 'true' && el.scrollWidth <= el.clientWidth + 1) return;
      activeElRef.current = el;
      clearTimer();
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (activeElRef.current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 && rect.height === 0) return;
        const preferred = el.dataset.tipPos === 'bottom' ? 'bottom' : 'top';
        const placement: 'top' | 'bottom' =
          preferred === 'top' && rect.top < 42
            ? 'bottom'
            : preferred === 'bottom' && window.innerHeight - rect.bottom < 42
              ? 'top'
              : preferred;
        const centerX = rect.left + rect.width / 2;
        const y = placement === 'top' ? rect.top - 8 : rect.bottom + 8;
        setTip({ text, anchorX: centerX, x: centerX, y, placement, visible: true });
      }, SHOW_DELAY_MS);
    };

    const onPointerOver = (e: Event) => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.('[data-tip]') as HTMLElement | null;
      if (!el || !root.contains(el)) return;
      if (el === activeElRef.current) return;
      showFor(el);
    };

    const onPointerOut = (e: PointerEvent) => {
      const active = activeElRef.current;
      if (!active) return;
      const next = e.relatedTarget as Node | null;
      if (next && active.contains(next)) return;
      hide();
    };

    const onFocusIn = (e: FocusEvent) => {
      const target = e.target as HTMLElement | null;
      const el = target?.closest?.('[data-tip]') as HTMLElement | null;
      if (el && root.contains(el)) showFor(el);
    };

    root.addEventListener('pointerover', onPointerOver);
    root.addEventListener('pointerout', onPointerOut);
    root.addEventListener('pointerdown', hide);
    root.addEventListener('focusin', onFocusIn);
    root.addEventListener('focusout', hide);
    root.addEventListener('scroll', hide, true);
    return () => {
      clearTimer();
      root.removeEventListener('pointerover', onPointerOver);
      root.removeEventListener('pointerout', onPointerOut);
      root.removeEventListener('pointerdown', hide);
      root.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('focusout', hide);
      root.removeEventListener('scroll', hide, true);
    };
  }, [containerRef]);

  return (
    <div
      ref={tipRef}
      className="chat-tooltip"
      role="tooltip"
      data-visible={tip.visible}
      data-placement={tip.placement}
      style={{ left: `${tip.x}px`, top: `${tip.y}px` }}
    >
      {tip.text}
    </div>
  );
}
