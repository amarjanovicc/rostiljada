import { useEffect } from 'react';
import { Link, NavLink, Outlet, useParams } from 'react-router-dom';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import { api } from '../api';
import { useSession } from '../context';
import { Badge, ErrorBox, Loading } from '../ui';
import { EVENT_STATUS, cx, publicUrl, useLoad } from '../util';

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

function Tab({ to, children }) {
  return (
    <NavLink
      to={to}
      className={({ isActive }) =>
        cx(
          'whitespace-nowrap border-b-2 px-3 py-2.5 text-sm font-medium transition-colors',
          isActive ? 'border-indigo-600 text-indigo-700' : 'border-transparent text-slate-600 hover:border-slate-300 hover:text-slate-900',
          FOCUS
        )
      }
    >
      {children}
    </NavLink>
  );
}

export default function EventLayout() {
  const { eventId } = useParams();
  const { canManage, isSuper, org, setOrgId } = useSession();
  const { data: event, error, loading, reload } = useLoad((signal) => api.getEvent(eventId, signal), [eventId]);

  // Superadmin je otvorio event druge organizacije (npr. izravnim linkom): uskladi odabir.
  const eventOrgId = event?.organization?.id;
  useEffect(() => {
    if (isSuper && eventOrgId && org && org.id !== eventOrgId) setOrgId(eventOrgId);
  }, [isSuper, eventOrgId, org, setOrgId]);

  const back = (
    <Link to="/admin/eventi" className={cx('mb-3 inline-flex items-center gap-1 rounded text-sm font-medium text-slate-600 hover:text-slate-900', FOCUS)}>
      <ArrowLeft className="size-4" aria-hidden="true" />
      Svi eventi
    </Link>
  );

  if (loading && !event) {
    return (
      <>
        {back}
        <Loading />
      </>
    );
  }

  if (!event) {
    return (
      <>
        {back}
        <ErrorBox error={error || 'Event nije pronađen.'} onRetry={error?.status === 404 ? undefined : reload} />
      </>
    );
  }

  const status = EVENT_STATUS[event.status] || EVENT_STATUS.draft;
  const orgSlug = event.organization?.slug;

  return (
    <>
      {back}
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="min-w-0 break-words text-xl font-semibold text-slate-900 sm:text-2xl">{event.naziv}</h1>
        <Badge tone={status.tone}>{status.label}</Badge>
        {orgSlug && event.status === 'active' ? (
          <a href={publicUrl(orgSlug)} target="_blank" rel="noopener noreferrer" className={cx('inline-flex items-center gap-1 rounded text-sm font-medium text-indigo-700 hover:underline', FOCUS)}>
            /{orgSlug}
            <ExternalLink className="size-3.5" aria-hidden="true" />
            <span className="sr-only">(otvara javnu stranicu u novoj kartici)</span>
          </a>
        ) : null}
      </div>

      <nav aria-label="Dijelovi eventa" className="-mx-4 mb-6 flex overflow-x-auto border-b border-slate-200 px-4 sm:mx-0 sm:px-0">
        {canManage ? <Tab to="osnovno">Osnovno</Tab> : null}
        <Tab to="sportovi">Dani i sportovi</Tab>
        {canManage ? <Tab to="izgled">Izgled</Tab> : null}
        <Tab to="prijave">Prijave</Tab>
        {event.features?.checkIn ? <Tab to="check-in">Check-in</Tab> : null}
      </nav>

      <ErrorBox error={error} onRetry={reload} className="mb-4" />
      <Outlet context={{ event, reload }} />
    </>
  );
}
