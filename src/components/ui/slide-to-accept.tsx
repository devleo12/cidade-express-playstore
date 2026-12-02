import { useEffect, useRef, useState, type PointerEvent, type KeyboardEvent } from 'react';
import { Check, ChevronRight, LoaderCircle } from 'lucide-react';
import { cn } from '@/lib/utils';

interface Props {
  onAccept: () => void | Promise<void>;
  busy?: boolean;
  label?: string;
  className?: string;
}
/** Swipe confirmation prevents accidental job acceptance on touch screens.
 * Keyboard users can accept with Enter/Space; pointer capture handles dragging.
 */
export function SlideToAccept({ onAccept, busy = false, label = 'Deslize para aceitar', className }: Props) {
  const track = useRef<HTMLButtonElement>(null);
  const dragStart = useRef<{ x: number; offset: number } | null>(null);
  const [offset, setOffset] = useState(0);
  const [width, setWidth] = useState(0);
  const knob = 48;
  const max = Math.max(0, width - knob - 8);
  useEffect(() => {
    if (!track.current) return;
    const update = () => setWidth(track.current?.clientWidth ?? 0);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(track.current);
    return () => observer.disconnect();
  }, []);
  useEffect(() => { if (!busy) setOffset(0); }, [busy]);
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (busy || max <= 0) return;
    dragStart.current = { x: event.clientX, offset };
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const move = (event: PointerEvent<HTMLButtonElement>) => {
    if (!dragStart.current || busy) return;
    setOffset(Math.min(max, Math.max(0, dragStart.current.offset + event.clientX - dragStart.current.x)));
  };
  const finish = (event: PointerEvent<HTMLButtonElement>) => {
    if (!dragStart.current) return;
    const next = Math.min(max, Math.max(0, dragStart.current.offset + event.clientX - dragStart.current.x));
    dragStart.current = null;
    setOffset(0);
    if (!busy && max > 0 && next >= max * 0.82) void onAccept();
  };
  const keyboard = (event: KeyboardEvent<HTMLButtonElement>) => {
    if ((event.key === 'Enter' || event.key === ' ') && !busy) {
      event.preventDefault();
      void onAccept();
    }
  };
  return (
    <button ref={track} type="button" disabled={busy} onPointerDown={start}
      onPointerMove={move} onPointerUp={finish} onPointerCancel={() => { dragStart.current = null; setOffset(0); }}
      onKeyDown={keyboard}
      aria-label={busy ? 'Aceitando entrega' : `${label}. Use Enter ou Espaço no teclado`}
      className={cn('relative flex h-14 w-full select-none items-center overflow-hidden rounded-2xl border border-primary/20 bg-primary/10 text-primary outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-70 touch-pan-y', className)}>
      <span aria-hidden className="absolute inset-y-0 left-0 rounded-2xl bg-primary/15" style={{ width: offset + knob + 8 }} />
      <span aria-hidden className="pointer-events-none w-full pl-12 pr-3 text-center text-sm font-semibold">
        {busy ? 'Aceitando entrega...' : label}
      </span>
      <span aria-hidden className="absolute left-1 top-1 flex h-12 w-12 items-center justify-center rounded-xl bg-primary text-primary-foreground shadow-md"
        style={{ transform: `translateX(${offset}px)`, transition: dragStart.current ? 'none' : 'transform 180ms ease-out' }}>
        {busy ? <LoaderCircle className="h-5 w-5 animate-spin" /> : offset >= max * 0.82 && max > 0 ? <Check className="h-5 w-5" /> : <ChevronRight className="h-6 w-6" />}
      </span>
    </button>
  );
}
