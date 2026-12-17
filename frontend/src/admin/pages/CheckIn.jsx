import { useCallback, useEffect, useRef, useState } from 'react';
import QrScanner from 'qr-scanner';
import { AlertTriangle, Ban, Camera, CheckCircle2, Clock, HelpCircle, Keyboard, ScanLine, Search, Undo2, UserCheck } from 'lucide-react';
import { api } from '../api';
import { useEvent } from '../context';
import { Badge, Button, Card, EmptyState, ErrorBox, Loading, Notice, TextField } from '../ui';
import { TEAM_STATUS, cx, extractQrToken, formatDateTime, formatTime, useDebounced, useLoad } from '../util';

const KINDS = {
  ok: { icon: CheckCircle2, title: 'Dolazak označen', box: 'bg-emerald-600 text-white', sub: 'text-emerald-50' },
  already: { icon: Clock, title: 'Već označen', box: 'bg-amber-400 text-slate-900', sub: 'text-slate-800' },
  waitlist: { icon: AlertTriangle, title: 'Na listi čekanja', box: 'bg-orange-600 text-white', sub: 'text-orange-50' },
  cancelled: { icon: Ban, title: 'Prijava je stornirana', box: 'bg-red-700 text-white', sub: 'text-red-50' },
  refused: { icon: Ban, title: 'Ne može se označiti', box: 'bg-red-700 text-white', sub: 'text-red-50' },
  notfound: { icon: HelpCircle, title: 'Prijava nije pronađena', box: 'bg-slate-800 text-white', sub: 'text-slate-200' },
  invalid: { icon: HelpCircle, title: 'Nepoznat kod', box: 'bg-slate-800 text-white', sub: 'text-slate-200' },
  error: { icon: AlertTriangle, title: 'Greška', box: 'bg-slate-800 text-white', sub: 'text-slate-200' },
};

/** Pretvara odgovor ili grešku check-ina u rezultat za prikaz. */
function toResult(res, err, knownStatus) {
  if (res) return { kind: res.alreadyCheckedIn ? 'already' : 'ok', team: res.team };
  if (err.status === 404) return { kind: 'notfound', message: err.message };
  if (err.status === 409) {
    // Server šalje `reason`: `waitlist` ili `cancelled`. Poznati status tima je rezervni izvor.
    let kind = 'refused';
    if (err.reason === 'waitlist' || (!err.reason && knownStatus === 'waitlist')) kind = 'waitlist';
    else if (err.reason === 'cancelled' || (!err.reason && knownStatus === 'cancelled')) kind = 'cancelled';
    return { kind, message: err.message };
  }
  return { kind: 'error', message: err.message };
}

function ResultPanel({ result, onNext, onUndo, undoing }) {
  const ref = useRef(null);
  const kind = KINDS[result.kind];
  const Icon = kind.icon;
  const team = result.team;

  useEffect(() => {
    ref.current?.focus();
  }, [result]);

  return (
    <div role="alert" data-testid="checkin-result" data-kind={result.kind} className={cx('rounded-2xl p-6 text-center', kind.box)}>
      <Icon className="mx-auto size-16" aria-hidden="true" />
      <p className="mt-3 text-3xl font-bold leading-tight">{kind.title}</p>
      {team ? (
        <>
          <p className="mt-3 break-words text-2xl font-semibold">{team.nazivTima}</p>
          <p className={cx('mt-1 text-base', kind.sub)}>
            {team.sport?.naziv}
            {team.day?.naziv ? ` · ${team.day.naziv}` : ''}
            {team.clanovi?.length ? ` · ${team.clanovi.length} članova` : ''}
          </p>
          {team.checkedInAt ? (
            <p className={cx('mt-2 text-lg font-medium', kind.sub)}>
              {result.kind === 'already' ? `Dolazak je već zabilježen: ${formatDateTime(team.checkedInAt)}` : `Vrijeme dolaska: ${formatTime(team.checkedInAt)}`}
            </p>
          ) : null}
        </>
      ) : null}
      {result.message ? <p className={cx('mt-3 text-lg', kind.sub)}>{result.message}</p> : null}
      {result.kind === 'invalid' ? <p className={cx('mt-3 text-lg', kind.sub)}>Ovo nije QR kod prijave. Skenirajte kod s potvrde prijave tima.</p> : null}

      <div className="mt-6 flex flex-col items-stretch gap-2 sm:flex-row sm:justify-center">
        <button
          ref={ref}
          type="button"
          onClick={onNext}
          className="min-h-14 cursor-pointer rounded-xl bg-white px-6 text-lg font-semibold text-slate-900 shadow hover:bg-slate-100 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          Sljedeći tim
        </button>
        {result.kind === 'ok' && team ? (
          <button
            type="button"
            onClick={onUndo}
            disabled={undoing}
            className="inline-flex min-h-14 cursor-pointer items-center justify-center gap-2 rounded-xl border-2 border-white/70 px-6 text-base font-semibold hover:bg-white/10 focus-visible:outline-4 focus-visible:outline-offset-2 focus-visible:outline-white disabled:opacity-60"
          >
            <Undo2 className="size-5" aria-hidden="true" />
            Poništi (pogrešan tim)
          </button>
        ) : null}
      </div>
    </div>
  );
}

const CAMERA_MESSAGES = {
  denied: 'Pristup kameri nije dopušten. Dopustite kameru u postavkama preglednika za ovu stranicu, pa pokušajte ponovno, ili tim pronađite ručno.',
  missing: 'Na ovom uređaju nije pronađena kamera. Tim pronađite ručno.',
  busy: 'Kameru trenutno koristi druga aplikacija. Zatvorite je pa pokušajte ponovno, ili tim pronađite ručno.',
  insecure: 'Kamera radi samo preko sigurne veze (https). Tim pronađite ručno.',
  unknown: 'Kamera se ne može pokrenuti. Pokušajte ponovno ili tim pronađite ručno.',
};

const byErrorName = (name) => {
  if (name === 'NotAllowedError' || name === 'SecurityError') return CAMERA_MESSAGES.denied;
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return CAMERA_MESSAGES.missing;
  if (name === 'NotReadableError' || name === 'AbortError') return CAMERA_MESSAGES.busy;
  return null;
};

/**
 * Zašto se kamera nije pokrenula. qr-scanner svaku grešku svodi na "Camera not found.",
 * pa se pravi razlog (zabranjena, ne postoji, zauzeta) doznaje izravnim upitom pregledniku.
 */
async function cameraProblem(err) {
  const direct = byErrorName(err?.name);
  if (direct) return direct;
  if (typeof window !== 'undefined' && window.isSecureContext === false) return CAMERA_MESSAGES.insecure;
  if (!navigator.mediaDevices?.getUserMedia) return CAMERA_MESSAGES.missing;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((t) => t.stop());
    return CAMERA_MESSAGES.unknown;
  } catch (probe) {
    const known = byErrorName(probe?.name);
    if (known) return known;
    try {
      const status = await navigator.permissions.query({ name: 'camera' });
      if (status.state === 'denied') return CAMERA_MESSAGES.denied;
    } catch {
      /* preglednik ne podržava upit za dozvolu kamere */
    }
    return CAMERA_MESSAGES.unknown;
  }
}

/** Kamera sa skenerom. `paused` zadržava sliku, ali ne obrađuje kodove (dok je rezultat na ekranu). */
function Scanner({ paused, onCode, onProblem }) {
  const videoRef = useRef(null);
  const [starting, setStarting] = useState(true);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const pausedRef = useRef(paused);
  pausedRef.current = paused;
  const onProblemRef = useRef(onProblem);
  onProblemRef.current = onProblem;

  useEffect(() => {
    let cancelled = false;
    let scanner = null;
    const fail = (err) =>
      cameraProblem(err).then((message) => {
        if (!cancelled) onProblemRef.current(message);
      });
    // Pokretanje je odgođeno za jedan takt: ako se komponenta odmah ukloni (npr. dvostruko
    // montiranje u razvojnom načinu), kamera se uopće ne otvara pa nema utrke dva skenera.
    const timer = setTimeout(() => {
      try {
        scanner = new QrScanner(
          videoRef.current,
          (res) => {
            if (!pausedRef.current) onCodeRef.current(res.data);
          },
          { returnDetailedScanResult: true, highlightScanRegion: false, highlightCodeOutline: false, preferredCamera: 'environment', maxScansPerSecond: 8 }
        );
      } catch (err) {
        fail(err);
        return;
      }
      scanner
        .start()
        .then(() => {
          if (!cancelled) setStarting(false);
        })
        .catch(fail);
    }, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (scanner) {
        scanner.stop();
        scanner.destroy();
      }
    };
  }, []);

  return (
    <div className="relative mx-auto aspect-square w-full max-w-md overflow-hidden rounded-2xl bg-slate-900">
      <video ref={videoRef} className="size-full object-cover" muted playsInline aria-label="Slika kamere za skeniranje QR koda" />
      {/* Okvir ciljanja: vlastiti element s klasama. Ugrađeno isticanje biblioteke postavlja inline stilove, koje CSP (style-src 'self') zabranjuje. */}
      <div className="pointer-events-none absolute inset-[12%] rounded-2xl border-4 border-white/70" aria-hidden="true" />
      {starting ? (
        <div className="absolute inset-0 flex items-center justify-center text-sm text-slate-200" role="status">
          Pokretanje kamere…
        </div>
      ) : null}
    </div>
  );
}

function ManualSearch({ eventId, busyId, onCheckIn, refreshKey }) {
  const [search, setSearch] = useState('');
  const q = useDebounced(search.trim(), 300);
  const active = q.length >= 2;
  const { data, error, loading, reload } = useLoad(
    (signal) => (active ? api.listTeams(eventId, { q, limit: 20 }, signal) : Promise.resolve(null)),
    [eventId, q, active, refreshKey]
  );
  const items = data?.items || [];

  return (
    <div className="space-y-3">
      <TextField
        label="Pronađi tim po nazivu"
        type="search"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        placeholder="Naziv tima, kontakt ili član"
        hint="Upišite najmanje 2 znaka."
        inputClassName="min-h-12 text-lg sm:text-base"
        autoComplete="off"
      />
      <ErrorBox error={error} onRetry={reload} />
      {!active ? null : loading && !data ? (
        <Loading label="Pretraživanje…" />
      ) : items.length === 0 ? (
        <EmptyState icon={Search} title="Nijedan tim ne odgovara pretrazi">
          Provjerite naziv. Stornirane prijave se ovdje ne prikazuju.
        </EmptyState>
      ) : (
        <ul className="space-y-2">
          {items.map((team) => {
            const status = TEAM_STATUS[team.status] || TEAM_STATUS.confirmed;
            return (
              <li key={team.id}>
                <Card className="flex flex-wrap items-center gap-3 p-4">
                  <div className="min-w-0 flex-1">
                    <p className="break-words text-base font-semibold text-slate-900">{team.nazivTima}</p>
                    <p className="text-sm text-slate-500">
                      {team.sport?.naziv}
                      {team.day?.naziv ? ` · ${team.day.naziv}` : ''}
                    </p>
                    <p className="break-words text-sm text-slate-500">{(team.clanovi || []).join(', ')}</p>
                  </div>
                  {team.status !== 'confirmed' ? (
                    <div className="text-right">
                      <Badge tone={status.tone}>
                        {status.label}
                        {team.waitlistPosition ? ` · ${team.waitlistPosition}. u redu` : ''}
                      </Badge>
                      <p className="mt-1 max-w-48 text-xs text-slate-500">Dolazak se označava samo potvrđenim timovima.</p>
                    </div>
                  ) : team.checkedInAt ? (
                    <div className="flex flex-col items-end gap-1">
                      <Badge tone="indigo">
                        <CheckCircle2 className="size-3" aria-hidden="true" />
                        Pristigao {formatTime(team.checkedInAt)}
                      </Badge>
                      <Button size="sm" variant="ghost" icon={Undo2} busy={busyId === team.id} onClick={() => onCheckIn(team, false)} aria-label={`Poništi dolazak tima ${team.nazivTima}`}>
                        Poništi
                      </Button>
                    </div>
                  ) : (
                    <Button variant="primary" size="lg" icon={UserCheck} busy={busyId === team.id} onClick={() => onCheckIn(team, true)} aria-label={`Označi dolazak tima ${team.nazivTima}`}>
                      Označi dolazak
                    </Button>
                  )}
                </Card>
              </li>
            );
          })}
          {data.total > items.length ? <li className="text-center text-sm text-slate-500">Prikazano je prvih {items.length} od {data.total}. Suzite pretragu.</li> : null}
        </ul>
      )}
    </div>
  );
}

export default function CheckInPage() {
  const { event, reload: reloadEvent } = useEvent();
  const enabled = Boolean(event.features?.checkIn);
  const [mode, setMode] = useState('camera');
  const [cameraError, setCameraError] = useState(null);
  const [cameraKey, setCameraKey] = useState(0);
  const [result, setResult] = useState(null);
  const [working, setWorking] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [undoing, setUndoing] = useState(false);
  const [code, setCode] = useState('');
  const [refreshKey, setRefreshKey] = useState(0);
  const lastScan = useRef({ text: '', at: 0 });
  const lockRef = useRef(false);

  const finish = useCallback(
    (next) => {
      setResult(next);
      setRefreshKey((k) => k + 1);
      reloadEvent();
    },
    [reloadEvent]
  );

  const submitToken = useCallback(
    async (text) => {
      if (lockRef.current) return;
      const token = extractQrToken(text);
      if (!token) {
        setResult({ kind: 'invalid' });
        return;
      }
      lockRef.current = true;
      setWorking(true);
      try {
        const res = await api.checkInByToken(token);
        finish(toResult(res));
      } catch (err) {
        if (err.status !== 401) finish(toResult(null, err));
      } finally {
        setWorking(false);
        lockRef.current = false;
      }
    },
    [finish]
  );

  const onScan = useCallback(
    (text) => {
      // Isti kod ostaje u kadru: ne šalji ga ponovno dok ne prođe nekoliko sekundi.
      const now = Date.now();
      if (text === lastScan.current.text && now - lastScan.current.at < 4000) return;
      lastScan.current = { text, at: now };
      submitToken(text);
    },
    [submitToken]
  );

  const onManual = async (team, on) => {
    setBusyId(team.id);
    try {
      if (on) {
        const res = await api.checkInTeam(team.id);
        finish(toResult(res));
      } else {
        await api.undoCheckIn(team.id);
        setRefreshKey((k) => k + 1);
        reloadEvent();
      }
    } catch (err) {
      if (err.status !== 401) finish(toResult(null, err, team.status));
    } finally {
      setBusyId(null);
    }
  };

  const onUndo = async () => {
    if (!result?.team) return;
    setUndoing(true);
    try {
      await api.undoCheckIn(result.team.id);
      setResult(null);
      setRefreshKey((k) => k + 1);
      reloadEvent();
    } catch (err) {
      if (err.status !== 401) finish({ kind: 'error', message: err.message });
    } finally {
      setUndoing(false);
    }
  };

  const next = () => {
    // Kod koji je još u kadru ne smije se odmah ponovno očitati.
    lastScan.current = { ...lastScan.current, at: Date.now() };
    setResult(null);
    setCode('');
  };

  if (!enabled) {
    return (
      <EmptyState icon={ScanLine} title="Check-in nije uključen za ovaj event">
        Označavanje dolaska uključuje administrator organizacije na kartici «Osnovno» (funkcija «Check-in»).
      </EmptyState>
    );
  }

  const stats = event.stats;
  const tabClass = (on) =>
    cx(
      'inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600',
      on ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
    );

  return (
    <div className="mx-auto max-w-xl space-y-4">
      {stats ? (
        <p className="text-center text-sm text-slate-600" aria-live="polite">
          Pristiglo <strong className="font-semibold tabular-nums text-slate-900">{stats.checkedIn ?? 0}</strong> od{' '}
          <strong className="font-semibold tabular-nums text-slate-900">{stats.confirmed ?? 0}</strong> potvrđenih timova
        </p>
      ) : null}

      <div role="group" aria-label="Način označavanja dolaska" className="flex gap-1 rounded-xl bg-slate-200 p-1">
        <button type="button" aria-pressed={mode === 'camera'} className={tabClass(mode === 'camera')} onClick={() => setMode('camera')}>
          <Camera className="size-4" aria-hidden="true" />
          Kamera
        </button>
        <button type="button" aria-pressed={mode === 'manual'} className={tabClass(mode === 'manual')} onClick={() => setMode('manual')}>
          <Keyboard className="size-4" aria-hidden="true" />
          Ručno
        </button>
      </div>

      {result ? <ResultPanel result={result} onNext={next} onUndo={onUndo} undoing={undoing} /> : null}

      {mode === 'camera' ? (
        cameraError ? (
          <div className="space-y-3">
            <Notice tone="amber">
              <p className="font-medium">Skeniranje kamerom nije dostupno</p>
              <p className="mt-1">{cameraError}</p>
            </Notice>
            <div className="flex flex-wrap gap-2">
              <Button
                icon={Camera}
                onClick={() => {
                  setCameraError(null);
                  setCameraKey((k) => k + 1);
                }}
              >
                Pokušaj ponovno s kamerom
              </Button>
            </div>
            {result ? null : <ManualSearch eventId={event.id} busyId={busyId} onCheckIn={onManual} refreshKey={refreshKey} />}
          </div>
        ) : (
          <div className={result ? 'hidden' : 'space-y-3'}>
            <Scanner key={cameraKey} paused={Boolean(result) || working} onCode={onScan} onProblem={setCameraError} />
            <p className="text-center text-sm text-slate-600" role="status">
              {working ? 'Provjera koda…' : 'Usmjerite kameru prema QR kodu s potvrde prijave.'}
            </p>
          </div>
        )
      ) : result ? null : (
        <div className="space-y-6">
          <ManualSearch eventId={event.id} busyId={busyId} onCheckIn={onManual} refreshKey={refreshKey} />
          <Card className="p-4">
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                if (code.trim()) submitToken(code);
              }}
            >
              <TextField
                label="Ili upišite kod s potvrde"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder="Link ili kod iz QR-a"
                hint="Ako tim ne može pokazati QR kod, zalijepite link dokaza prijave (završava s /p/…)."
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
              />
              <Button type="submit" busy={working} disabled={!code.trim()}>
                Provjeri kod
              </Button>
            </form>
          </Card>
        </div>
      )}
    </div>
  );
}
