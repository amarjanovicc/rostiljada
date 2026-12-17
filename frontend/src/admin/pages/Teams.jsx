import { useEffect, useMemo, useState } from 'react';
import { Ban, CheckCircle2, ChevronLeft, ChevronRight, Download, Pencil, Plus, Search, Trash2, Undo2, UserCheck, Users, X } from 'lucide-react';
import { api } from '../api';
import { useEvent, useSession, useSubmit, useToast } from '../context';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, FormDialog, IconButton, Loading, Notice, SelectField, Spinner, TextField } from '../ui';
import { TEAM_STATUS, formatDateTime, formatTime, refId, useDebounced, useLoad } from '../util';

const PAGE_SIZE = 50;

function StatusBadge({ team }) {
  const s = TEAM_STATUS[team.status] || { label: team.status, tone: 'slate' };
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
      <Badge tone={s.tone}>{s.label}</Badge>
      {team.status === 'waitlist' && team.waitlistPosition ? <span className="whitespace-nowrap text-xs font-medium text-amber-800">{team.waitlistPosition}. u redu</span> : null}
    </span>
  );
}

function EditTeamDialog({ team, sport, emailRequired, onClose, onSaved }) {
  const open = Boolean(team);
  const [form, setForm] = useState({ nazivTima: '', odgovornaOsoba: '', email: '', clanovi: [] });
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();
  const min = sport?.minClanovi ?? 1;
  const max = sport?.maxClanovi ?? 50;

  useEffect(() => {
    if (team) {
      setForm({ nazivTima: team.nazivTima || '', odgovornaOsoba: team.odgovornaOsoba || '', email: team.email || '', clanovi: [...(team.clanovi || [])] });
      setLocal({});
      reset();
    }
  }, [team, reset]);

  if (!open) return null;

  const setMember = (i, value) => setForm((f) => ({ ...f, clanovi: f.clanovi.map((m, idx) => (idx === i ? value : m)) }));

  const onSubmit = async () => {
    const errs = {};
    const clanovi = form.clanovi.map((m) => m.trim());
    if (!form.nazivTima.trim()) errs.nazivTima = 'Upišite naziv tima.';
    if (!form.odgovornaOsoba.trim()) errs.odgovornaOsoba = 'Upišite kontakt odgovorne osobe.';
    if (form.email.trim() && !/^\S+@\S+\.\S+$/.test(form.email.trim())) errs.email = 'Upišite ispravnu email adresu.';
    else if (emailRequired && !form.email.trim()) errs.email = 'Email je obavezan jer event šalje potvrde emailom.';
    if (clanovi.some((m) => !m)) errs.clanovi = 'Upišite ime svakog člana ili uklonite prazna polja.';
    else if (clanovi.length < min || clanovi.length > max) errs.clanovi = min === max ? `Tim mora imati točno ${min} članova.` : `Tim mora imati između ${min} i ${max} članova.`;
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const ok = await submit(() =>
      api.updateTeam(team.id, { nazivTima: form.nazivTima.trim(), odgovornaOsoba: form.odgovornaOsoba.trim(), email: form.email.trim() || null, clanovi })
    );
    if (ok) onSaved();
  };

  // Dupli naziv i dupli kontakt stižu kao 409: pokaži ih uz polje na koje se odnose.
  const dupTeam = error?.code === 'duplicate_team' ? error.message : undefined;
  const dupContact = error?.code === 'duplicate_contact' ? error.message : undefined;
  const membersError = local.clanovi || fields.clanovi;

  return (
    <FormDialog open onClose={onClose} title={`Uredi prijavu «${team.nazivTima}»`} onSubmit={onSubmit} busy={busy} error={dupTeam || dupContact ? null : error}>
      <p className="text-sm text-slate-500">
        {team.sport?.naziv}
        {team.day?.naziv ? ` · ${team.day.naziv}` : ''}
      </p>
      <TextField label="Naziv tima" value={form.nazivTima} onChange={(e) => setForm((f) => ({ ...f, nazivTima: e.target.value }))} error={local.nazivTima || fields.nazivTima || dupTeam} maxLength={80} />
      <TextField
        label="Kontakt odgovorne osobe"
        value={form.odgovornaOsoba}
        onChange={(e) => setForm((f) => ({ ...f, odgovornaOsoba: e.target.value }))}
        error={local.odgovornaOsoba || fields.odgovornaOsoba || dupContact}
        maxLength={120}
      />
      <TextField
        label={emailRequired ? 'Email' : 'Email (nije obavezan)'}
        type="email"
        inputMode="email"
        value={form.email}
        onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
        error={local.email || fields.email}
        maxLength={200}
      />
      <fieldset>
        <legend className="mb-1 text-sm font-medium text-slate-700">
          Članovi <span className="font-normal text-slate-500">({min === max ? `točno ${min}` : `${min}–${max}`})</span>
        </legend>
        <ul className="space-y-2">
          {form.clanovi.map((m, i) => (
            <li key={i} className="flex items-center gap-2">
              <input
                type="text"
                aria-label={`Član ${i + 1}`}
                value={m}
                maxLength={80}
                onChange={(e) => setMember(i, e.target.value)}
                className="block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base text-slate-900 focus:outline-2 focus:outline-indigo-600 sm:text-sm"
              />
              {form.clanovi.length > min ? (
                <IconButton icon={X} label={`Ukloni člana ${i + 1}`} onClick={() => setForm((f) => ({ ...f, clanovi: f.clanovi.filter((_, idx) => idx !== i) }))} />
              ) : null}
            </li>
          ))}
        </ul>
        {membersError ? (
          <p role="alert" className="mt-2 text-sm text-red-700">
            {membersError}
          </p>
        ) : null}
        {form.clanovi.length < max ? (
          <Button size="sm" icon={Plus} className="mt-2" onClick={() => setForm((f) => ({ ...f, clanovi: [...f.clanovi, ''] }))}>
            Dodaj člana
          </Button>
        ) : (
          <p className="mt-2 text-sm text-slate-500">Dosegnut je najveći broj članova za ovaj sport.</p>
        )}
      </fieldset>
    </FormDialog>
  );
}

function TeamActions({ team, checkInOn, canDelete, busyId, compact, onEdit, onCancel, onDelete, onCheckIn }) {
  const busy = busyId === team.id;
  return (
    <div className={compact ? 'flex items-center gap-1' : 'flex flex-wrap items-center gap-1'}>
      {checkInOn && team.status === 'confirmed' && compact ? (
        team.checkedInAt ? (
          <IconButton icon={Undo2} disabled={busy} label={`Poništi dolazak tima ${team.nazivTima}`} onClick={() => onCheckIn(team, false)} />
        ) : (
          <IconButton icon={UserCheck} disabled={busy} label={`Označi dolazak tima ${team.nazivTima}`} onClick={() => onCheckIn(team, true)} className="text-emerald-700" />
        )
      ) : checkInOn && team.status === 'confirmed' ? (
        team.checkedInAt ? (
          <Button size="sm" variant="ghost" icon={Undo2} busy={busy} onClick={() => onCheckIn(team, false)} aria-label={`Poništi dolazak tima ${team.nazivTima}`}>
            Poništi dolazak
          </Button>
        ) : (
          <Button size="sm" icon={UserCheck} busy={busy} onClick={() => onCheckIn(team, true)} aria-label={`Označi dolazak tima ${team.nazivTima}`}>
            Označi dolazak
          </Button>
        )
      ) : null}
      {team.status !== 'cancelled' ? <IconButton icon={Pencil} label={`Uredi prijavu ${team.nazivTima}`} onClick={() => onEdit(team)} /> : null}
      {team.status !== 'cancelled' ? <IconButton icon={Ban} label={`Storniraj prijavu ${team.nazivTima}`} onClick={() => onCancel(team)} /> : null}
      {canDelete ? <IconButton icon={Trash2} tone="danger" label={`Trajno obriši prijavu ${team.nazivTima}`} onClick={() => onDelete(team)} /> : null}
    </div>
  );
}

function CheckedIn({ team }) {
  if (!team.checkedInAt) return null;
  return (
    <Badge tone="indigo">
      <CheckCircle2 className="size-3" aria-hidden="true" />
      Pristigao {formatTime(team.checkedInAt)}
    </Badge>
  );
}

export default function TeamsPage() {
  const { event, reload: reloadEvent } = useEvent();
  const { canManage, isVoditelj, user } = useSession();
  const toast = useToast();
  const checkInOn = Boolean(event.features?.checkIn);

  const allSports = useMemo(() => {
    const mine = isVoditelj ? new Set(user.sports || []) : null;
    const list = [];
    (event.days || []).forEach((day) => {
      (day.sports || []).forEach((sport) => {
        if (!mine || mine.has(sport.id)) list.push({ ...sport, dayId: day.id, dayName: day.naziv });
      });
    });
    return list;
  }, [event, isVoditelj, user]);
  const sportById = useMemo(() => new Map(allSports.map((s) => [s.id, s])), [allSports]);
  const days = useMemo(() => (event.days || []).filter((d) => !isVoditelj || allSports.some((s) => s.dayId === d.id)), [event, isVoditelj, allSports]);

  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 350);
  const [dayId, setDayId] = useState('');
  const [sportId, setSportId] = useState('');
  const [status, setStatus] = useState('');
  const [checkedIn, setCheckedIn] = useState('');
  const [page, setPage] = useState(1);

  const filters = useMemo(() => ({ q, dayId, sportId, status, checkedIn: checkInOn ? checkedIn : '' }), [q, dayId, sportId, status, checkedIn, checkInOn]);
  const filterKey = JSON.stringify(filters);

  useEffect(() => {
    setPage(1);
  }, [filterKey]);

  const { data, error, loading, reload } = useLoad((signal) => api.listTeams(event.id, { ...filters, page, limit: PAGE_SIZE }, signal), [event.id, filterKey, page]);

  const [editing, setEditing] = useState(null);
  const [cancelling, setCancelling] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState(null);
  const [exporting, setExporting] = useState(false);

  // Nakon svake izmjene i lista i brojači eventa dolaze ponovno sa servera.
  const refresh = () => Promise.all([reload(), reloadEvent()]);

  const items = data?.items || [];
  const total = data?.total ?? 0;
  const limit = data?.limit || PAGE_SIZE;
  const pages = Math.max(1, Math.ceil(total / limit));
  const from = total === 0 ? 0 : (page - 1) * limit + 1;
  const to = Math.min(total, (page - 1) * limit + items.length);
  const hasFilters = Boolean(q || dayId || sportId || status || filters.checkedIn);

  // Izmjena je obrisala zadnji zapis na stranici: vrati se na zadnju postojeću.
  useEffect(() => {
    if (data && page > 1 && items.length === 0) setPage(Math.max(1, Math.ceil(total / limit)));
  }, [data, page, items.length, total, limit]);

  const sportOptions = allSports.filter((s) => !dayId || s.dayId === dayId);

  const onCheckIn = async (team, on) => {
    setBusyId(team.id);
    setActionError(null);
    try {
      if (on) await api.checkInTeam(team.id);
      else await api.undoCheckIn(team.id);
      toast(on ? `Tim «${team.nazivTima}» je označen kao pristigao.` : `Dolazak tima «${team.nazivTima}» je poništen.`);
    } catch (err) {
      setActionError(err);
    } finally {
      await refresh();
      setBusyId(null);
    }
  };

  const onExport = async () => {
    setExporting(true);
    setActionError(null);
    try {
      const { blob, filename } = await api.exportTeams(event.id, filters);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `prijave-${event.slug || event.id}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast('CSV je preuzet.');
    } catch (err) {
      setActionError(err);
    } finally {
      setExporting(false);
    }
  };

  const clearFilters = () => {
    setSearch('');
    setDayId('');
    setSportId('');
    setStatus('');
    setCheckedIn('');
  };

  if (isVoditelj && allSports.length === 0) {
    return (
      <EmptyState icon={Users} title="Nije vam dodijeljen nijedan sport na ovom eventu">
        Prijave vidite samo za sportove koje vam je dodijelio administrator organizacije. Javite mu se da vam dodijeli sport.
      </EmptyState>
    );
  }

  const actionProps = { checkInOn, canDelete: canManage, busyId, onEdit: setEditing, onCancel: setCancelling, onDelete: setDeleting, onCheckIn };
  const editingSport = editing ? sportById.get(refId(editing.sport)) || (event.days || []).flatMap((d) => d.sports || []).find((s) => s.id === refId(editing.sport)) : null;

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
          <div className="col-span-2">
            <TextField
              label="Pretraga"
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Naziv tima, kontakt ili član"
            />
          </div>
          <SelectField
            label="Dan"
            value={dayId}
            onChange={(e) => {
              setDayId(e.target.value);
              setSportId('');
            }}
          >
            <option value="">Svi dani</option>
            {days.map((d) => (
              <option key={d.id} value={d.id}>
                {d.naziv}
              </option>
            ))}
          </SelectField>
          <SelectField label="Sport" value={sportId} onChange={(e) => setSportId(e.target.value)}>
            <option value="">{isVoditelj ? 'Svi moji sportovi' : 'Svi sportovi'}</option>
            {sportOptions.map((s) => (
              <option key={s.id} value={s.id}>
                {dayId ? s.naziv : `${s.naziv} (${s.dayName})`}
              </option>
            ))}
          </SelectField>
          <SelectField label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Bez storniranih</option>
            <option value="confirmed">Potvrđeni</option>
            <option value="waitlist">Lista čekanja</option>
            <option value="cancelled">Stornirani</option>
            <option value="all">Svi, i stornirani</option>
          </SelectField>
          {checkInOn ? (
            <SelectField label="Dolazak" value={checkedIn} onChange={(e) => setCheckedIn(e.target.value)}>
              <option value="">Svi</option>
              <option value="true">Pristigli</option>
              <option value="false">Nisu pristigli</option>
            </SelectField>
          ) : null}
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-center gap-2 text-sm text-slate-600" aria-live="polite">
          {loading ? <Spinner className="size-4" /> : null}
          {data ? (total === 0 ? 'Nema prijava' : `${from}–${to} od ${total} prijava`) : 'Učitavanje…'}
          {hasFilters ? (
            <button type="button" onClick={clearFilters} className="cursor-pointer rounded font-medium text-indigo-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
              Očisti filtre
            </button>
          ) : null}
        </p>
        <Button icon={Download} busy={exporting} onClick={onExport} disabled={!data || total === 0}>
          Izvezi CSV{hasFilters ? ' (filtrirano)' : ''}
        </Button>
      </div>

      <ErrorBox error={error} onRetry={reload} />
      <ErrorBox error={actionError} />

      {!data && loading ? (
        <Loading />
      ) : data && items.length === 0 ? (
        <EmptyState icon={hasFilters ? Search : Users} title={hasFilters ? 'Nijedna prijava ne odgovara filtrima' : 'Još nema prijava'} action={hasFilters ? <Button onClick={clearFilters}>Očisti filtre</Button> : null}>
          {hasFilters ? 'Promijenite ili očistite filtre.' : 'Prijave će se pojaviti ovdje čim se prvi tim prijavi.'}
        </EmptyState>
      ) : data ? (
        <>
          {/* Desktop: tablica */}
          <Card className="hidden overflow-x-auto md:block">
            <table className="w-full table-fixed text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th scope="col" className="w-[21%] px-3 py-3 font-medium">Tim</th>
                  <th scope="col" className="w-[13%] px-3 py-3 font-medium">Sport</th>
                  <th scope="col" className="w-[19%] px-3 py-3 font-medium">Kontakt</th>
                  <th scope="col" className="px-3 py-3 font-medium">Članovi</th>
                  <th scope="col" className="w-36 px-3 py-3 font-medium">Status</th>
                  <th scope="col" className="w-44 px-3 py-3 text-right font-medium">Radnje</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((team) => (
                  <tr key={team.id} className={team.status === 'cancelled' ? 'bg-slate-50 text-slate-500' : ''}>
                    <td className="px-3 py-3 align-top">
                      <p className="break-words font-medium text-slate-900">{team.nazivTima}</p>
                      <p className="text-xs text-slate-500">{formatDateTime(team.createdAt)}</p>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <p className="break-words">{team.sport?.naziv}</p>
                      <p className="text-xs text-slate-500">{team.day?.naziv}</p>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <p className="break-words">{team.odgovornaOsoba}</p>
                      {team.email ? <p className="break-all text-xs text-slate-500">{team.email}</p> : null}
                    </td>
                    <td className="px-3 py-3 align-top">
                      <p className="break-words">{(team.clanovi || []).join(', ')}</p>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge team={team} />
                        <CheckedIn team={team} />
                      </div>
                    </td>
                    <td className="px-3 py-3 align-top">
                      <div className="flex justify-end">
                        <TeamActions team={team} compact {...actionProps} />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>

          {/* Mobitel: kartice */}
          <ul className="space-y-3 md:hidden">
            {items.map((team) => (
              <li key={team.id}>
                <Card className={team.status === 'cancelled' ? 'bg-slate-50 p-4' : 'p-4'}>
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="break-words font-semibold text-slate-900">{team.nazivTima}</p>
                      <p className="text-sm text-slate-500">
                        {team.sport?.naziv}
                        {team.day?.naziv ? ` · ${team.day.naziv}` : ''}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <StatusBadge team={team} />
                      <CheckedIn team={team} />
                    </div>
                  </div>
                  <dl className="mt-3 space-y-1 text-sm">
                    <div className="flex gap-2">
                      <dt className="w-16 shrink-0 text-slate-500">Kontakt</dt>
                      <dd className="min-w-0 break-words text-slate-800">
                        {team.odgovornaOsoba}
                        {team.email ? <span className="block break-all text-slate-500">{team.email}</span> : null}
                      </dd>
                    </div>
                    <div className="flex gap-2">
                      <dt className="w-16 shrink-0 text-slate-500">Članovi</dt>
                      <dd className="min-w-0 break-words text-slate-800">{(team.clanovi || []).join(', ')}</dd>
                    </div>
                  </dl>
                  <div className="mt-3 border-t border-slate-100 pt-2">
                    <TeamActions team={team} {...actionProps} />
                  </div>
                </Card>
              </li>
            ))}
          </ul>

          {pages > 1 ? (
            <nav aria-label="Stranice" className="flex items-center justify-between gap-3">
              <Button icon={ChevronLeft} disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}>
                Prethodna
              </Button>
              <span className="text-sm text-slate-600">
                Stranica {page} od {pages}
              </span>
              <Button disabled={page >= pages || loading} onClick={() => setPage((p) => p + 1)}>
                Sljedeća
                <ChevronRight className="size-4" aria-hidden="true" />
              </Button>
            </nav>
          ) : null}
        </>
      ) : null}

      <EditTeamDialog
        team={editing}
        sport={editingSport}
        emailRequired={Boolean(event.features?.email)}
        onClose={() => setEditing(null)}
        onSaved={async () => {
          const name = editing.nazivTima;
          setEditing(null);
          await refresh();
          toast(`Prijava «${name}» je spremljena.`);
        }}
      />

      <ConfirmDialog
        open={Boolean(cancelling)}
        onClose={() => setCancelling(null)}
        title="Stornirati prijavu?"
        confirmLabel="Storniraj prijavu"
        onConfirm={async () => {
          const name = cancelling.nazivTima;
          try {
            await api.cancelTeam(cancelling.id);
          } finally {
            await refresh();
          }
          setCancelling(null);
          toast(`Prijava «${name}» je stornirana.`);
        }}
      >
        <p>
          Stornira se prijava tima <strong className="font-semibold text-slate-900">«{cancelling?.nazivTima}»</strong> ({cancelling?.sport?.naziv}). Prijava ostaje u
          evidenciji kao stornirana i ne može se vratiti.
        </p>
        {cancelling?.status === 'confirmed' && event.features?.waitlist ? <Notice tone="slate">Oslobođeno mjesto automatski dobiva prvi tim s liste čekanja.</Notice> : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Trajno obrisati prijavu?"
        confirmLabel="Trajno obriši"
        onConfirm={async () => {
          const name = deleting.nazivTima;
          try {
            await api.deleteTeam(deleting.id);
          } finally {
            await refresh();
          }
          setDeleting(null);
          toast(`Prijava «${name}» je trajno obrisana.`);
        }}
      >
        <p>
          Trajno se briše prijava tima <strong className="font-semibold text-slate-900">«{deleting?.nazivTima}»</strong> ({deleting?.sport?.naziv}) sa svim podacima.
          Radnja se ne može poništiti.
        </p>
        {deleting?.status === 'confirmed' && event.features?.waitlist ? <Notice tone="slate">Oslobođeno mjesto automatski dobiva prvi tim s liste čekanja.</Notice> : null}
        {deleting && deleting.status !== 'cancelled' ? <p className="text-slate-500">Ako želite zadržati trag o prijavi, umjesto brisanja je stornirajte.</p> : null}
      </ConfirmDialog>
    </div>
  );
}
