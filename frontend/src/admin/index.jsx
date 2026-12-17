import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { api, clearSession, getStoredOrgId, getToken, setForbiddenHandler, setStoredOrgId, setUnauthorizedHandler } from './api';
import { SessionContext, ToastContext, useSession } from './context';
import { Button, ErrorBox, Loading, Toasts } from './ui';
import Layout from './Layout';
import Login from './pages/Login';
import EventsPage from './pages/Events';
import EventLayout from './pages/EventLayout';
import EventBasics from './pages/EventBasics';
import EventDays from './pages/EventDays';
import EventLook from './pages/EventLook';
import TeamsPage from './pages/Teams';
import CheckInPage from './pages/CheckIn';
import UsersPage from './pages/Users';
import { OrganizationsPage, OwnOrganizationPage } from './pages/Organizations';
import AccountPage from './pages/Account';
import { Forbidden, NotFound } from './pages/Misc';

function ToastHost({ children }) {
  const [items, setItems] = useState([]);
  const seq = useRef(0);
  const dismiss = useCallback((id) => setItems((list) => list.filter((t) => t.id !== id)), []);
  const toast = useCallback(
    (message, tone = 'success') => {
      seq.current += 1;
      const id = seq.current;
      setItems((list) => [...list.slice(-2), { id, message, tone }]);
      setTimeout(() => dismiss(id), tone === 'error' ? 8000 : 4000);
    },
    [dismiss]
  );
  return (
    <ToastContext.Provider value={toast}>
      {children}
      <Toasts items={items} onDismiss={dismiss} />
    </ToastContext.Provider>
  );
}

export function LoginPage() {
  return <Login />;
}

/** Ruta dostupna samo navedenim ulogama; ostalima objašnjava zašto je ne vide. */
function Only({ roles, children }) {
  const { role } = useSession();
  return roles.includes(role) ? children : <Forbidden />;
}

function EventIndex() {
  const { canManage } = useSession();
  return <Navigate to={canManage ? 'osnovno' : 'sportovi'} replace />;
}

export function AdminApp() {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState(null);
  const [bootError, setBootError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [orgs, setOrgs] = useState(null);
  const [orgsError, setOrgsError] = useState(null);
  const [orgId, setOrgIdState] = useState(getStoredOrgId);
  const hasToken = Boolean(getToken());

  // Svaki 401 (istekao ili opozvan token) vraća na prijavu s porukom.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      navigate('/login', { replace: true, state: { message: 'Sesija je istekla. Prijavite se ponovno.', tone: 'error' } });
    });
    return () => setUnauthorizedHandler(null);
  }, [navigate]);

  useEffect(() => {
    if (!hasToken) return undefined;
    const ctrl = new AbortController();
    setBootError(null);
    api
      .me(ctrl.signal)
      .then((res) => setUser(res.user))
      .catch((err) => {
        if (!ctrl.signal.aborted && err.status !== 401) setBootError(err);
      });
    return () => ctrl.abort();
  }, [hasToken, attempt]);

  // 403 usred sesije: uloga ili dodijeljeni sportovi su se možda promijenili. Ponovno učitaj
  // korisnika da se izbornik i ekrani usklade s onim što server stvarno dopušta.
  const lastRefresh = useRef(0);
  useEffect(() => {
    setForbiddenHandler(() => {
      if (Date.now() - lastRefresh.current < 5000) return;
      lastRefresh.current = Date.now();
      api
        .me()
        .then((res) => setUser(res.user))
        .catch(() => {});
    });
    return () => setForbiddenHandler(null);
  }, []);

  const isSuper = user?.role === 'superadmin';

  const reloadOrgs = useCallback(async () => {
    try {
      const res = await api.listOrganizations();
      setOrgs(res.items);
      setOrgsError(null);
      return res.items;
    } catch (err) {
      if (err.status !== 401) setOrgsError(err);
      return null;
    }
  }, []);

  useEffect(() => {
    if (isSuper) reloadOrgs();
  }, [isSuper, reloadOrgs]);

  const setOrgId = useCallback((id) => {
    setOrgIdState(id);
    setStoredOrgId(id);
  }, []);

  const logout = useCallback(() => {
    clearSession();
    navigate('/login', { replace: true, state: { message: 'Odjavljeni ste.', tone: 'info' } });
  }, [navigate]);

  const refreshUser = useCallback(async () => {
    const res = await api.me();
    setUser(res.user);
  }, []);

  const session = useMemo(() => {
    if (!user) return null;
    const role = user.role;
    const org = role === 'superadmin' ? (orgs || []).find((o) => o.id === orgId) || (orgs || [])[0] || null : user.organization;
    return {
      user,
      role,
      isSuper: role === 'superadmin',
      isOrgAdmin: role === 'orgadmin',
      isVoditelj: role === 'voditelj',
      canManage: role === 'superadmin' || role === 'orgadmin',
      orgs: orgs || [],
      orgsLoading: role === 'superadmin' && orgs === null && !orgsError,
      orgsError,
      org,
      setOrgId,
      reloadOrgs,
      refreshUser,
      logout,
    };
  }, [user, orgs, orgsError, orgId, setOrgId, reloadOrgs, refreshUser, logout]);

  if (!hasToken) {
    return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  }

  if (bootError) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50 p-6">
        <div className="w-full max-w-md space-y-4">
          <ErrorBox error={bootError} />
          <div className="flex gap-2">
            <Button variant="primary" onClick={() => setAttempt((n) => n + 1)}>
              Pokušaj ponovno
            </Button>
            <Button
              onClick={() => {
                clearSession();
                navigate('/login', { replace: true });
              }}
            >
              Odjava
            </Button>
          </div>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-slate-50">
        <Loading label="Provjera prijave…" />
      </div>
    );
  }

  return (
    <SessionContext.Provider value={session}>
      <ToastHost>
        <Routes>
          <Route element={<Layout />}>
            <Route index element={<Navigate to="eventi" replace />} />
            <Route path="eventi" element={<EventsPage />} />
            <Route path="eventi/:eventId" element={<EventLayout />}>
              <Route index element={<EventIndex />} />
              <Route
                path="osnovno"
                element={
                  <Only roles={['superadmin', 'orgadmin']}>
                    <EventBasics />
                  </Only>
                }
              />
              <Route path="sportovi" element={<EventDays />} />
              <Route
                path="izgled"
                element={
                  <Only roles={['superadmin', 'orgadmin']}>
                    <EventLook />
                  </Only>
                }
              />
              <Route path="prijave" element={<TeamsPage />} />
              <Route path="check-in" element={<CheckInPage />} />
              <Route path="*" element={<NotFound />} />
            </Route>
            <Route
              path="korisnici"
              element={
                <Only roles={['superadmin', 'orgadmin']}>
                  <UsersPage />
                </Only>
              }
            />
            <Route
              path="organizacije"
              element={
                <Only roles={['superadmin']}>
                  <OrganizationsPage />
                </Only>
              }
            />
            <Route
              path="organizacija"
              element={
                <Only roles={['orgadmin']}>
                  <OwnOrganizationPage />
                </Only>
              }
            />
            <Route path="racun" element={<AccountPage />} />
            <Route path="*" element={<NotFound />} />
          </Route>
        </Routes>
      </ToastHost>
    </SessionContext.Provider>
  );
}
