import { useCallback, useEffect, useRef, useState } from 'react';
import { safeUrl } from '../lib/format';
import { useThemeVars } from '../lib/theme';

/**
 * Uvodni ekran eventa (naslov, podnaslov, uvodni tekst, logo, sponzori).
 * Zatvara se gumbom, klikom bilo gdje ili tipkom Escape. Ako nema uvodnog teksta
 * koji treba pročitati, zatvara se sam nakon 2,5 s, kao i dosad.
 */
export default function IntroOverlay({ event, theme, onClose }) {
  const [fadeOut, setFadeOut] = useState(false);
  const buttonRef = useRef(null);
  const rootRef = useRef(null);
  useThemeVars(rootRef, theme);
  const closing = useRef(false);

  const texts = event.texts || {};
  const logo = safeUrl(event.logoUrl);
  const sponsors = (event.sponsorLogos || []).filter((s) => safeUrl(s?.url));

  const close = useCallback(() => {
    if (closing.current) return;
    closing.current = true;
    setFadeOut(true);
    setTimeout(onClose, 700);
  }, [onClose]);

  useEffect(() => {
    buttonRef.current?.focus({ preventScroll: true });
    const onKey = (e) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    const timer = texts.intro ? null : setTimeout(close, 2500);
    return () => {
      window.removeEventListener('keydown', onKey);
      if (timer) clearTimeout(timer);
    };
  }, [close, texts.intro]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="intro-title"
      onClick={close}
      ref={rootRef}
      className={`fixed inset-0 z-50 cursor-pointer overflow-y-auto bg-t-overlay text-t-label transition-opacity duration-700 ease-in-out ${
        fadeOut ? 'pointer-events-none opacity-0' : 'opacity-100'
      }`}
    >
      <div className="mx-auto flex min-h-full max-w-2xl flex-col items-center justify-center px-6 py-10 text-center">
        {logo && <img src={logo} alt="" referrerPolicy="no-referrer" className="mb-6 h-auto max-h-56 w-40 object-contain drop-shadow-lg md:w-64" />}

        <h1 id="intro-title" className="text-3xl font-extrabold leading-tight break-words md:text-5xl">
          {texts.naslov || event.naziv}
        </h1>

        {texts.podnaslov && <p className="mt-4 text-xl font-medium break-words md:text-2xl">{texts.podnaslov}</p>}
        {texts.intro && <p className="mt-4 text-base whitespace-pre-line break-words">{texts.intro}</p>}

        <button ref={buttonRef} type="button" onClick={close} className="t-btn mt-8 px-8 text-lg">
          Nastavi
        </button>

        {sponsors.length > 0 && (
          <ul className="mt-8 flex list-none flex-wrap items-center justify-center gap-4 p-0">
            {sponsors.map((s, i) => (
              <li key={i}>
                <img src={safeUrl(s.url)} alt={s.alt || ''} referrerPolicy="no-referrer" className="h-12 max-w-36 object-contain md:h-16" />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
