import { useEffect, useRef, useState, type ReactNode } from 'react';

/**
 * `dock` (user 2026-12-18): a compact sheet at the bottom of the screen over a light backdrop, so the needle grid
 * stays visible; the ▲/▼ button moves it to the top or back to the bottom.
 */
export function Modal({ title, tone = 'normal', children, onClose, actions, dock = false }: { title: string; tone?: 'normal' | 'danger' | 'warn'; children: ReactNode; onClose: () => void; actions?: ReactNode; dock?: boolean }) {
  const [top, setTop] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const q = (sel: string) => ref.current?.querySelector<HTMLElement>(sel);
    (q('.modal-body input') ?? q('button.primary') ?? q('.modal-actions button'))?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className={`modal-backdrop ${dock ? `dock ${top ? 'top' : 'bottom'}` : ''}`} onPointerDown={(e) => !dock && e.target === e.currentTarget && onClose()}>
      <div className={`modal ${tone}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{tone === 'danger' ? '⛔ ' : tone === 'warn' ? '⚠️ ' : ''}{title}
          {dock && <button className="modal-dock" onClick={() => setTop((x) => !x)} aria-label={top ? '아래로 옮기기' : '위로 옮기기'}>{top ? '▼' : '▲'}</button>}
        </h2>
        <div className="modal-body">{children}</div>
        <div className="modal-actions">{actions ?? <button onClick={onClose}>Close</button>}</div>
      </div>
    </div>
  );
}
