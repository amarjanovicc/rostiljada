import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api, clearSession } from '../api';
import { useSession, useSubmit } from '../context';
import { Button, Card, ErrorBox, PageHeader, TextField } from '../ui';
import { ROLE_LABEL } from '../util';

export default function AccountPage() {
  const { user, role } = useSession();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [repeat, setRepeat] = useState('');
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit } = useSubmit();

  const onSubmit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (!current) errs.currentPassword = 'Upišite trenutnu lozinku.';
    if (next.length < 8) errs.newPassword = 'Nova lozinka mora imati najmanje 8 znakova.';
    if (repeat !== next) errs.repeat = 'Lozinke se ne podudaraju.';
    setLocal(errs);
    if (Object.keys(errs).length) return;
    const ok = await submit(() => api.changePassword(current, next));
    if (ok) {
      // Promjena lozinke poništava sve tokene korisnika, pa i ovaj: tražimo novu prijavu.
      clearSession();
      navigate('/login', { replace: true, state: { message: 'Lozinka je promijenjena. Prijavite se novom lozinkom.', tone: 'info' } });
    }
  };

  // Kriva trenutna lozinka stiže kao 401 invalid_credentials: pokaži je uz polje.
  const currentError = local.currentPassword || fields.currentPassword || (error?.code === 'invalid_credentials' ? error.message : undefined);

  return (
    <>
      <PageHeader title="Promjena lozinke" description={`Prijavljeni ste kao ${user.username} (${ROLE_LABEL[role] || role}).`} />
      <Card className="max-w-md p-5">
        <form onSubmit={onSubmit} noValidate className="space-y-4">
          {error && error.code !== 'invalid_credentials' ? <ErrorBox error={error} /> : null}
          <TextField
            label="Trenutna lozinka"
            type="password"
            autoComplete="current-password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            error={currentError}
          />
          <TextField
            label="Nova lozinka"
            type="password"
            autoComplete="new-password"
            hint="Najmanje 8 znakova. Nakon promjene prijavit ćete se ponovno, na svim uređajima."
            value={next}
            onChange={(e) => setNext(e.target.value)}
            error={local.newPassword || fields.newPassword}
          />
          <TextField
            label="Ponovite novu lozinku"
            type="password"
            autoComplete="new-password"
            value={repeat}
            onChange={(e) => setRepeat(e.target.value)}
            error={local.repeat}
          />
          <Button type="submit" variant="primary" busy={busy}>
            Promijeni lozinku
          </Button>
        </form>
      </Card>
    </>
  );
}
