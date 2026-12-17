import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { api, getToken, setToken } from '../api';
import { useSubmit } from '../context';
import { Button, ErrorBox, Notice, TextField } from '../ui';

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [local, setLocal] = useState({});
  const { busy, error, fields, submit } = useSubmit();
  const flash = location.state?.message ? location.state : null;
  const [signedIn] = useState(() => Boolean(getToken()));

  // Već prijavljen: admin panel sam provjerava token i vraća ovamo ako više ne vrijedi.
  if (signedIn) return <Navigate to="/admin" replace />;

  const onSubmit = async (e) => {
    e.preventDefault();
    const missing = {};
    if (!username.trim()) missing.username = 'Upišite korisničko ime.';
    if (!password) missing.password = 'Upišite lozinku.';
    setLocal(missing);
    if (Object.keys(missing).length) return;
    const res = await submit(() => api.login(username.trim().toLowerCase(), password));
    if (res) {
      setToken(res.token);
      const from = location.state?.from;
      navigate(typeof from === 'string' && from.startsWith('/admin') ? from : '/admin', { replace: true });
    }
  };

  return (
    <div className="flex min-h-dvh items-center justify-center bg-slate-50 px-4 py-10 text-slate-900 [--t-label:#4f46e5]">
      <main className="w-full max-w-sm">
        <h1 className="mb-1 text-2xl font-semibold">Prijava</h1>
        <p className="mb-6 text-sm text-slate-500">Administracija prijava timova</p>

        <form onSubmit={onSubmit} noValidate className="space-y-4 rounded-xl border border-slate-200 bg-white p-6">
          {flash && !error ? (
            flash.tone === 'error' ? <ErrorBox error={flash.message} /> : <Notice tone="slate">{flash.message}</Notice>
          ) : null}
          <ErrorBox error={error} />
          <TextField
            label="Korisničko ime"
            name="username"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            error={local.username || fields.username}
          />
          <TextField
            label="Lozinka"
            name="password"
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={local.password || fields.password}
          />
          <Button type="submit" variant="primary" size="lg" busy={busy} className="w-full">
            Prijavi se
          </Button>
        </form>
      </main>
    </div>
  );
}
