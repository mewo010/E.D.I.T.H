import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check, Loader2, X } from 'lucide-react';

export function Panel({
  title,
  action,
  children,
  className = '',
  bodyClassName = '',
  corners = false,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
  corners?: boolean;
}) {
  return (
    <section className={`panel ${corners ? 'corner-frame' : ''} ${className}`}>
      {title !== undefined && (
        <header className="panel-header">
          <h2 className="panel-title">{title}</h2>
          {action}
        </header>
      )}
      <div className={bodyClassName}>{children}</div>
    </section>
  );
}

export function StatusDot({ tone = 'ok', pulse = false }: { tone?: 'ok' | 'warn' | 'error' | 'idle'; pulse?: boolean }) {
  const color =
    tone === 'ok' ? 'bg-pos' : tone === 'warn' ? 'bg-warn' : tone === 'error' ? 'bg-neg' : 'bg-muted/60';
  return (
    <span className="relative inline-flex h-2 w-2 shrink-0">
      {pulse && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full ${color} opacity-50`} />}
      <span className={`relative inline-flex h-2 w-2 rounded-full ${color}`} />
    </span>
  );
}

export function Field({
  label,
  hint,
  children,
  htmlFor,
  className = '',
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  htmlFor?: string;
  className?: string;
}) {
  return (
    <label htmlFor={htmlFor} className={`block ${className}`}>
      <span className="mb-1.5 block font-tech text-[11px] uppercase tracking-[0.16em] text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-[11.5px] leading-snug text-muted/80">{hint}</span>}
    </label>
  );
}

export function Toggle({
  checked,
  onChange,
  label,
  description,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: ReactNode;
  description?: ReactNode;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm text-ink">
          {label}
        </label>
        {description && <p className="mt-0.5 text-[11.5px] leading-snug text-muted">{description}</p>}
      </div>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={typeof label === 'string' ? label : 'Toggle'}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-5 w-9 shrink-0 rounded-full border transition disabled:opacity-40 ${
          checked ? 'border-cyan/60 bg-cyan/30' : 'border-white/15 bg-white/5'
        }`}
      >
        <span
          className={`absolute top-0.5 h-3.5 w-3.5 rounded-full transition-all ${
            checked ? 'left-[18px] bg-cyan shadow-glow' : 'left-0.5 bg-muted'
          }`}
        />
      </button>
    </div>
  );
}

export function Spinner({ className = 'h-4 w-4' }: { className?: string }) {
  return <Loader2 className={`animate-spin ${className}`} aria-hidden />;
}

export function Empty({
  icon,
  title,
  subtitle,
  action,
}: {
  icon?: ReactNode;
  title: string;
  subtitle?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center gap-2 px-6 py-10 text-center">
      {icon && <div className="mb-1 text-cyan/50">{icon}</div>}
      <p className="font-tech text-sm text-ink/80">{title}</p>
      {subtitle && <p className="max-w-xs text-xs leading-relaxed text-muted">{subtitle}</p>}
      {action && <div className="mt-2">{action}</div>}
    </div>
  );
}

export function Modal({
  open,
  title,
  children,
  onClose,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  footer?: ReactNode;
  width?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center bg-void/80 p-4 backdrop-blur-sm sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) onClose();
          }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={typeof title === 'string' ? title : 'Dialog'}
            tabIndex={-1}
            ref={ref}
            initial={{ y: 18, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 10, opacity: 0, scale: 0.99 }}
            transition={{ duration: 0.18 }}
            className={`panel w-full ${width} max-h-[88vh] overflow-hidden outline-none`}
          >
            <header className="panel-header">
              <h2 className="font-tech text-sm font-semibold tracking-wide text-ink">{title}</h2>
              <button type="button" className="btn-icon" onClick={onClose} aria-label="Close dialog">
                <X size={15} />
              </button>
            </header>
            <div className="max-h-[65vh] overflow-y-auto px-4 py-4">{children}</div>
            {footer && <div className="flex justify-end gap-2 border-t border-cyan/10 px-4 py-3">{footer}</div>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

/** Two-step destructive action: no accidental single-click deletes. */
export function ConfirmButton({
  onConfirm,
  label = 'Delete',
  confirmLabel = 'Confirm delete',
  className = 'btn-icon text-muted hover:text-neg',
  icon,
}: {
  onConfirm: () => void;
  label?: string;
  confirmLabel?: string;
  className?: string;
  icon?: ReactNode;
}) {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (!armed) return;
    const timer = setTimeout(() => setArmed(false), 4000);
    return () => clearTimeout(timer);
  }, [armed]);
  if (armed) {
    return (
      <button
        type="button"
        onClick={() => {
          setArmed(false);
          onConfirm();
        }}
        className="inline-flex items-center gap-1 rounded-md border border-neg/40 bg-neg/15 px-2 py-1 text-[10.5px] font-medium uppercase tracking-wider text-neg"
      >
        <AlertTriangle size={11} /> {confirmLabel}
      </button>
    );
  }
  return (
    <button type="button" onClick={() => setArmed(true)} className={className} aria-label={label} title={label}>
      {icon ?? <X size={14} />}
    </button>
  );
}

export function Chip({ children, tone = 'cyan' }: { children: ReactNode; tone?: 'cyan' | 'muted' | 'pos' | 'warn' | 'neg' }) {
  const tones: Record<string, string> = {
    cyan: 'border-cyan/25 bg-cyan/10 text-cyan',
    muted: 'border-white/10 bg-white/5 text-muted',
    pos: 'border-pos/30 bg-pos/10 text-pos',
    warn: 'border-warn/30 bg-warn/10 text-warn',
    neg: 'border-neg/30 bg-neg/10 text-neg',
  };
  return (
    <span
      className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-tech text-[10px] uppercase tracking-wider ${tones[tone]}`}
    >
      {children}
    </span>
  );
}

export function SavedFlash({ show }: { show: boolean }) {
  return (
    <AnimatePresence>
      {show && (
        <motion.span
          initial={{ opacity: 0, x: -4 }}
          animate={{ opacity: 1, x: 0 }}
          exit={{ opacity: 0 }}
          className="inline-flex items-center gap-1 text-[11px] text-pos"
        >
          <Check size={12} /> saved
        </motion.span>
      )}
    </AnimatePresence>
  );
}

export function StatRow({ label, value, tone }: { label: ReactNode; value: ReactNode; tone?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5">
      <span className="text-[12.5px] text-muted">{label}</span>
      <span className={`truncate font-mono text-[12px] ${tone ?? 'text-ink/85'}`}>{value}</span>
    </div>
  );
}
