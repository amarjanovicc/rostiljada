import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Archive, Building2, CalendarDays, ClipboardList, Copy, FileEdit, Pencil, Play, Plus, ScanLine, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useSession } from '../context';
import { Badge, Button, Card, EmptyState, ErrorBox, Loading, PageHeader } from '../ui';
import { EVENT_STATUS, cx, formatDateTime, useLoad } from '../util';
import { CreateEventDialog, DeleteEventDialog, DuplicateDialog, StatusDialog } from './EventActions';

const ORDER = { active: 0, draft: 1, archived: 2 };

const linkBtn =
  'inline-flex min-h-9 items-center justify-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600';

function Stat({ label, value }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-xs text-slate-500">{label}</dt>
      <dd className="text-lg font-semibold tabular-nums text-slate-900">{value ?? 0}</dd>
    </div>
  );
}

function EventCard({ event, canManage, onStatus, onDuplicate, onDelete }) {
  const status = EVENT_STATUS[event.status] || EVENT_STATUS.draft;
  const stats = event.stats || {};
  const base = `/admin/eventi/${event.id}`;
  return (
    <Card className="p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="break-words text-lg font-semibold text-slate-900">
              <Link to={base} className="rounded hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
                {event.naziv}
              </Link>
            </h2>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          <p className="mt-1 text-sm text-slate-500">
            {event.opensAt ? `Otvaranje: ${formatDateTime(event.opensAt)}` : 'Otvaranje nije zadano'}
            {' · '}
            {event.closesAt ? `Zatvaranje: ${formatDateTime(event.closesAt)}` : 'Zatvaranje nije zadano'}
          </p>
        </div>
      </div>

      <dl className={cx('mt-4 grid gap-3', event.features?.checkIn ? 'grid-cols-4' : 'grid-cols-3')}>
        <Stat label="Potvrđeni" value={stats.confirmed} />
        <Stat label="Na čekanju" value={stats.waitlist} />
        <Stat label="Stornirani" value={stats.cancelled} />
        {event.features?.checkIn ? <Stat label="Pristigli" value={stats.checkedIn} /> : null}
      </dl>

      <div className="mt-4 flex flex-wrap gap-2 border-t border-slate-100 pt-4">
        <Link to={`${base}/prijave`} className={linkBtn}>
          <ClipboardList className="size-4" aria-hidden="true" />
          Prijave
        </Link>
        {event.features?.checkIn ? (
          <Link to={`${base}/check-in`} className={linkBtn}>
            <ScanLine className="size-4" aria-hidden="true" />
            Check-in
          </Link>
        ) : null}
        {canManage ? (
          <>
            <Link to={`${base}/osnovno`} className={linkBtn}>
              <Pencil className="size-4" aria-hidden="true" />
              Uredi
            </Link>
            <span className="hidden flex-1 sm:block" />
            {event.status !== 'active' ? (
              <Button size="sm" icon={Play} onClick={() => onStatus(event, 'active')}>
                Aktiviraj
              </Button>
            ) : null}
            {event.status === 'active' ? (
              <Button size="sm" icon={FileEdit} onClick={() => onStatus(event, 'draft')}>
                Vrati u skicu
              </Button>
            ) : null}
            {event.status !== 'archived' ? (
              <Button size="sm" icon={Archive} onClick={() => onStatus(event, 'archived')}>
                Arhiviraj
              </Button>
            ) : null}
            <Button size="sm" icon={Copy} onClick={() => onDuplicate(event)}>
              Dupliciraj
            </Button>
            {event.status === 'draft' ? (
              <Button size="sm" variant="dangerGhost" icon={Trash2} onClick={() => onDelete(event)}>
                Obriši
              </Button>
            ) : null}
          </>
        ) : (
          <Link to={`${base}/sportovi`} className={linkBtn}>
            <CalendarDays className="size-4" aria-hidden="true" />
            Dani i sportovi
          </Link>
        )}
      </div>
    </Card>
  );
}

export default function EventsPage() {
  const { isSuper, canManage, org, orgsLoading } = useSession();
  const navigate = useNavigate();
  const orgId = isSuper ? org?.id : undefined;
  const ready = !isSuper || Boolean(org);
  const { data, error, loading, reload } = useLoad(
    (signal) => (ready ? api.listEvents({ organizationId: orgId }, signal) : Promise.resolve({ items: [] })),
    [orgId, ready]
  );
  const [creating, setCreating] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null);
  const [duplicating, setDuplicating] = useState(null);
  const [deleting, setDeleting] = useState(null);

  if (isSuper && orgsLoading) return <Loading />;

  if (isSuper && !org) {
    return (
      <>
        <PageHeader title="Eventi" />
        <EmptyState
          icon={Building2}
          title="Još nema nijedne organizacije"
          action={
            <Link to="/admin/organizacije" className={linkBtn}>
              Otvori organizacije
            </Link>
          }
        >
          Eventi pripadaju organizaciji. Prvo stvorite organizaciju, pa u njoj event.
        </EmptyState>
      </>
    );
  }

  const events = [...(data?.items || [])].sort(
    (a, b) => (ORDER[a.status] ?? 9) - (ORDER[b.status] ?? 9) || String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
  );

  return (
    <>
      <PageHeader
        title="Eventi"
        description={org ? `${org.naziv} · javni link: /${org.slug}` : undefined}
        actions={
          canManage ? (
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              Novi event
            </Button>
          ) : null
        }
      />

      <ErrorBox error={error} onRetry={reload} className="mb-4" />

      {loading && !data ? (
        <Loading />
      ) : data && events.length === 0 ? (
        <EmptyState
          icon={CalendarDays}
          title="Još nema evenata"
          action={
            canManage ? (
              <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
                Novi event
              </Button>
            ) : null
          }
        >
          {canManage ? 'Stvorite prvi event, dodajte dane i sportove, pa ga aktivirajte.' : 'Administrator organizacije još nije stvorio nijedan event.'}
        </EmptyState>
      ) : (
        <div className="space-y-4">
          {events.map((event) => (
            <EventCard
              key={event.id}
              event={event}
              canManage={canManage}
              onStatus={(e, target) => setStatusTarget({ event: e, target })}
              onDuplicate={setDuplicating}
              onDelete={setDeleting}
            />
          ))}
        </div>
      )}

      <CreateEventDialog
        open={creating}
        org={org}
        isSuper={isSuper}
        onClose={() => setCreating(false)}
        onCreated={(created) => {
          setCreating(false);
          navigate(`/admin/eventi/${created.id}/osnovno`);
        }}
      />
      <StatusDialog event={statusTarget?.event} target={statusTarget?.target} onClose={() => setStatusTarget(null)} onDone={reload} />
      <DuplicateDialog
        event={duplicating}
        onClose={() => setDuplicating(null)}
        onCreated={(created) => {
          setDuplicating(null);
          navigate(`/admin/eventi/${created.id}/osnovno`);
        }}
      />
      <DeleteEventDialog event={deleting} onClose={() => setDeleting(null)} onDeleted={reload} />
    </>
  );
}
