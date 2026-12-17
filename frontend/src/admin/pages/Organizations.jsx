import { useEffect, useState } from 'react';
import { Building2, Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useSession, useSubmit, useToast } from '../context';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorBox, FormDialog, IconButton, Loading, Notice, PageHeader, TextField } from '../ui';
import { publicUrl, slugify, useLoad } from '../util';

// Ove adrese koristi aplikacija (/admin, /login, /api), pa ne mogu biti javni link organizacije.
const RESERVED_SLUGS = ['admin', 'login', 'api'];

function OrgDialog({ open, org, onClose, onSaved }) {
  const [naziv, setNaziv] = useState('');
  const [slug, setSlug] = useState('');
  const [touched, setTouched] = useState(false);
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setNaziv(org?.naziv || '');
      setSlug(org?.slug || '');
      setTouched(Boolean(org));
      setLocal({});
      reset();
    }
  }, [open, org, reset]);

  const onSubmit = async () => {
    const errs = {};
    if (!naziv.trim()) errs.naziv = 'Upišite naziv organizacije.';
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug.trim())) errs.slug = 'Dopuštena su mala slova, brojke i crtice (npr. szfoi).';
    else if (RESERVED_SLUGS.includes(slug.trim())) errs.slug = `Oznaka «${slug.trim()}» je rezervirana za samu aplikaciju. Odaberite drugu.`;
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const body = { naziv: naziv.trim(), slug: slug.trim() };
    const saved = await submit(() => (org ? api.updateOrganization(org.id, body) : api.createOrganization(body)));
    if (saved) onSaved(saved, org ? 'Organizacija je spremljena.' : `Organizacija «${body.naziv}» je stvorena.`);
  };

  // Zauzet slug stiže kao 409 conflict: pokaži ga uz polje.
  const slugError = local.slug || fields.slug || (error?.code === 'conflict' ? error.message : undefined);
  const slugChanged = org && slug.trim() !== org.slug;

  return (
    <FormDialog open={open} onClose={onClose} title={org ? `Uredi organizaciju «${org.naziv}»` : 'Nova organizacija'} onSubmit={onSubmit} busy={busy} error={error?.code === 'conflict' ? null : error}>
      <TextField
        label="Naziv"
        value={naziv}
        onChange={(e) => {
          setNaziv(e.target.value);
          if (!touched) setSlug(slugify(e.target.value));
        }}
        error={local.naziv || fields.naziv}
        placeholder="npr. Studentski zbor FOI"
      />
      <TextField
        label="Oznaka u linku (slug)"
        value={slug}
        onChange={(e) => {
          setTouched(true);
          setSlug(e.target.value.toLowerCase());
        }}
        error={slugError}
        hint={`Javni link: ${publicUrl(slug.trim() || '…')}`}
        autoCapitalize="none"
        spellCheck={false}
      />
      {slugChanged ? (
        <Notice tone="amber">
          Promjena oznake mijenja javni link. Stari link <strong>/{org.slug}</strong> prestaje raditi, uključujući već podijeljene linkove i QR kodove.
        </Notice>
      ) : null}
    </FormDialog>
  );
}

export function OrganizationsPage() {
  const { org: current, setOrgId, reloadOrgs } = useSession();
  const toast = useToast();
  const { data, error, loading, reload } = useLoad((signal) => api.listOrganizations(signal), []);
  const [dialog, setDialog] = useState(null); // { org? }
  const [deleting, setDeleting] = useState(null);
  const items = data?.items || [];

  // Lista i birač organizacije u izborniku osvježavaju se zajedno.
  const refresh = () => Promise.all([reload(), reloadOrgs()]);

  return (
    <>
      <PageHeader
        title="Organizacije"
        description="Svaka organizacija ima svoje evente, korisnike i javni link."
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setDialog({})}>
            Nova organizacija
          </Button>
        }
      />
      <ErrorBox error={error} onRetry={reload} className="mb-4" />
      {loading && !data ? (
        <Loading />
      ) : data && items.length === 0 ? (
        <EmptyState
          icon={Building2}
          title="Još nema organizacija"
          action={
            <Button variant="primary" icon={Plus} onClick={() => setDialog({})}>
              Nova organizacija
            </Button>
          }
        >
          Stvorite prvu organizaciju, a zatim u njoj evente i korisnike.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((o) => {
            const isCurrent = current?.id === o.id;
            return (
              <li key={o.id}>
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-slate-900">
                      <span className="break-words">{o.naziv}</span>
                      {isCurrent ? <Badge tone="indigo">Trenutno radite ovdje</Badge> : null}
                    </p>
                    <p className="break-all font-mono text-sm text-slate-500">{publicUrl(o.slug)}</p>
                  </div>
                  <div className="flex items-center gap-1">
                    {isCurrent ? null : (
                      <Button
                        size="sm"
                        icon={Check}
                        onClick={() => {
                          setOrgId(o.id);
                          toast(`Sada radite u organizaciji «${o.naziv}».`);
                        }}
                      >
                        Radi ovdje
                      </Button>
                    )}
                    <IconButton icon={Pencil} label={`Uredi organizaciju ${o.naziv}`} onClick={() => setDialog({ org: o })} />
                    <IconButton icon={Trash2} tone="danger" label={`Obriši organizaciju ${o.naziv}`} onClick={() => setDeleting(o)} />
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <OrgDialog
        open={Boolean(dialog)}
        org={dialog?.org}
        onClose={() => setDialog(null)}
        onSaved={async (saved, message) => {
          const created = !dialog?.org;
          setDialog(null);
          await refresh();
          if (created && !current && saved?.id) setOrgId(saved.id);
          toast(message);
        }}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Obrisati organizaciju?"
        confirmLabel="Obriši organizaciju"
        onConfirm={async () => {
          const name = deleting.naziv;
          try {
            await api.deleteOrganization(deleting.id);
          } finally {
            await refresh();
          }
          setDeleting(null);
          toast(`Organizacija «${name}» je obrisana.`);
        }}
      >
        <p>
          Trajno se briše organizacija <strong className="font-semibold text-slate-900">«{deleting?.naziv}»</strong> i njezin javni link{' '}
          <strong>/{deleting?.slug}</strong>. Radnja se ne može poništiti.
        </p>
        <p className="text-slate-500">Organizacija koja ima evente ili korisnike ne može se obrisati: prvo njih obrišite.</p>
      </ConfirmDialog>
    </>
  );
}

/** Orgadmin: smije promijeniti samo naziv svoje organizacije. */
export function OwnOrganizationPage() {
  const { user, refreshUser } = useSession();
  const toast = useToast();
  const orgId = user.organization?.id;
  const { data: org, error, loading, reload } = useLoad((signal) => api.getOrganization(orgId, signal), [orgId]);
  const [naziv, setNaziv] = useState('');
  const [local, setLocal] = useState(null);
  const { busy, error: saveError, fields, submit } = useSubmit();

  useEffect(() => {
    if (org) setNaziv(org.naziv || '');
  }, [org]);

  const onSubmit = async (e) => {
    e.preventDefault();
    if (!naziv.trim()) {
      setLocal('Upišite naziv organizacije.');
      return;
    }
    setLocal(null);
    const ok = await submit(() => api.updateOrganization(orgId, { naziv: naziv.trim() }));
    if (ok) {
      await Promise.all([reload(), refreshUser().catch(() => {})]);
      toast('Naziv organizacije je spremljen.');
    }
  };

  return (
    <>
      <PageHeader title="Organizacija" />
      <ErrorBox error={error} onRetry={reload} className="mb-4" />
      {loading && !org ? (
        <Loading />
      ) : org ? (
        <Card className="max-w-lg p-5">
          <form onSubmit={onSubmit} noValidate className="space-y-4">
            <ErrorBox error={saveError} />
            <TextField label="Naziv" value={naziv} onChange={(e) => setNaziv(e.target.value)} error={local || fields.naziv} />
            <div>
              <p className="mb-1 text-sm font-medium text-slate-700">Javni link</p>
              <p className="break-all rounded-lg bg-slate-100 px-3 py-2 font-mono text-sm text-slate-800">{publicUrl(org.slug)}</p>
              <p className="mt-1 text-sm text-slate-500">Oznaku u linku može promijeniti samo superadmin, jer promjena gasi stari link.</p>
            </div>
            <Button type="submit" variant="primary" busy={busy} disabled={naziv.trim() === (org.naziv || '')}>
              Spremi naziv
            </Button>
          </form>
        </Card>
      ) : null}
    </>
  );
}
