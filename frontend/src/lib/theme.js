// Mapiranje `theme` objekta iz API-ja na CSS varijable (zadane vrijednosti su u index.css).
import { useLayoutEffect } from 'react';

const VARS = {
  bg: '--t-bg',
  bgOverlay: '--t-bg-overlay',
  cardBg: '--t-card-bg',
  labelColor: '--t-label',
  buttonBg: '--t-button-bg',
  buttonText: '--t-button-text',
  buttonBorder: '--t-button-border',
  stepCompleted: '--t-step-completed',
  stepCurrent: '--t-step-current',
  stepUpcoming: '--t-step-upcoming',
  stepTextColor: '--t-step-text',
};

// Dozvoljeni su samo hex, rgb()/rgba() i hsl()/hsla() zapisi. Sve ostalo (imena boja,
// url(), var(), izrazi) se odbacuje i vrijedi zadana boja iz index.css.
const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const FUNC = /^(?:rgb|hsl)a?\(\s*[0-9.]+(?:deg|%)?(?:\s*[,\s/]\s*[0-9.]+%?){2,3}\s*\)$/i;

/** Vraća boju ako je u dozvoljenom zapisu, inače null. */
export function safeColor(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim();
  if (v.length > 64) return null;
  return HEX.test(v) || FUNC.test(v) ? v : null;
}

/**
 * Postavlja boje teme kao CSS varijable na element, isključivo preko
 * `style.setProperty` i tek nakon provjere svake vrijednosti. Ključ koji nedostaje
 * ili nije ispravna boja se uklanja, pa vrijedi zadana vrijednost.
 */
export function useThemeVars(ref, theme) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    for (const [key, cssVar] of Object.entries(VARS)) {
      const color = safeColor(theme?.[key]);
      if (color) el.style.setProperty(cssVar, color);
      else el.style.removeProperty(cssVar);
    }
  }, [ref, theme]);
}
