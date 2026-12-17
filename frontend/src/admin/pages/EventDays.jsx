import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, CalendarPlus, Clock, MapPin, Palette, Pencil, Plus, Power, Trash2, User, Users } from 'lucide-react';
import { api } from '../api';
import { useEvent, useSession, useSubmit, useToast } from '../context';
import { Badge, Button, Card, Checkbox, ConfirmDialog, Dialog, EmptyState, ErrorBox, FormDialog, IconButton, Notice, TextAreaField, TextField } from '../ui';
import { cx, dateInputToIso, formatDay, isoToDateInput } from '../util';

function Capacity({ sport }) {
  const max = sport.maxTimovi || 0;
  const count = sport.confirmedCount || 0;
  const pct = max > 0 ? Math.min(100, Math.round((count / max) * 100)) : 0;
  const full = max > 0 && count >= max;
  return (
    <div className="w-full sm:w-60 sm:shrink-0">
      <div className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold tabular-nums text-slate-900">
          {count}/{max}
          <span className="ml-1 font-normal text-slate-500">timova</span>
        </span>
        {sport.waitlistCount > 0 ? <Badge tone="amber">+{sport.waitlistCount} na čekanju</Badge> : full ? <Badge tone="slate">Popunjeno</Badge> : null}
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200" role="presentation">
        <div className={cx('h-full rounded-full', full ? 'bg-amber-500' : 'bg-emerald-500')} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

function DayDialog({ open, day, eventId, onClose, onSaved }) {
  const [naziv, setNaziv] = useState('');
  const [datum, setDatum] = useState('');
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setNaziv(day?.naziv || '');
      setDatum(isoToDateInput(day?.datum));
      setLocal({});
      reset();
    }
  }, [open, day, reset]);

  const onSubmit = async () => {
    if (!naziv.trim()) {
      setLocal({ naziv: 'Upišite naziv dana.' });
      return;
    }
    setLocal({});
    const body = { naziv: naziv.trim(), datum: dateInputToIso(datum) };
    const ok = await submit(() => (day ? api.updateDay(day.id, body) : api.createDay(eventId, body)));
    if (ok) onSaved(day ? 'Dan je spremljen.' : 'Dan je dodan.');
  };

  // Dupli naziv stiže kao 409 conflict: pokaži ga uz polje naziva.
  const nameError = local.naziv || fields.naziv || (error?.code === 'conflict' ? error.message : undefined);

  return (
    <FormDialog open={open} onClose={onClose} title={day ? `Uredi dan «${day.naziv}»` : 'Novi dan'} onSubmit={onSubmit} busy={busy} error={error?.code === 'conflict' ? null : error} size="sm">
      <TextField label="Naziv" value={naziv} onChange={(e) => setNaziv(e.target.value)} error={nameError} placeholder="npr. Dan 1" hint="Mora biti jedinstven unutar eventa." />
      <TextField label="Datum" type="date" value={datum} onChange={(e) => setDatum(e.target.value)} error={fields.datum} hint="Nije obavezno." />
    </FormDialog>
  );
}

const emptySport = { naziv: '', voditelj: '', vrijeme: '', lokacija: '', opis: '', minClanovi: '1', maxClanovi: '', maxTimovi: '', aktivan: true };

function SportDialog({ open, sport, day, waitlistEnabled, onClose, onSaved }) {
  const [form, setForm] = useState(emptySport);
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setForm(
        sport
          ? {
              naziv: sport.naziv || '',
              voditelj: sport.voditelj || '',
              vrijeme: sport.vrijeme || '',
              lokacija: sport.lokacija || '',
              opis: sport.opis || '',
              minClanovi: String(sport.minClanovi ?? 1),
              maxClanovi: String(sport.maxClanovi ?? ''),
              maxTimovi: String(sport.maxTimovi ?? ''),
              aktivan: sport.aktivan !== false,
            }
          : emptySport
      );
      setLocal({});
      reset();
    }
  }, [open, sport, reset]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));

  const onSubmit = async () => {
    const errs = {};
    const min = Number(form.minClanovi);
    const max = Number(form.maxClanovi);
    const teams = Number(form.maxTimovi);
    if (!form.naziv.trim()) errs.naziv = 'Upišite naziv sporta.';
    if (form.minClanovi === '' || !Number.isInteger(min) || min < 1) errs.minClanovi = 'Cijeli broj, najmanje 1.';
    if (form.maxClanovi === '' || !Number.isInteger(max) || max < 1) errs.maxClanovi = 'Cijeli broj, najmanje 1.';
    else if (!errs.minClanovi && max < min) errs.maxClanovi = 'Ne može biti manje od najmanjeg broja članova.';
    if (form.maxTimovi === '' || !Number.isInteger(teams) || teams < 0) errs.maxTimovi = 'Upišite cijeli broj (0 ili više).';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const body = {
      naziv: form.naziv.trim(),
      voditelj: form.voditelj.trim(),
      vrijeme: form.vrijeme.trim(),
      lokacija: form.lokacija.trim(),
      opis: form.opis.trim(),
      minClanovi: min,
      maxClanovi: max,
      maxTimovi: teams,
      aktivan: form.aktivan,
    };
    const ok = await submit(() => (sport ? api.updateSport(sport.id, body) : api.createSport(day.id, body)));
    if (ok) onSaved(sport ? 'Sport je spremljen.' : 'Sport je dodan.');
  };

  const nameError = local.naziv || fields.naziv || (error?.code === 'conflict' ? error.message : undefined);
  const teams = Number(form.maxTimovi);
  const confirmed = sport?.confirmedCount || 0;
  const waiting = sport?.waitlistCount || 0;
  let capacityNote = null;
  if (sport && form.maxTimovi !== '' && Number.isInteger(teams)) {
    if (teams < confirmed) {
      capacityNote = `Trenutno je potvrđeno ${confirmed} timova. Nitko neće biti izbačen: sport ostaje popunjen dok se broj potvrđenih ne spusti ispod ${teams}.`;
    } else if (teams > (sport.maxTimovi || 0) && waiting > 0) {
      const promoted = Math.min(waiting, teams - confirmed);
      if (promoted > 0) capacityNote = `Na listi čekanja je ${waiting} timova. Nakon spremanja prvih ${promoted} automatski dobiva mjesto.`;
    }
  }

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={sport ? `Uredi sport «${sport.naziv}»` : `Novi sport (${day?.naziv || ''})`}
      onSubmit={onSubmit}
      busy={busy}
      error={error?.code === 'conflict' ? null : error}
      size="lg"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Naziv" value={form.naziv} onChange={set('naziv')} error={nameError} placeholder="npr. Košarka 3x3" className="sm:col-span-2" />
        <TextField label="Vrijeme" value={form.vrijeme} onChange={set('vrijeme')} error={fields.vrijeme} placeholder="npr. 15:00-17:00h" />
        <TextField label="Lokacija" value={form.lokacija} onChange={set('lokacija')} error={fields.lokacija} placeholder="npr. Igralište FOI" />
        <TextField label="Voditelj (prikazuje se javno)" value={form.voditelj} onChange={set('voditelj')} error={fields.voditelj} placeholder="Ime i kontakt" className="sm:col-span-2" hint="Tekst za sudionike. Pristup prijavama voditelju dodjeljujete u Korisnicima." />
        <TextAreaField label="Opis i pravila" value={form.opis} onChange={set('opis')} error={fields.opis} rows={4} className="sm:col-span-2" />
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        <TextField label="Najmanje članova" type="number" inputMode="numeric" min={1} value={form.minClanovi} onChange={set('minClanovi')} error={local.minClanovi || fields.minClanovi} />
        <TextField label="Najviše članova" type="number" inputMode="numeric" min={1} value={form.maxClanovi} onChange={set('maxClanovi')} error={local.maxClanovi || fields.maxClanovi} />
        <TextField label="Najviše timova" type="number" inputMode="numeric" min={0} value={form.maxTimovi} onChange={set('maxTimovi')} error={local.maxTimovi || fields.maxTimovi} className="col-span-2 sm:col-span-1" />
      </div>
      {capacityNote ? <Notice tone="amber">{capacityNote}</Notice> : null}
      <Checkbox
        label="Sport je aktivan"
        hint={
          sport && !sport.aktivan && waiting > 0 && waitlistEnabled
            ? 'Neaktivan sport ne prima prijave i ne vidi se javno. Ponovnom aktivacijom slobodna mjesta pune se s liste čekanja.'
            : 'Neaktivan sport ne prima prijave i ne vidi se na javnoj stranici.'
        }
        checked={form.aktivan}
        onChange={set('aktivan')}
      />
    </FormDialog>
  );
}

/** Brisanje sporta: ako server odbije (409, sport ima prijave), nudi deaktivaciju. */
function DeleteSportDialog({ sport, onClose, onDone }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const open = Boolean(sport);

  useEffect(() => {
    if (open) setError(null);
  }, [open, sport]);

  if (!open) return null;
  const blocked = error?.code === 'conflict';

  const run = async (fn, message) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await onDone(message);
      onClose();
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title="Obrisati sport?"
      size="sm"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy} data-autofocus>
            Odustani
          </Button>
          {blocked ? (
            sport.aktivan !== false ? (
              <Button variant="primary" busy={busy} onClick={() => run(() => api.updateSport(sport.id, { aktivan: false }), `Sport «${sport.naziv}» je deaktiviran.`)}>
                Deaktiviraj sport
              </Button>
            ) : null
          ) : (
            <Button variant="danger" busy={busy} onClick={() => run(() => api.deleteSport(sport.id), `Sport «${sport.naziv}» je obrisan.`)}>
              Obriši sport
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-700">
        <p>
          Trajno se briše sport <strong className="font-semibold text-slate-900">«{sport.naziv}»</strong>. Radnja se ne može poništiti.
        </p>
        <ErrorBox error={error} />
        {blocked ? (
          <Notice tone="amber">
            Sport koji ima prijave (uključujući stornirane) ne može se obrisati, da se podaci o timovima ne izgube.{' '}
            {sport.aktivan !== false
              ? 'Umjesto toga ga deaktivirajte: nestaje s javne stranice i ne prima nove prijave, a postojeće ostaju sačuvane.'
              : 'Sport je već deaktiviran, pa se ne vidi javno i ne prima prijave.'}
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

function SportRow({ sport, index, count, readOnly, mine, busy, onMove, onEdit, onDelete, onToggle }) {
  const inactive = sport.aktivan === false;
  return (
    <li className={cx('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:px-5', inactive && 'bg-slate-50')}>
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className={cx('break-words font-medium', inactive ? 'text-slate-500' : 'text-slate-900')}>{sport.naziv}</span>
          {inactive ? <Badge tone="slate">Neaktivan</Badge> : null}
          {mine ? <Badge tone="indigo">Vaš sport</Badge> : null}
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-slate-500">
          {sport.vrijeme ? (
            <span className="inline-flex items-center gap-1">
              <Clock className="size-3.5" aria-hidden="true" />
              {sport.vrijeme}
            </span>
          ) : null}
          {sport.lokacija ? (
            <span className="inline-flex items-center gap-1">
              <MapPin className="size-3.5" aria-hidden="true" />
              {sport.lokacija}
            </span>
          ) : null}
          {sport.voditelj ? (
            <span className="inline-flex items-center gap-1">
              <User className="size-3.5" aria-hidden="true" />
              {sport.voditelj}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1">
            <Users className="size-3.5" aria-hidden="true" />
            {sport.minClanovi === sport.maxClanovi ? `${sport.maxClanovi} članova` : `${sport.minClanovi ?? 1}–${sport.maxClanovi} članova`}
          </span>
        </div>
      </div>
      <Capacity sport={sport} />
      {readOnly ? null : (
        <div className="-ml-2 flex items-center sm:ml-0">
          <IconButton icon={ArrowUp} label={`Pomakni «${sport.naziv}» gore`} disabled={busy || index === 0} onClick={() => onMove(-1)} />
          <IconButton icon={ArrowDown} label={`Pomakni «${sport.naziv}» dolje`} disabled={busy || index === count - 1} onClick={() => onMove(1)} />
          <IconButton icon={Power} label={inactive ? `Aktiviraj «${sport.naziv}»` : `Deaktiviraj «${sport.naziv}»`} disabled={busy} onClick={onToggle} className={inactive ? '' : 'text-emerald-700'} />
          <IconButton icon={Pencil} label={`Uredi «${sport.naziv}»`} onClick={onEdit} />
          <IconButton icon={Trash2} tone="danger" label={`Obriši «${sport.naziv}»`} onClick={onDelete} />
        </div>
      )}
    </li>
  );
}

const moved = (list, index, delta) => {
  const next = [...list];
  const [item] = next.splice(index, 1);
  next.splice(index + delta, 0, item);
  return next.map((x) => x.id);
};

export default function EventDays() {
  const { event, reload } = useEvent();
  const { canManage, user, isVoditelj } = useSession();
  const toast = useToast();
  const readOnly = !canManage;
  const days = event.days || [];
  const mySports = new Set(isVoditelj ? user.sports || [] : []);

  const [dayDialog, setDayDialog] = useState(null); // { day? }
  const [sportDialog, setSportDialog] = useState(null); // { day, sport? }
  const [deletingDay, setDeletingDay] = useState(null);
  const [deletingSport, setDeletingSport] = useState(null);
  const [toggling, setToggling] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Svaka izmjena završava ponovnim dohvatom eventa: brojači i redoslijed dolaze sa servera.
  const act = async (fn, message) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      if (message) toast(message);
    } catch (err) {
      setError(err);
    } finally {
      await reload();
      setBusy(false);
    }
  };

  const saved = async (close, message) => {
    close(null);
    await reload();
    toast(message);
  };

  return (
    <div className="space-y-6">
      {readOnly ? (
        <Notice tone="slate">Dane i sportove uređuje administrator organizacije. Ovdje vidite raspored i popunjenost.</Notice>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Redoslijed dana i sportova ovdje je redoslijed na javnoj stranici.</p>
          <Button variant="primary" icon={CalendarPlus} onClick={() => setDayDialog({})}>
            Dodaj dan
          </Button>
        </div>
      )}

      <ErrorBox error={error} />

      {days.length === 0 ? (
        <EmptyState
          icon={CalendarPlus}
          title="Event još nema dana"
          action={
            readOnly ? null : (
              <Button variant="primary" icon={CalendarPlus} onClick={() => setDayDialog({})}>
                Dodaj dan
              </Button>
            )
          }
        >
          {readOnly ? 'Administrator još nije dodao dane i sportove.' : 'Dodajte dan (npr. «Dan 1»), a zatim u njega sportove s ograničenjima.'}
        </EmptyState>
      ) : null}

      {days.map((day, dayIndex) => {
        const sports = day.sports || [];
        return (
          <Card key={day.id} className="overflow-hidden">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-slate-200 px-4 py-3 sm:px-5">
              <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold text-slate-900">
                  <span className="break-words">{day.naziv}</span>
                  {day.theme && Object.keys(day.theme).length > 0 ? (
                    <Badge tone="indigo">
                      <Palette className="size-3" aria-hidden="true" />
                      Vlastite boje
                    </Badge>
                  ) : null}
                </h2>
                <p className="text-sm text-slate-500">{day.datum ? formatDay(day.datum) : 'Datum nije zadan'}</p>
              </div>
              {readOnly ? null : (
                <div className="-ml-2 flex items-center sm:ml-0">
                  <IconButton icon={ArrowUp} label={`Pomakni «${day.naziv}» gore`} disabled={busy || dayIndex === 0} onClick={() => act(() => api.orderDays(event.id, moved(days, dayIndex, -1)))} />
                  <IconButton icon={ArrowDown} label={`Pomakni «${day.naziv}» dolje`} disabled={busy || dayIndex === days.length - 1} onClick={() => act(() => api.orderDays(event.id, moved(days, dayIndex, 1)))} />
                  <IconButton icon={Pencil} label={`Uredi dan «${day.naziv}»`} onClick={() => setDayDialog({ day })} />
                  <IconButton icon={Trash2} tone="danger" label={`Obriši dan «${day.naziv}»`} onClick={() => setDeletingDay(day)} />
                  <Button size="sm" icon={Plus} className="ml-2" onClick={() => setSportDialog({ day })}>
                    Dodaj sport
                  </Button>
                </div>
              )}
            </div>

            {sports.length === 0 ? (
              <p className="px-5 py-6 text-center text-sm text-slate-500">{readOnly ? 'Ovaj dan još nema sportova.' : 'Ovaj dan još nema sportova. Dodajte prvi gumbom «Dodaj sport».'}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {sports.map((sport, index) => (
                  <SportRow
                    key={sport.id}
                    sport={sport}
                    index={index}
                    count={sports.length}
                    readOnly={readOnly}
                    mine={mySports.has(sport.id)}
                    busy={busy}
                    onMove={(delta) => act(() => api.orderSports(day.id, moved(sports, index, delta)))}
                    onEdit={() => setSportDialog({ day, sport })}
                    onDelete={() => setDeletingSport(sport)}
                    onToggle={() => {
                      if (sport.aktivan === false) act(() => api.updateSport(sport.id, { aktivan: true }), `Sport «${sport.naziv}» je aktiviran.`);
                      else setToggling(sport);
                    }}
                  />
                ))}
              </ul>
            )}
          </Card>
        );
      })}

      <DayDialog open={Boolean(dayDialog)} day={dayDialog?.day} eventId={event.id} onClose={() => setDayDialog(null)} onSaved={(msg) => saved(setDayDialog, msg)} />
      <SportDialog
        open={Boolean(sportDialog)}
        sport={sportDialog?.sport}
        day={sportDialog?.day}
        waitlistEnabled={Boolean(event.features?.waitlist)}
        onClose={() => setSportDialog(null)}
        onSaved={(msg) => saved(setSportDialog, msg)}
      />

      <ConfirmDialog
        open={Boolean(deletingDay)}
        onClose={() => setDeletingDay(null)}
        title="Obrisati dan?"
        confirmLabel="Obriši dan"
        onConfirm={async () => {
          const name = deletingDay.naziv;
          try {
            await api.deleteDay(deletingDay.id);
          } finally {
            await reload();
          }
          setDeletingDay(null);
          toast(`Dan «${name}» je obrisan.`);
        }}
      >
        <p>
          Trajno se briše dan <strong className="font-semibold text-slate-900">«{deletingDay?.naziv}»</strong>.
        </p>
        {deletingDay?.sports?.length > 0 ? (
          <Notice tone="amber">
            Dan ima {deletingDay.sports.length} {deletingDay.sports.length === 1 ? 'sport' : 'sportova'}. Dan sa sportovima ne može se obrisati: prvo obrišite ili
            deaktivirajte njegove sportove.
          </Notice>
        ) : null}
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(toggling)}
        onClose={() => setToggling(null)}
        title="Deaktivirati sport?"
        confirmLabel="Deaktiviraj"
        onConfirm={async () => {
          const name = toggling.naziv;
          try {
            await api.updateSport(toggling.id, { aktivan: false });
          } finally {
            await reload();
          }
          setToggling(null);
          toast(`Sport «${name}» je deaktiviran.`);
        }}
      >
        <p>
          Sport <strong className="font-semibold text-slate-900">«{toggling?.naziv}»</strong> nestaje s javne stranice i više ne prima prijave. Postojeće prijave
          ostaju sačuvane, a sport možete ponovno aktivirati.
        </p>
      </ConfirmDialog>

      <DeleteSportDialog
        sport={deletingSport}
        onClose={() => setDeletingSport(null)}
        onDone={async (message) => {
          await reload();
          toast(message);
        }}
      />
    </div>
  );
}
