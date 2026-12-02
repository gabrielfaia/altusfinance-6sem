import { useEffect, useId, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';

export interface ModalProps {
  open: boolean;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  size?: 'md' | 'lg';
  busy?: boolean;
  onClose: () => void;
}

export function Modal({ open, title, description, children, footer, size = 'md', busy = false, onClose }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={['dialog', size === 'lg' && 'dialog--lg'].filter(Boolean).join(' ')}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault(); // o estado (open) controla o fechamento
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) onClose();
      }}
    >
      {open && (
        <div className="dialog__box">
          <div className="dialog__header">
            <div>
              <h2 id={titleId} className="dialog__title">
                {title}
              </h2>
              {description && <p className="dialog__description">{description}</p>}
            </div>
            <button type="button" className="dialog__close" aria-label="Fechar" onClick={onClose} disabled={busy}>
              <X size={20} aria-hidden="true" />
            </button>
          </div>
          <div className="dialog__body">{children}</div>
          {footer && <div className="dialog__actions">{footer}</div>}
        </div>
      )}
    </dialog>
  );
}
