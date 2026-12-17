import { createContext, useCallback, useContext, useState } from 'react';

export const SessionContext = createContext(null);
/** { user, role, isSuper, isOrgAdmin, isVoditelj, canManage, orgs, org, setOrgId, reloadOrgs, logout } */
export const useSession = () => useContext(SessionContext);

export const ToastContext = createContext(() => {});
/** toast(poruka, 'success' | 'error') */
export const useToast = () => useContext(ToastContext);

/**
 * Stanje slanja forme: `submit(fn)` pokreće fn, hvata ApiError i izlaže poruku i greške po poljima.
 * Vraća rezultat fn ili `undefined` ako je došlo do greške.
 */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = useCallback(async (fn) => {
    setBusy(true);
    setError(null);
    try {
      const result = await fn();
      // 204 nema tijelo: i dalje je uspjeh.
      return result === undefined || result === null || result === '' ? true : result;
    } catch (err) {
      setError(err);
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);

  const reset = useCallback(() => setError(null), []);
  return { busy, error, fields: error?.fields || {}, submit, reset };
}

/** Unutar eventa: { event, reload } — event s danima i sportovima; reload() ga ponovno dohvaća sa servera. */
export { useOutletContext as useEvent } from 'react-router-dom';
