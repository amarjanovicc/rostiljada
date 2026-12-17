import { useEffect, useRef } from 'react';
import { AlertCircle, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { safeColor, useThemeVars } from '../lib/theme';

/** Omotač stranice: postavlja CSS varijable teme i pozadinu. */
export function ThemedPage({ theme, children, center = false }) {
  const ref = useRef(null);
  useThemeVars(ref, theme);
  const bg = safeColor(theme?.bg);
  useEffect(() => {
    if (!bg) return undefined;
    // Pozadina iza omotača (npr. kod "overscroll" povlačenja na mobitelu).
    document.body.style.backgroundColor = bg;
    return () => {
      document.body.style.backgroundColor = '';
    };
  }, [bg]);

  return (
    <div
      ref={ref}
      className={`t-page flex min-h-dvh flex-col items-center p-4 sm:p-6 ${center ? 'justify-center' : ''}`}
    >
      {children}
    </div>
  );
}

export function Spinner({ label = 'Učitavanje…' }) {
  return (
    <div role="status" className="flex flex-col items-center gap-4 py-8 text-center">
      <div className="spinner" aria-hidden="true" />
      <p className="font-semibold">{label}</p>
    </div>
  );
}

// Obavijesti imaju vlastitu pozadinu i boju teksta, pa su čitljive na svakoj temi.
const NOTICE = {
  error: { cls: 'border-red-300 bg-red-50 text-red-900', Icon: AlertCircle },
  warn: { cls: 'border-amber-300 bg-amber-50 text-amber-900', Icon: AlertTriangle },
  info: { cls: 'border-sky-300 bg-sky-50 text-sky-900', Icon: Info },
  success: { cls: 'border-green-300 bg-green-50 text-green-900', Icon: CheckCircle2 },
};

export function Notice({ kind = 'info', title, children, live = kind === 'error', className = '' }) {
  const { cls, Icon } = NOTICE[kind] || NOTICE.info;
  return (
    <div
      role={live ? 'alert' : undefined}
      className={`flex gap-3 rounded-xl border-2 p-4 text-left text-sm ${cls} ${className}`}
    >
      <Icon className="mt-0.5 h-5 w-5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2 break-words">
        {title && <p className="font-bold">{title}</p>}
        {children}
      </div>
    </div>
  );
}

/** Poruka uz polje forme. */
export function FieldError({ id, children }) {
  if (!children) return null;
  return (
    <p id={id} className="mt-2 flex items-start gap-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-medium text-red-900">
      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{children}</span>
    </p>
  );
}

const STATUS = {
  confirmed: { cls: 'bg-green-100 text-green-900 border-green-300', text: 'Potvrđeno' },
  waitlist: { cls: 'bg-amber-100 text-amber-900 border-amber-300', text: 'Lista čekanja' },
  cancelled: { cls: 'bg-gray-200 text-gray-800 border-gray-400', text: 'Stornirano' },
};

export function StatusBadge({ status, waitlistPosition }) {
  const s = STATUS[status] || { cls: 'bg-gray-200 text-gray-800 border-gray-400', text: status };
  const position = status === 'waitlist' && waitlistPosition ? ` · ${waitlistPosition}. u redu` : '';
  return (
    <span className={`inline-flex items-center rounded-full border-2 px-4 py-1.5 text-base font-bold ${s.cls}`}>
      {s.text}
      {position}
    </span>
  );
}

/** Samostalan ekran s jednom porukom (zatvoreno, nema eventa, greška, 404). */
export function MessageScreen({ theme, icon: Icon, title, children }) {
  return (
    <ThemedPage theme={theme} center>
      <main className="t-card w-full max-w-xl p-6 text-center sm:p-10">
        {Icon && <Icon className="mx-auto mb-4 h-14 w-14" aria-hidden="true" />}
        <h1 className="text-2xl font-extrabold leading-tight sm:text-3xl">{title}</h1>
        <div className="mt-4 space-y-4">{children}</div>
      </main>
    </ThemedPage>
  );
}
