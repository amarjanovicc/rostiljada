import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { cx } from './util';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

const BTN_VARIANT = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-700 border border-transparent',
  secondary: 'bg-white text-slate-800 border border-slate-300 hover:bg-slate-50',
  ghost: 'bg-transparent text-slate-700 border border-transparent hover:bg-slate-100',
  danger: 'bg-red-600 text-white hover:bg-red-700 border border-transparent',
  dangerGhost: 'bg-transparent text-red-700 border border-transparent hover:bg-red-50',
};

const BTN_SIZE = {
  sm: 'min-h-9 px-3 text-sm',
  md: 'min-h-10 px-4 text-sm',
  lg: 'min-h-12 px-5 text-base',
};

export function Button({ variant = 'secondary', size = 'md', busy = false, icon: Icon, className, children, disabled, type = 'button', ...rest }) {
  return (
    <button
      type={type}
      disabled={disabled || busy}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-60',
        BTN_VARIANT[variant],
        BTN_SIZE[size],
        FOCUS,
        className
      )}
      {...rest}
    >
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : Icon ? <Icon className="size-4 shrink-0" aria-hidden="true" /> : null}
      {children}
    </button>
  );
}

/** Gumb samo s ikonom; `label` je obavezan (čitači ekrana i tooltip). */
export function IconButton(props) {
  const { icon: Icon, label, tone = 'default', className, ...rest } = props;
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cx(
        'inline-flex size-9 shrink-0 items-center justify-center rounded-lg transition-colors cursor-pointer disabled:cursor-not-allowed disabled:opacity-40',
        tone === 'danger' ? 'text-red-700 hover:bg-red-50' : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900',
        FOCUS,
        className
      )}
      {...rest}
    >
      <Icon className="size-4" aria-hidden="true" />
    </button>
  );
}

const INPUT =
  'block w-full rounded-lg border bg-white px-3 py-2 text-base sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-2 focus:outline-offset-0 focus:outline-indigo-600 disabled:bg-slate-100 disabled:text-slate-500';

/** Okvir polja: label, pomoćni tekst i greška povezani s kontrolom preko id-a. */
export function Field({ label, hint, error, className, children }) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  const errId = error ? `${id}-err` : undefined;
  return (
    <div className={className}>
      <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
        {label}
      </label>
      {children({
        id,
        'aria-invalid': error ? true : undefined,
        'aria-describedby': [errId, hintId].filter(Boolean).join(' ') || undefined,
        className: cx(INPUT, error ? 'border-red-500' : 'border-slate-300'),
      })}
      {error ? (
        <p id={errId} className="mt-1 flex items-start gap-1 text-sm text-red-700">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}
      {hint ? (
        <p id={hintId} className="mt-1 text-sm text-slate-500">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextField({ label, hint, error, className, inputClassName, ...rest }) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(p) => <input type="text" {...p} className={cx(p.className, inputClassName)} {...rest} />}
    </Field>
  );
}

/** Polje lozinke: uvijek `type="password"` dok korisnik sam ne zatraži prikaz. */
export function PasswordField({ label, hint, error, className, ...rest }) {
  const [shown, setShown] = useState(false);
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(p) => (
        <div className="flex gap-2">
          <input type={shown ? 'text' : 'password'} spellCheck={false} autoCapitalize="none" {...p} {...rest} />
          <Button size="sm" className="shrink-0" aria-pressed={shown} onClick={() => setShown((v) => !v)}>
            {shown ? 'Sakrij' : 'Prikaži'}
          </Button>
        </div>
      )}
    </Field>
  );
}

export function TextAreaField({ label, hint, error, className, rows = 3, ...rest }) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(p) => <textarea rows={rows} {...p} {...rest} />}
    </Field>
  );
}

export function SelectField({ label, hint, error, className, children, ...rest }) {
  return (
    <Field label={label} hint={hint} error={error} className={className}>
      {(p) => (
        <select {...p} {...rest}>
          {children}
        </select>
      )}
    </Field>
  );
}

export function Checkbox({ label, hint, className, ...rest }) {
  const id = useId();
  return (
    <div className={cx('flex items-start gap-3', className)}>
      <input
        id={id}
        type="checkbox"
        aria-describedby={hint ? `${id}-hint` : undefined}
        className="mt-0.5 size-5 shrink-0 cursor-pointer rounded border-slate-300 accent-indigo-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
        {...rest}
      />
      <div className="min-w-0">
        <label htmlFor={id} className="cursor-pointer text-sm font-medium text-slate-800">
          {label}
        </label>
        {hint ? (
          <p id={`${id}-hint`} className="text-sm text-slate-500">
            {hint}
          </p>
        ) : null}
      </div>
    </div>
  );
}

const TONES = {
  slate: 'bg-slate-100 text-slate-700 ring-slate-200',
  green: 'bg-emerald-50 text-emerald-800 ring-emerald-200',
  amber: 'bg-amber-50 text-amber-800 ring-amber-200',
  red: 'bg-red-50 text-red-800 ring-red-200',
  indigo: 'bg-indigo-50 text-indigo-800 ring-indigo-200',
};

export function Badge({ tone = 'slate', children, className }) {
  return (
    <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset', TONES[tone], className)}>
      {children}
    </span>
  );
}

export function Spinner({ className }) {
  return <Loader2 className={cx('animate-spin text-slate-400', className || 'size-5')} aria-hidden="true" />;
}

export function Loading({ label = 'Učitavanje…' }) {
  return (
    <div role="status" className="flex items-center justify-center gap-3 py-16 text-sm text-slate-500">
      <Spinner />
      {label}
    </div>
  );
}

export function EmptyState({ icon: Icon, title, children, action }) {
  return (
    <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-12 text-center">
      {Icon ? <Icon className="mx-auto mb-3 size-8 text-slate-400" aria-hidden="true" /> : null}
      <p className="font-medium text-slate-800">{title}</p>
      {children ? <p className="mx-auto mt-1 max-w-md text-sm text-slate-500">{children}</p> : null}
      {action ? <div className="mt-4 flex justify-center">{action}</div> : null}
    </div>
  );
}

/** Poruka o grešci iz API-ja (ili bilo koji tekst). Ne prikazuje ništa ako nema greške. */
export function ErrorBox({ error, onRetry, className }) {
  if (!error) return null;
  const message = typeof error === 'string' ? error : error.message || 'Dogodila se neočekivana greška.';
  return (
    <div role="alert" className={cx('flex items-start gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800', className)}>
      <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1">{message}</div>
      {onRetry ? (
        <button type="button" onClick={onRetry} className={cx('shrink-0 cursor-pointer rounded font-medium underline', FOCUS)}>
          Pokušaj ponovno
        </button>
      ) : null}
    </div>
  );
}

export function Notice({ tone = 'indigo', children, className }) {
  const tones = {
    indigo: 'border-indigo-200 bg-indigo-50 text-indigo-900',
    amber: 'border-amber-200 bg-amber-50 text-amber-900',
    slate: 'border-slate-200 bg-slate-50 text-slate-700',
  };
  return <div className={cx('rounded-lg border px-4 py-3 text-sm', tones[tone], className)}>{children}</div>;
}

export function Card({ className, children, ...rest }) {
  return (
    <div className={cx('rounded-xl border border-slate-200 bg-white', className)} {...rest}>
      {children}
    </div>
  );
}

export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold text-slate-900 sm:text-2xl">{title}</h1>
        {description ? <p className="mt-1 text-sm text-slate-500">{description}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Modalni dijalog: fokus ostaje unutra (Tab kruži), Escape zatvara, fokus se vraća na
 * element koji ga je otvorio. Na mobitelu se otvara s dna ekrana.
 */
export function Dialog({ open, onClose, title, children, footer, size = 'md', busy = false }) {
  const panelRef = useRef(null);
  const titleId = useId();
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;

  useEffect(() => {
    if (!open) return undefined;
    const previous = document.activeElement;
    const panel = panelRef.current;
    const first = panel.querySelector('[data-autofocus]') || panel.querySelector('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled])');
    (first || panel).focus();

    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const items = Array.from(panel.querySelectorAll(FOCUSABLE)).filter((el) => el.offsetParent !== null);
      if (items.length === 0) {
        e.preventDefault();
        return;
      }
      const firstEl = items[0];
      const lastEl = items[items.length - 1];
      if (e.shiftKey && (document.activeElement === firstEl || !panel.contains(document.activeElement))) {
        e.preventDefault();
        lastEl.focus();
      } else if (!e.shiftKey && (document.activeElement === lastEl || !panel.contains(document.activeElement))) {
        e.preventDefault();
        firstEl.focus();
      }
    };
    document.addEventListener('keydown', onKey, true);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.body.style.overflow = overflow;
      if (previous && typeof previous.focus === 'function' && document.contains(previous)) previous.focus();
    };
  }, [open]);

  if (!open) return null;
  const width = { sm: 'sm:max-w-md', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl' }[size];

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4">
      <div className="absolute inset-0 bg-slate-900/50" aria-hidden="true" onClick={() => !busy && onClose()} />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={cx('relative flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-xl outline-none sm:rounded-2xl', width)}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold text-slate-900">
            {title}
          </h2>
          <IconButton icon={X} label="Zatvori" onClick={onClose} disabled={busy} className="-mr-2 -mt-1" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer ? <div className="flex flex-col-reverse gap-2 border-t border-slate-200 px-5 py-4 sm:flex-row sm:justify-end">{footer}</div> : null}
      </div>
    </div>,
    document.body
  );
}

/** Dijalog s formom: Enter šalje, gumbi su u podnožju. */
export function FormDialog({ open, onClose, title, onSubmit, submitLabel = 'Spremi', busy, error, size, children }) {
  const formId = useId();
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size={size}
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            Odustani
          </Button>
          <Button type="submit" form={formId} variant="primary" busy={busy}>
            {submitLabel}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) onSubmit();
        }}
        className="space-y-4"
      >
        <ErrorBox error={error} />
        {children}
      </form>
    </Dialog>
  );
}

/**
 * Potvrda radnje. `onConfirm` smije biti async: dok traje, gumbi su zaključani; ako baci
 * grešku, poruka se prikazuje u dijalogu i dijalog ostaje otvoren.
 */
export function ConfirmDialog({ open, onClose, title, children, confirmLabel = 'Potvrdi', tone = 'danger', onConfirm }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const run = async () => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy} data-autofocus>
            Odustani
          </Button>
          <Button variant={tone === 'danger' ? 'danger' : 'primary'} onClick={run} busy={busy}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-700">
        {children}
        <ErrorBox error={error} />
      </div>
    </Dialog>
  );
}

export function Toasts({ items, onDismiss }) {
  return createPortal(
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-center gap-2 p-4 sm:items-end">
      {items.map((t) => (
        <div
          key={t.id}
          role={t.tone === 'error' ? 'alert' : 'status'}
          className={cx(
            'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl px-4 py-3 text-sm shadow-lg ring-1',
            t.tone === 'error' ? 'bg-red-50 text-red-900 ring-red-200' : 'bg-slate-900 text-white ring-slate-900'
          )}
        >
          {t.tone === 'error' ? <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-400" aria-hidden="true" />}
          <div className="min-w-0 flex-1 break-words">{t.message}</div>
          <button type="button" aria-label="Zatvori obavijest" onClick={() => onDismiss(t.id)} className={cx('shrink-0 cursor-pointer rounded opacity-70 hover:opacity-100', FOCUS)}>
            <X className="size-4" aria-hidden="true" />
          </button>
        </div>
      ))}
    </div>,
    document.body
  );
}
