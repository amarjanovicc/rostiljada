import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, Check, Copy, FileEdit, Play, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useEvent, useSubmit, useToast } from '../context';
import { Badge, Button, Card, Checkbox, ErrorBox, TextField } from '../ui';
import { EVENT_STATUS, isoToLocalInput, localInputToIso, publicUrl } from '../util';
import { DeleteEventDialog, DuplicateDialog, StatusDialog } from './EventActions';

const fromEvent = (event) => ({
  naziv: event.naziv || '',
  slug: event.slug || '',
  opensAt: isoToLocalInput(event.opensAt),
  closesAt: isoToLocalInput(event.closesAt),
  waitlist: Boolean(event.features?.waitlist),
  checkIn: Boolean(event.features?.checkIn),
  email: Boolean(event.features?.email),
});

const STATUS_HELP = {
  draft: 'Skica nije javno vidljiva. Aktivirajte event kad su dani, sportovi i izgled spremni.',
  active: 'Event je na javnom linku. Prijave se primaju između vremena otvaranja i zatvaranja.',
  archived: 'Event je arhiviran: nije na javnom linku, a prijave su sačuvane samo za pregled.',
};

export default function EventBasics() {
  const { event, reload } = useEvent();
  const toast = useToast();
  const navigate = useNavigate();
  const [form, setForm] = useState(() => fromEvent(event));
  const [local, setLocal] = useState({});
  const [copied, setCopied] = useState(false);
  const [statusTarget, setStatusTarget] = useState(null);
  const [duplicating, setDuplicating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { busy, error, fields, submit } = useSubmit();

  // Nakon spremanja ili promjene statusa forma prati stanje sa servera.
  useEffect(() => {
    setForm(fromEvent(event));
  }, [event]);

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const dirty = JSON.stringify(form) !== JSON.stringify(fromEvent(event));
  const link = publicUrl(event.organization?.slug);
  const status = EVENT_STATUS[event.status] || EVENT_STATUS.draft;

  const onSubmit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!form.naziv.trim()) errs.naziv = 'Upišite naziv.';
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(form.slug.trim())) errs.slug = 'Dopuštena su mala slova, brojke i crtice.';
    if (form.opensAt && form.closesAt && new Date(form.closesAt) <= new Date(form.opensAt)) errs.closesAt = 'Zatvaranje mora biti nakon otvaranja.';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const ok = await submit(() =>
      api.updateEvent(event.id, {
        naziv: form.naziv.trim(),
        slug: form.slug.trim(),
        opensAt: localInputToIso(form.opensAt),
        closesAt: localInputToIso(form.closesAt),
        features: { waitlist: form.waitlist, checkIn: form.checkIn, email: form.email },
      })
    );
    if (ok) {
      await reload();
      toast('Promjene su spremljene.');
    }
  };

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast('Kopiranje nije uspjelo. Označite link i kopirajte ga ručno.', 'error');
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <form onSubmit={onSubmit} noValidate className="space-y-6 lg:col-span-2">
        <Card className="space-y-4 p-5">
          <h2 className="text-base font-semibold text-slate-900">Osnovni podaci</h2>
          <ErrorBox error={error} />
          <TextField label="Naziv" value={form.naziv} onChange={set('naziv')} error={local.naziv || fields.naziv} />
          <TextField
            label="Oznaka (slug)"
            value={form.slug}
            onChange={(e) => setForm((f) => ({ ...f, slug: e.target.value.toLowerCase() }))}
            error={local.slug || fields.slug}
            hint="Mala slova, brojke i crtice. Jedinstvena unutar organizacije."
            autoCapitalize="none"
            spellCheck={false}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Prijave se otvaraju"
              type="datetime-local"
              value={form.opensAt}
              onChange={set('opensAt')}
              error={local.opensAt || fields.opensAt}
              hint="Prazno: otvoreno čim je event aktivan."
            />
            <TextField
              label="Prijave se zatvaraju"
              type="datetime-local"
              value={form.closesAt}
              onChange={set('closesAt')}
              error={local.closesAt || fields.closesAt}
              hint="Prazno: bez roka."
            />
          </div>
          <p className="text-sm text-slate-500">Vremena su u vašoj vremenskoj zoni ({Intl.DateTimeFormat().resolvedOptions().timeZone}).</p>
        </Card>

        <Card className="space-y-4 p-5">
          <h2 className="text-base font-semibold text-slate-900">Funkcije</h2>
          <Checkbox
            label="Lista čekanja"
            hint="Kad se sport popuni, novi timovi idu na listu čekanja i automatski dobivaju mjesto kad netko odustane. Isključeno: popunjen sport odbija prijave."
            checked={form.waitlist}
            onChange={set('waitlist')}
          />
          <Checkbox
            label="Check-in (označavanje dolaska)"
            hint="Timovi dobivaju QR kod, a voditelji na terenu skeniranjem označavaju tko je stigao."
            checked={form.checkIn}
            onChange={set('checkIn')}
          />
          <Checkbox
            label="Potvrda emailom"
            hint="Email postaje obavezno polje prijave. Tim dobiva potvrdu s linkom za odustajanje; poruke se šalju s kratkom odgodom."
            checked={form.email}
            onChange={set('email')}
          />
          {fields.features ? <ErrorBox error={fields.features} /> : null}
        </Card>

        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
            Spremi promjene
          </Button>
          {dirty ? (
            <>
              <Button onClick={() => setForm(fromEvent(event))} disabled={busy}>
                Odbaci
              </Button>
              <span className="text-sm text-amber-700">Imate nespremljene promjene.</span>
            </>
          ) : (
            <span className="text-sm text-slate-500">Sve je spremljeno.</span>
          )}
        </div>
      </form>

      <div className="space-y-6">
        <Card className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-slate-900">Status</h2>
            <Badge tone={status.tone}>{status.label}</Badge>
          </div>
          <p className="text-sm text-slate-600">{STATUS_HELP[event.status]}</p>
          <div className="flex flex-wrap gap-2">
            {event.status !== 'active' ? (
              <Button size="sm" variant="primary" icon={Play} onClick={() => setStatusTarget('active')}>
                Aktiviraj
              </Button>
            ) : null}
            {event.status === 'active' ? (
              <Button size="sm" icon={FileEdit} onClick={() => setStatusTarget('draft')}>
                Vrati u skicu
              </Button>
            ) : null}
            {event.status !== 'archived' ? (
              <Button size="sm" icon={Archive} onClick={() => setStatusTarget('archived')}>
                Arhiviraj
              </Button>
            ) : null}
          </div>
        </Card>

        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold text-slate-900">Javni link</h2>
          <p className="break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm text-slate-800">{link}</p>
          <p className="text-sm text-slate-600">
            Link pripada organizaciji i uvijek prikazuje njezin aktivni event.
            {event.status !== 'active' ? ' Ovaj event trenutno nije aktivan, pa se na linku ne vidi.' : ''}
          </p>
          <Button size="sm" icon={copied ? Check : Copy} onClick={copyLink}>
            {copied ? 'Kopirano' : 'Kopiraj link'}
          </Button>
        </Card>

        <Card className="space-y-3 p-5">
          <h2 className="text-base font-semibold text-slate-900">Ostalo</h2>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" icon={Copy} onClick={() => setDuplicating(true)}>
              Dupliciraj za novo izdanje
            </Button>
            {event.status === 'draft' ? (
              <Button size="sm" variant="dangerGhost" icon={Trash2} onClick={() => setDeleting(true)}>
                Obriši event
              </Button>
            ) : null}
          </div>
          {event.status !== 'draft' ? <p className="text-sm text-slate-500">Brisati se može samo skica bez prijava. Ovaj event možete arhivirati.</p> : null}
        </Card>
      </div>

      <StatusDialog event={statusTarget ? event : null} target={statusTarget} onClose={() => setStatusTarget(null)} onDone={reload} />
      <DuplicateDialog
        event={duplicating ? event : null}
        onClose={() => setDuplicating(false)}
        onCreated={(created) => {
          setDuplicating(false);
          navigate(`/admin/eventi/${created.id}/osnovno`);
        }}
      />
      <DeleteEventDialog event={deleting ? event : null} onClose={() => setDeleting(false)} onDeleted={() => navigate('/admin/eventi', { replace: true })} />
    </div>
  );
}
