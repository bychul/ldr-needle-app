import { useEffect, useRef, type ReactNode } from 'react';

export function Modal({ title, tone = 'normal', children, onClose, actions }: { title: string; tone?: 'normal' | 'danger' | 'warn'; children: ReactNode; onClose: () => void; actions?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('input, button.primary, button')?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal ${tone}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <h2>{tone === 'danger' ? '⛔ ' : tone === 'warn' ? '⚠️ ' : ''}{title}</h2>
        <div className="modal-body">{children}</div>
        <div className="modal-actions">{actions ?? <button onClick={onClose}>Close</button>}</div>
      </div>
    </div>
  );
}
