import { useEffect, useState } from 'react';
import { api } from '../api';
import { useSubmit, useToast } from '../context';
import { Button, ConfirmDialog, Dialog, ErrorBox, FormDialog, Notice, TextField } from '../ui';
import { localInputToIso, refId, slugify } from '../util';

const STATUS_COPY = {
  active: {
    title: 'Aktivirati event?',
    confirm: 'Aktiviraj',
    body: 'Event postaje vidljiv na javnom linku organizacije. Prijave se primaju u zadanom vremenu otvaranja i zatvaranja.',
    done: 'Event je aktiviran.',
  },
  archived: {
    title: 'Arhivirati event?',
    confirm: 'Arhiviraj',
    body: 'Event nestaje s javnog linka i prijave se više ne primaju. Postojeće prijave ostaju sačuvane i vidljive u administraciji.',
    done: 'Event je arhiviran.',
  },
  draft: {
    title: 'Vratiti event u skicu?',
    confirm: 'Vrati u skicu',
    body: 'Event nestaje s javnog linka i prijave se ne primaju dok ga ponovno ne aktivirate. Postojeće prijave ostaju sačuvane.',
    done: 'Event je vraćen u skicu.',
  },
};

/**
 * Promjena statusa eventa. Aktivacija može završiti s 409 (organizacija već ima aktivan event):
 * tada se objašnjava zašto i nudi arhiviranje postojećeg pa aktivacija ovog.
 */
export function StatusDialog({ event, target, onClose, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [conflict, setConflict] = useState(null); // { other } kad je poznat aktivni event
  const open = Boolean(event && target);

  useEffect(() => {
    if (open) {
      setError(null);
      setConflict(null);
    }
  }, [open, event?.id, target]);

  if (!open) return null;
  const copy = STATUS_COPY[target];

  const run = async (archiveFirst) => {
    setBusy(true);
    setError(null);
    try {
      if (archiveFirst) await api.setEventStatus(archiveFirst.id, 'archived');
      await api.setEventStatus(event.id, target);
      toast(archiveFirst ? `«${archiveFirst.naziv}» je arhiviran, «${event.naziv}» je aktiviran.` : copy.done);
      await onDone();
      onClose();
    } catch (err) {
      setError(err);
      if (target === 'active' && err.code === 'conflict') {
        let other = null;
        try {
          const res = await api.listEvents({ organizationId: refId(event.organization), status: 'active' });
          other = res.items.find((e) => e.id !== event.id && e.status === 'active') || null;
        } catch {
          /* poruka servera je dovoljna */
        }
        setConflict({ other });
      }
      // Djelomično izvršeno (npr. arhiviranje prošlo, aktivacija nije): osvježi prikaz.
      await onDone();
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={copy.title}
      size="sm"
      busy={busy}
      footer={
        <>
          <Button onClick={onClose} disabled={busy} data-autofocus>
            Odustani
          </Button>
          {conflict?.other ? (
            <Button variant="primary" busy={busy} onClick={() => run(conflict.other)}>
              Arhiviraj postojeći i aktiviraj
            </Button>
          ) : conflict ? null : (
            <Button variant={target === 'active' ? 'primary' : 'danger'} busy={busy} onClick={() => run(null)}>
              {copy.confirm}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-sm text-slate-700">
        <p>
          <strong className="font-semibold text-slate-900">{event.naziv}</strong>
        </p>
        <p>{copy.body}</p>
        <ErrorBox error={error} />
        {conflict ? (
          <Notice tone="amber">
            Organizacija može imati samo jedan aktivan event.{' '}
            {conflict.other ? (
              <>
                Trenutno je aktivan <strong>«{conflict.other.naziv}»</strong>. Da biste aktivirali ovaj, postojeći se prvo mora arhivirati: time
                nestaje s javnog linka, a njegove prijave ostaju sačuvane.
              </>
            ) : (
              <>Prvo arhivirajte trenutno aktivan event, pa pokušajte ponovno.</>
            )}
          </Notice>
        ) : null}
      </div>
    </Dialog>
  );
}

function useSlugFromName(open, initialName = '', initialSlug = '') {
  const [naziv, setNaziv] = useState(initialName);
  const [slug, setSlug] = useState(initialSlug);
  const [touched, setTouched] = useState(false);
  useEffect(() => {
    if (open) {
      setNaziv(initialName);
      setSlug(initialSlug);
      setTouched(false);
    }
  }, [open, initialName, initialSlug]);
  return {
    naziv,
    slug,
    onNaziv: (value) => {
      setNaziv(value);
      if (!touched) setSlug(slugify(value));
    },
    onSlug: (value) => {
      setTouched(true);
      setSlug(value.toLowerCase());
    },
  };
}

const SLUG_HINT = 'Kratka oznaka: mala slova, brojke i crtice. Mora biti jedinstvena unutar organizacije.';

function validateNameSlug(naziv, slug) {
  const errs = {};
  if (!naziv.trim()) errs.naziv = 'Upišite naziv.';
  if (!slug.trim()) errs.slug = 'Upišite oznaku.';
  else if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug.trim())) errs.slug = 'Dopuštena su mala slova, brojke i crtice (npr. rostiljada-2026).';
  return errs;
}

export function CreateEventDialog({ open, org, isSuper, onClose, onCreated }) {
  const f = useSlugFromName(open);
  const [opensAt, setOpensAt] = useState('');
  const [closesAt, setClosesAt] = useState('');
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setOpensAt('');
      setClosesAt('');
      setLocal({});
      reset();
    }
  }, [open, reset]);

  const onSubmit = async () => {
    const errs = validateNameSlug(f.naziv, f.slug);
    if (opensAt && closesAt && new Date(closesAt) <= new Date(opensAt)) errs.closesAt = 'Zatvaranje mora biti nakon otvaranja.';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const body = { naziv: f.naziv.trim(), slug: f.slug.trim(), opensAt: localInputToIso(opensAt), closesAt: localInputToIso(closesAt) };
    if (isSuper) body.organizationId = org.id;
    const created = await submit(() => api.createEvent(body));
    if (created) onCreated(created);
  };

  return (
    <FormDialog open={open} onClose={onClose} title="Novi event" onSubmit={onSubmit} submitLabel="Stvori event" busy={busy} error={error}>
      {isSuper && org ? (
        <Notice tone="slate">
          Event se stvara u organizaciji <strong>{org.naziv}</strong>.
        </Notice>
      ) : null}
      <TextField label="Naziv" value={f.naziv} onChange={(e) => f.onNaziv(e.target.value)} error={local.naziv || fields.naziv} placeholder="npr. Studentska Roštiljada 2027" />
      <TextField label="Oznaka (slug)" value={f.slug} onChange={(e) => f.onSlug(e.target.value)} error={local.slug || fields.slug} hint={SLUG_HINT} autoCapitalize="none" spellCheck={false} />
      <div className="grid gap-4 sm:grid-cols-2">
        <TextField label="Prijave se otvaraju" type="datetime-local" value={opensAt} onChange={(e) => setOpensAt(e.target.value)} error={local.opensAt || fields.opensAt} />
        <TextField label="Prijave se zatvaraju" type="datetime-local" value={closesAt} onChange={(e) => setClosesAt(e.target.value)} error={local.closesAt || fields.closesAt} />
      </div>
      <p className="text-sm text-slate-500">Novi event je skica: javno je vidljiv tek kad ga aktivirate. Vremena možete postaviti i kasnije.</p>
    </FormDialog>
  );
}

function nextEditionName(name) {
  const bumped = String(name || '').replace(/(19|20)\d{2}(?!.*(19|20)\d{2})/, (y) => String(Number(y) + 1));
  return bumped === name ? `${name} (kopija)` : bumped;
}

export function DuplicateDialog({ event, onClose, onCreated }) {
  const open = Boolean(event);
  const initialName = event ? nextEditionName(event.naziv) : '';
  const f = useSlugFromName(open, initialName, slugify(initialName));
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setLocal({});
      reset();
    }
  }, [open, reset]);

  if (!open) return null;

  const onSubmit = async () => {
    const errs = validateNameSlug(f.naziv, f.slug);
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const created = await submit(() => api.duplicateEvent(event.id, { naziv: f.naziv.trim(), slug: f.slug.trim() }));
    if (created) onCreated(created);
  };

  return (
    <FormDialog open onClose={onClose} title="Dupliciraj event" onSubmit={onSubmit} submitLabel="Dupliciraj" busy={busy} error={error}>
      <p className="text-sm text-slate-600">
        Kopiraju se postavke, izgled, dani i sportovi eventa <strong className="text-slate-900">«{event.naziv}»</strong>. Prijave se ne kopiraju, a
        kopija nastaje kao skica. Vremena otvaranja i datume dana provjerite nakon kopiranja.
      </p>
      <TextField label="Naziv novog eventa" value={f.naziv} onChange={(e) => f.onNaziv(e.target.value)} error={local.naziv || fields.naziv} />
      <TextField label="Oznaka (slug)" value={f.slug} onChange={(e) => f.onSlug(e.target.value)} error={local.slug || fields.slug} hint={SLUG_HINT} autoCapitalize="none" spellCheck={false} />
    </FormDialog>
  );
}

export function DeleteEventDialog({ event, onClose, onDeleted }) {
  const toast = useToast();
  if (!event) return null;
  return (
    <ConfirmDialog
      open
      onClose={onClose}
      title="Obrisati event?"
      confirmLabel="Obriši event"
      onConfirm={async () => {
        await api.deleteEvent(event.id);
        toast(`Event «${event.naziv}» je obrisan.`);
        await onDeleted();
        onClose();
      }}
    >
      <p>
        Trajno se briše event <strong className="font-semibold text-slate-900">«{event.naziv}»</strong> sa svim danima i sportovima. Radnja se ne
        može poništiti.
      </p>
      <p className="text-slate-500">Obrisati se može samo skica bez prijava. Event koji ima prijave umjesto toga arhivirajte.</p>
    </ConfirmDialog>
  );
}
