import { useEffect, useId, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Building2, CalendarDays, KeyRound, LogOut, Menu, Users, X } from 'lucide-react';
import { useSession } from './context';
import { ErrorBox } from './ui';
import { ROLE_LABEL, cx } from './util';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

function NavItem(props) {
  const { to, icon: Icon, children, onNavigate } = props;
  return (
    <NavLink
      to={to}
      onClick={onNavigate}
      className={({ isActive }) =>
        cx(
          'flex min-h-11 items-center gap-3 rounded-lg px-3 text-sm font-medium transition-colors',
          isActive ? 'bg-indigo-50 text-indigo-800' : 'text-slate-700 hover:bg-slate-100',
          FOCUS
        )
      }
    >
      <Icon className="size-4 shrink-0" aria-hidden="true" />
      {children}
    </NavLink>
  );
}

function OrgPicker({ onPicked }) {
  const { orgs, org, setOrgId, orgsLoading } = useSession();
  const navigate = useNavigate();
  const id = useId();
  if (orgsLoading) return <p className="px-3 text-sm text-slate-500">Učitavanje organizacija…</p>;
  if (orgs.length === 0) return <p className="px-3 text-sm text-slate-500">Još nema organizacija.</p>;
  return (
    <div className="px-3">
      <label htmlFor={id} className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">
        Radim u organizaciji
      </label>
      <select
        id={id}
        value={org?.id || ''}
        onChange={(e) => {
          setOrgId(e.target.value);
          // Eventi i korisnici pripadaju organizaciji: vrati se na popis nove organizacije.
          navigate('/admin/eventi');
          onPicked();
        }}
        className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:outline-2 focus:outline-indigo-600 sm:text-sm"
      >
        {orgs.map((o) => (
          <option key={o.id} value={o.id}>
            {o.naziv}
          </option>
        ))}
      </select>
    </div>
  );
}

function SidebarContent({ onNavigate }) {
  const { user, role, isSuper, isOrgAdmin, canManage, org, logout } = useSession();
  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-5">
        <p className="text-base font-semibold text-slate-900">Prijave timova</p>
        {!isSuper && org ? <p className="mt-0.5 truncate text-sm text-slate-500">{org.naziv}</p> : null}
      </div>

      {isSuper ? (
        <div className="mb-4">
          <OrgPicker onPicked={onNavigate} />
        </div>
      ) : null}

      <nav aria-label="Glavna navigacija" className="flex-1 space-y-1 overflow-y-auto px-2">
        <NavItem to="/admin/eventi" icon={CalendarDays} onNavigate={onNavigate}>
          Eventi
        </NavItem>
        {canManage ? (
          <NavItem to="/admin/korisnici" icon={Users} onNavigate={onNavigate}>
            Korisnici
          </NavItem>
        ) : null}
        {isSuper ? (
          <NavItem to="/admin/organizacije" icon={Building2} onNavigate={onNavigate}>
            Organizacije
          </NavItem>
        ) : null}
        {isOrgAdmin ? (
          <NavItem to="/admin/organizacija" icon={Building2} onNavigate={onNavigate}>
            Organizacija
          </NavItem>
        ) : null}
      </nav>

      <div className="space-y-1 border-t border-slate-200 p-2">
        <div className="px-3 py-2">
          <p className="truncate text-sm font-medium text-slate-900">{user.username}</p>
          <p className="text-xs text-slate-500">{ROLE_LABEL[role] || role}</p>
        </div>
        <NavItem to="/admin/racun" icon={KeyRound} onNavigate={onNavigate}>
          Promjena lozinke
        </NavItem>
        <button
          type="button"
          onClick={logout}
          className={cx('flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-lg px-3 text-sm font-medium text-slate-700 hover:bg-slate-100', FOCUS)}
        >
          <LogOut className="size-4 shrink-0" aria-hidden="true" />
          Odjava
        </button>
      </div>
    </div>
  );
}

export default function Layout() {
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const { orgsError, reloadOrgs } = useSession();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  return (
    <div className="min-h-dvh bg-slate-50 text-slate-900 [--t-label:#4f46e5]">
      <a href="#sadrzaj" className="sr-only focus:not-sr-only focus:fixed focus:left-2 focus:top-2 focus:z-[70] focus:rounded-lg focus:bg-white focus:px-3 focus:py-2 focus:text-sm focus:shadow">
        Preskoči na sadržaj
      </a>

      {/* Mobilna traka */}
      <header className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-slate-200 bg-white px-3 lg:hidden">
        <button
          type="button"
          aria-label="Otvori izbornik"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className={cx('inline-flex size-10 cursor-pointer items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100', FOCUS)}
        >
          <Menu className="size-5" aria-hidden="true" />
        </button>
        <p className="font-semibold">Prijave timova</p>
      </header>

      {/* Mobilni izbornik */}
      {open ? (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-slate-900/50" aria-hidden="true" onClick={() => setOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-white shadow-xl">
            <button
              type="button"
              aria-label="Zatvori izbornik"
              onClick={() => setOpen(false)}
              className={cx('absolute right-2 top-3 inline-flex size-10 cursor-pointer items-center justify-center rounded-lg text-slate-700 hover:bg-slate-100', FOCUS)}
            >
              <X className="size-5" aria-hidden="true" />
            </button>
            <SidebarContent onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      ) : null}

      {/* Bočna traka na desktopu */}
      <aside className="fixed inset-y-0 left-0 z-20 hidden w-64 border-r border-slate-200 bg-white lg:block">
        <SidebarContent onNavigate={() => {}} />
      </aside>

      <main id="sadrzaj" className="lg:pl-64">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          {orgsError ? <ErrorBox error={orgsError} onRetry={reloadOrgs} className="mb-4" /> : null}
          <Outlet />
        </div>
      </main>
    </div>
  );
}
