import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * `dock` (user 2026-12-18): a compact sheet over a light backdrop, placed right under the grid's A…G labels (portrait
 * tablet: eyes stay near the grid) or at the screen bottom when the grid reaches it; ▲/▼ moves it to the top.
 */
export function Modal({ title, tone = 'normal', children, onClose, actions, dock = false }: { title: string; tone?: 'normal' | 'danger' | 'warn'; children: ReactNode; onClose: () => void; actions?: ReactNode; dock?: boolean }) {
  const [top, setTop] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [y, setY] = useState<number>();
  useLayoutEffect(() => {
    if (!dock || top) return;
    const place = () => {
      // Right under the A…G column labels (user 2026-12-18); the grid's bottom edge if they are not shown.
      const grid = document.querySelector('.grid-wrap')?.getBoundingClientRect();
      const labels = [...document.querySelectorAll('.grid-wrap .col-label')].map((e) => e.getBoundingClientRect().bottom);
      const under = labels.length ? Math.min(Math.max(...labels) + 6, grid?.bottom ?? innerHeight) : (grid?.bottom ?? innerHeight) + 8;
      const h = ref.current?.offsetHeight ?? 0;
      setY(Math.max(8, Math.min(under, innerHeight - h - 8)));
    };
    place();
    const ro = new ResizeObserver(place);
    if (ref.current) ro.observe(ref.current);
    addEventListener('resize', place);
    return () => { ro.disconnect(); removeEventListener('resize', place); };
  }, [dock, top]);
  useEffect(() => {
    const q = (sel: string) => ref.current?.querySelector<HTMLElement>(sel);
    (q('.modal-body input') ?? q('button.primary') ?? q('.modal-actions button'))?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`modal-backdrop ${dock ? `dock ${top ? 'top' : 'under'}` : ''}`} onPointerDown={(e) => !dock && e.target === e.currentTarget && onClose()}>
      <div className={`modal ${tone}`} style={dock && !top && y !== undefined ? { marginTop: y } : undefined} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{tone === 'danger' ? '⛔ ' : tone === 'warn' ? '⚠️ ' : ''}{title}
          {dock && <button className="modal-dock" onClick={() => setTop((x) => !x)} aria-label={top ? '아래로 옮기기' : '위로 옮기기'}>{top ? '▼' : '▲'}</button>}
        </h2>
        <div className="modal-body">{children}</div>
        <div className="modal-actions">{actions ?? <button onClick={onClose}>Close</button>}</div>
      </div>
    </div>
  );
}
