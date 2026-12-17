import { useEffect, useRef, useState } from 'react';

const pad = (n) => String(n).padStart(2, '0');

/**
 * Odbrojavanje do `targetMs` po serverskom satu: `clockOffset` je razlika
 * (server - uređaj) izmjerena pri dohvatu konfiguracije, pa krivo namješten sat
 * uređaja ne utječe na prikaz. `onZero` se poziva jednom.
 */
export default function Countdown({ targetMs, clockOffset, onZero }) {
  const remainingNow = () => Math.max(0, targetMs - (Date.now() + clockOffset));
  const [remaining, setRemaining] = useState(remainingNow);
  const fired = useRef(false);
  const onZeroRef = useRef(onZero);
  onZeroRef.current = onZero;

  useEffect(() => {
    fired.current = false;
    const tick = () => {
      const left = Math.max(0, targetMs - (Date.now() + clockOffset));
      setRemaining(left);
      if (left <= 0 && !fired.current) {
        fired.current = true;
        onZeroRef.current?.();
      }
    };
    tick();
    const interval = setInterval(tick, 250);
    return () => clearInterval(interval);
  }, [targetMs, clockOffset]);

  const total = Math.ceil(remaining / 1000);
  const parts = [
    { value: Math.floor(total / 86400), label: 'dana' },
    { value: Math.floor((total % 86400) / 3600), label: 'sati' },
    { value: Math.floor((total % 3600) / 60), label: 'min' },
    { value: total % 60, label: 'sek' },
  ];
  const visible = parts[0].value > 0 ? parts : parts.slice(1);

  return (
    <div role="timer" aria-label="Vrijeme do otvaranja prijava" className="flex justify-center gap-2 sm:gap-4">
      {visible.map(({ value, label }) => (
        <div key={label} className="w-18 rounded-2xl bg-t-btn px-1 py-3 text-t-btn-text sm:w-24 sm:py-4">
          <div className="text-3xl font-extrabold tabular-nums sm:text-5xl">{pad(value)}</div>
          <div className="mt-1 text-xs font-semibold uppercase tracking-wide sm:text-sm">{label}</div>
        </div>
      ))}
    </div>
  );
}
