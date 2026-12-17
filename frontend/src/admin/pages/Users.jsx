import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { KeyRound, Pencil, Plus, Trash2, UserCheck, UserX, Users as UsersIcon } from 'lucide-react';
import { api } from '../api';
import { useSession, useSubmit, useToast } from '../context';
import { Badge, Button, Card, Checkbox, ConfirmDialog, EmptyState, ErrorBox, FormDialog, IconButton, Loading, Notice, PageHeader, PasswordField, SelectField, Spinner, TextField } from '../ui';
import { EVENT_STATUS, ROLE_LABEL, useLoad } from '../util';

const ROLE_HELP = {
  superadmin: 'Sve u svim organizacijama, uključujući upravljanje organizacijama.',
  orgadmin: 'Sve unutar organizacije: eventi, sportovi, izgled, korisnici i prijave.',
  voditelj: 'Vidi i uređuje prijave te označava dolazak samo za dodijeljene sportove.',
};

/** Sportovi organizacije (iz evenata koji nisu arhivirani), grupirani po eventu i danu. */
function useOrgSports(orgId, enabled) {
  return useLoad(
    async (signal) => {
      if (!enabled || !orgId) return null;
      const list = await api.listEvents({ organizationId: orgId }, signal);
      const open = list.items.filter((e) => e.status !== 'archived');
      const details = await Promise.all(open.map((e) => api.getEvent(e.id, signal)));
      return details;
    },
    [orgId, enabled]
  );
}

function SportPicker({ orgId, value, onChange, error }) {
  const { data: events, error: loadError, loading, reload } = useOrgSports(orgId, Boolean(orgId));
  const selected = new Set(value);
  const known = new Set();
  (events || []).forEach((e) => (e.days || []).forEach((d) => (d.sports || []).forEach((s) => known.add(s.id))));
  const hidden = value.filter((id) => !known.has(id)).length;

  const toggle = (id) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange([...next]);
  };

  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium text-slate-700">Dodijeljeni sportovi</legend>
      <p className="mb-2 text-sm text-slate-500">Voditelj vidi prijave samo za označene sportove.</p>
      {!orgId ? (
        <Notice tone="slate">Prvo odaberite organizaciju.</Notice>
      ) : loading && !events ? (
        <p className="flex items-center gap-2 text-sm text-slate-500">
          <Spinner className="size-4" /> Učitavanje sportova…
        </p>
      ) : loadError ? (
        <ErrorBox error={loadError} onRetry={reload} />
      ) : known.size === 0 ? (
        <Notice tone="slate">Organizacija još nema sportova u aktivnim eventima i skicama. Sportove možete dodijeliti kasnije.</Notice>
      ) : (
        <div className="max-h-64 space-y-4 overflow-y-auto rounded-lg border border-slate-200 p-3">
          {events.map((e) =>
            (e.days || []).some((d) => (d.sports || []).length > 0) ? (
              <div key={e.id}>
                <p className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold text-slate-900">
                  {e.naziv}
                  <Badge tone={EVENT_STATUS[e.status]?.tone}>{EVENT_STATUS[e.status]?.label}</Badge>
                </p>
                {(e.days || []).map((d) =>
                  (d.sports || []).length > 0 ? (
                    <div key={d.id} className="mb-2 pl-1">
                      <p className="mb-1 text-xs font-medium uppercase tracking-wide text-slate-500">{d.naziv}</p>
                      <div className="space-y-2">
                        {d.sports.map((s) => (
                          <Checkbox key={s.id} label={s.aktivan === false ? `${s.naziv} (neaktivan)` : s.naziv} checked={selected.has(s.id)} onChange={() => toggle(s.id)} />
                        ))}
                      </div>
                    </div>
                  ) : null
                )}
              </div>
            ) : null
          )}
        </div>
      )}
      {hidden > 0 ? <p className="mt-2 text-sm text-slate-500">Još {hidden} dodijeljenih sportova pripada arhiviranim eventima i ostaje dodijeljeno.</p> : null}
      {error ? (
        <p role="alert" className="mt-2 text-sm text-red-700">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

function RoleSelect({ roles, value, onChange, error }) {
  return (
    <SelectField label="Uloga" value={value} onChange={(e) => onChange(e.target.value)} error={error} hint={ROLE_HELP[value]}>
      {roles.map((r) => (
        <option key={r} value={r}>
          {ROLE_LABEL[r]}
        </option>
      ))}
    </SelectField>
  );
}

function CreateUserDialog({ open, roles, defaultOrgId, onClose, onSaved }) {
  const { isSuper, orgs } = useSession();
  const [form, setForm] = useState({ username: '', password: '', role: 'voditelj', organizationId: '', sports: [] });
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (open) {
      setForm({ username: '', password: '', role: 'voditelj', organizationId: defaultOrgId || '', sports: [] });
      setLocal({});
      reset();
    }
  }, [open, defaultOrgId, reset]);

  const needsOrg = form.role !== 'superadmin';

  const onSubmit = async () => {
    const errs = {};
    const username = form.username.trim().toLowerCase();
    if (!username) errs.username = 'Upišite korisničko ime.';
    else if (/\s/.test(username)) errs.username = 'Korisničko ime ne smije sadržavati razmake.';
    if (form.password.length < 8) errs.password = 'Lozinka mora imati najmanje 8 znakova.';
    if (isSuper && needsOrg && !form.organizationId) errs.organizationId = 'Odaberite organizaciju.';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const body = { username, password: form.password, role: form.role };
    if (isSuper && needsOrg) body.organizationId = form.organizationId;
    if (form.role === 'voditelj') body.sports = form.sports;
    const ok = await submit(() => api.createUser(body));
    if (ok) onSaved(`Korisnik «${username}» je stvoren.`);
  };

  // Zauzeto korisničko ime stiže kao 409 conflict: pokaži ga uz polje.
  const usernameError = local.username || fields.username || (error?.code === 'conflict' ? error.message : undefined);

  return (
    <FormDialog open={open} onClose={onClose} title="Novi korisnik" onSubmit={onSubmit} submitLabel="Stvori korisnika" busy={busy} error={error?.code === 'conflict' ? null : error}>
      <TextField label="Korisničko ime" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} error={usernameError} autoCapitalize="none" autoComplete="off" spellCheck={false} hint="Sprema se malim slovima." />
      <PasswordField
        label="Početna lozinka"
        value={form.password}
        onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
        error={local.password || fields.password}
        autoComplete="new-password"
        hint="Najmanje 8 znakova. Predajte je korisniku; može je sam promijeniti nakon prijave."
      />
      <RoleSelect roles={roles} value={form.role} onChange={(role) => setForm((f) => ({ ...f, role }))} error={fields.role} />
      {isSuper && needsOrg ? (
        <SelectField label="Organizacija" value={form.organizationId} onChange={(e) => setForm((f) => ({ ...f, organizationId: e.target.value, sports: [] }))} error={local.organizationId || fields.organizationId}>
          <option value="">Odaberite…</option>
          {orgs.map((o) => (
            <option key={o.id} value={o.id}>
              {o.naziv}
            </option>
          ))}
        </SelectField>
      ) : null}
      {form.role === 'voditelj' ? <SportPicker orgId={form.organizationId} value={form.sports} onChange={(sports) => setForm((f) => ({ ...f, sports }))} error={fields.sports} /> : null}
    </FormDialog>
  );
}

function EditUserDialog({ target, roles, onClose, onSaved }) {
  const open = Boolean(target);
  const [role, setRole] = useState('voditelj');
  const [sports, setSports] = useState([]);
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (target) {
      setRole(target.role);
      setSports([...(target.sports || [])]);
      reset();
    }
  }, [target, reset]);

  if (!open) return null;
  const roleOptions = roles.includes(target.role) ? roles : [target.role, ...roles];
  // Superadmin nema organizaciju, pa se uloga ne može mijenjati u ili iz superadmina bez nje.
  const lockedRole = target.role === 'superadmin' || !target.organization;

  const onSubmit = async () => {
    const body = { sports: role === 'voditelj' ? sports : [] };
    if (!lockedRole && role !== target.role) body.role = role;
    const ok = await submit(() => api.updateUser(target.id, body));
    if (ok) onSaved(`Korisnik «${target.username}» je spremljen.`);
  };

  return (
    <FormDialog open onClose={onClose} title={`Uredi korisnika «${target.username}»`} onSubmit={onSubmit} busy={busy} error={error}>
      {lockedRole ? (
        <Notice tone="slate">Uloga superadmina ne mijenja se ovdje jer superadmin ne pripada nijednoj organizaciji.</Notice>
      ) : (
        <RoleSelect roles={roleOptions.filter((r) => r !== 'superadmin')} value={role} onChange={setRole} error={fields.role} />
      )}
      {role === 'voditelj' && target.organization ? <SportPicker orgId={target.organization.id} value={sports} onChange={setSports} error={fields.sports} /> : null}
    </FormDialog>
  );
}

function PasswordDialog({ target, onClose, onSaved }) {
  const open = Boolean(target);
  const [password, setPassword] = useState('');
  const [local, setLocal] = useState(null);
  const { busy, error, fields, submit, reset } = useSubmit();

  useEffect(() => {
    if (target) {
      setPassword('');
      setLocal(null);
      reset();
    }
  }, [target, reset]);

  if (!open) return null;

  const onSubmit = async () => {
    if (password.length < 8) {
      setLocal('Lozinka mora imati najmanje 8 znakova.');
      return;
    }
    setLocal(null);
    const ok = await submit(() => api.updateUser(target.id, { password }));
    if (ok) onSaved(`Lozinka korisnika «${target.username}» je promijenjena.`);
  };

  return (
    <FormDialog open onClose={onClose} title={`Nova lozinka za «${target.username}»`} onSubmit={onSubmit} submitLabel="Postavi lozinku" busy={busy} error={error} size="sm">
      <p className="text-sm text-slate-600">Stara lozinka odmah prestaje vrijediti. Novu predajte korisniku.</p>
      <PasswordField label="Nova lozinka" value={password} onChange={(e) => setPassword(e.target.value)} error={local || fields.password} autoComplete="new-password" hint="Najmanje 8 znakova." />
    </FormDialog>
  );
}

export default function UsersPage() {
  const { user: me, isSuper, org, orgs } = useSession();
  const toast = useToast();
  const [scope, setScope] = useState(null); // superadmin: id organizacije ili 'all'
  const effectiveScope = isSuper ? scope || org?.id || 'all' : null;
  const organizationId = isSuper && effectiveScope !== 'all' ? effectiveScope : undefined;
  const { data, error, loading, reload } = useLoad((signal) => api.listUsers({ organizationId }, signal), [organizationId]);

  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState(null);
  const [passwordFor, setPasswordFor] = useState(null);
  const [deactivating, setDeactivating] = useState(null);
  const [deleting, setDeleting] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [actionError, setActionError] = useState(null);

  const roles = isSuper ? ['voditelj', 'orgadmin', 'superadmin'] : ['voditelj', 'orgadmin'];
  const items = data?.items || [];

  const done = async (close, message) => {
    close(null);
    await reload();
    toast(message);
  };

  const activate = async (u) => {
    setBusyId(u.id);
    setActionError(null);
    try {
      await api.updateUser(u.id, { aktivan: true });
      toast(`Korisnik «${u.username}» je ponovno aktivan.`);
    } catch (err) {
      setActionError(err);
    } finally {
      await reload();
      setBusyId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Korisnici"
        description={isSuper ? 'Korisnici svih organizacija.' : `Korisnici organizacije ${org?.naziv || ''}.`}
        actions={
          <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
            Novi korisnik
          </Button>
        }
      />

      {isSuper ? (
        <div className="mb-4 max-w-xs">
          <SelectField label="Prikaži korisnike" value={effectiveScope} onChange={(e) => setScope(e.target.value)}>
            <option value="all">Sve organizacije i superadmini</option>
            {orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.naziv}
              </option>
            ))}
          </SelectField>
        </div>
      ) : null}

      <ErrorBox error={error} onRetry={reload} className="mb-4" />
      <ErrorBox error={actionError} className="mb-4" />

      {loading && !data ? (
        <Loading />
      ) : data && items.length === 0 ? (
        <EmptyState
          icon={UsersIcon}
          title="Nema korisnika"
          action={
            <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>
              Novi korisnik
            </Button>
          }
        >
          Dodajte administratore i voditelje sportova koji će upravljati prijavama.
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {items.map((u) => {
            const self = u.id === me.id;
            // Orgadmin ne smije dirati superadmina.
            const locked = !isSuper && u.role === 'superadmin';
            return (
              <li key={u.id}>
                <Card className={u.aktivan === false ? 'bg-slate-50 p-4' : 'p-4'}>
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
                      <p className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-slate-900 [overflow-wrap:anywhere]">{u.username}</span>
                        <Badge tone={u.role === 'voditelj' ? 'slate' : 'indigo'}>{ROLE_LABEL[u.role] || u.role}</Badge>
                        {u.aktivan === false ? <Badge tone="red">Deaktiviran</Badge> : null}
                        {self ? <Badge tone="green">To ste vi</Badge> : null}
                      </p>
                      <p className="mt-0.5 text-sm text-slate-500">
                        {u.organization ? u.organization.naziv : 'Bez organizacije'}
                        {u.role === 'voditelj' ? ` · ${(u.sports || []).length === 0 ? 'nema dodijeljenih sportova' : `dodijeljeno sportova: ${u.sports.length}`}` : ''}
                      </p>
                    </div>
                    {self ? (
                      <p className="max-w-xs text-sm text-slate-500">
                        Vlastitu ulogu i status ne možete mijenjati, niti obrisati svoj račun. Lozinku mijenjate u{' '}
                        <Link to="/admin/racun" className="rounded font-medium text-indigo-700 underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600">
                          Promjeni lozinke
                        </Link>
                        .
                      </p>
                    ) : locked ? (
                      <p className="text-sm text-slate-500">Superadmina može uređivati samo superadmin.</p>
                    ) : (
                      <div className="-ml-2 flex flex-wrap items-center gap-1 sm:ml-0">
                        <IconButton icon={Pencil} label={`Uredi ulogu i sportove korisnika ${u.username}`} onClick={() => setEditing(u)} />
                        <IconButton icon={KeyRound} label={`Postavi novu lozinku korisniku ${u.username}`} onClick={() => setPasswordFor(u)} />
                        {u.aktivan === false ? (
                          <Button size="sm" icon={UserCheck} busy={busyId === u.id} onClick={() => activate(u)} aria-label={`Aktiviraj korisnika ${u.username}`}>
                            Aktiviraj
                          </Button>
                        ) : (
                          <IconButton icon={UserX} label={`Deaktiviraj korisnika ${u.username}`} onClick={() => setDeactivating(u)} />
                        )}
                        <IconButton icon={Trash2} tone="danger" label={`Obriši korisnika ${u.username}`} onClick={() => setDeleting(u)} />
                      </div>
                    )}
                  </div>
                </Card>
              </li>
            );
          })}
        </ul>
      )}

      <CreateUserDialog open={creating} roles={roles} defaultOrgId={isSuper ? organizationId || org?.id || '' : me.organization?.id || ''} onClose={() => setCreating(false)} onSaved={(msg) => done(setCreating, msg)} />
      <EditUserDialog target={editing} roles={roles} onClose={() => setEditing(null)} onSaved={(msg) => done(setEditing, msg)} />
      <PasswordDialog target={passwordFor} onClose={() => setPasswordFor(null)} onSaved={(msg) => done(setPasswordFor, msg)} />

      <ConfirmDialog
        open={Boolean(deactivating)}
        onClose={() => setDeactivating(null)}
        title="Deaktivirati korisnika?"
        confirmLabel="Deaktiviraj"
        onConfirm={async () => {
          const name = deactivating.username;
          try {
            await api.updateUser(deactivating.id, { aktivan: false });
          } finally {
            await reload();
          }
          setDeactivating(null);
          toast(`Korisnik «${name}» je deaktiviran.`);
        }}
      >
        <p>
          Korisnik <strong className="font-semibold text-slate-900">«{deactivating?.username}»</strong> se više neće moći prijaviti, a ako je trenutno prijavljen, odmah gubi
          pristup. Račun ostaje sačuvan i možete ga ponovno aktivirati.
        </p>
      </ConfirmDialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        onClose={() => setDeleting(null)}
        title="Obrisati korisnika?"
        confirmLabel="Obriši korisnika"
        onConfirm={async () => {
          const name = deleting.username;
          try {
            await api.deleteUser(deleting.id);
          } finally {
            await reload();
          }
          setDeleting(null);
          toast(`Korisnik «${name}» je obrisan.`);
        }}
      >
        <p>
          Trajno se briše korisnik <strong className="font-semibold text-slate-900">«{deleting?.username}»</strong>
          {deleting?.organization ? ` (${deleting.organization.naziv})` : ''}. Radnja se ne može poništiti.
        </p>
        <p className="text-slate-500">Ako korisniku samo želite privremeno oduzeti pristup, umjesto brisanja ga deaktivirajte.</p>
      </ConfirmDialog>
    </>
  );
}
