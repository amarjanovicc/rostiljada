import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { CalendarClock, CalendarX2, Lock, SearchX, WifiOff } from 'lucide-react';

import { publicApi } from '../lib/api';
import { errorMessage, retryHint } from '../lib/errors';
import { dayLabel, formatDateTime } from '../lib/format';
import { newRequestId } from '../lib/requestId';
import { sportAvailability } from '../lib/sport';
import { validateTeam } from '../lib/validation';
import { MessageScreen, Notice, Spinner, ThemedPage } from '../components/ui';
import StepIndicator from '../components/StepIndicator';
import DaySelect from '../components/DaySelect';
import SportSelect from '../components/SportSelect';
import TeamForm from '../components/TeamForm';
import IntroOverlay from '../components/IntroOverlay';
import Footer from '../components/Footer';
import Countdown from '../components/Countdown';

const EMPTY_FORM = { nazivTima: '', odgovornaOsoba: '', email: '', clanovi: [] };

/** Raspon nasumične odgode prije ponovnog dohvata kad odbrojavanje istekne (ms). */
const OPEN_JITTER_MS = [250, 2500];

const introKey = (slug, eventId) => `intro:${slug}:${eventId}`;

function introSeen(slug, eventId) {
  try {
    return sessionStorage.getItem(introKey(slug, eventId)) === '1';
  } catch {
    return false;
  }
}

function markIntroSeen(slug, eventId) {
  try {
    sessionStorage.setItem(introKey(slug, eventId), '1');
  } catch {
    /* privatni način rada: uvod će se prikazati ponovno */
  }
}

/** Prilagodi broj polja za članove pravilima sporta, bez gubitka već upisanih imena. */
function fitMembers(clanovi, sport) {
  const min = Math.max(1, sport.minClanovi ?? 1);
  const max = Math.max(min, sport.maxClanovi ?? min);
  const next = clanovi.slice(0, max);
  while (next.length < min) next.push('');
  return next;
}

/** Poruke servera za polja (`fields`) u ključeve koje koristi forma. */
function serverFieldErrors(fields) {
  const out = {};
  for (const [key, message] of Object.entries(fields || {})) {
    const member = key.match(/^clanovi[.[](\d+)\]?$/);
    out[member ? `clanovi.${member[1]}` : key] = String(message);
  }
  return out;
}

function focusFirstError(errors) {
  const order = ['nazivTima', 'odgovornaOsoba', 'email'];
  const key = order.find((k) => errors[k]) || Object.keys(errors).find((k) => k.startsWith('clanovi.'));
  const id = key ? (key.startsWith('clanovi.') ? `clan-${key.split('.')[1]}` : key) : errors.clanovi ? 'clan-0' : null;
  if (id) requestAnimationFrame(() => document.getElementById(id)?.focus());
}

export default function SignupPage() {
  const { orgSlug } = useParams();
  const navigate = useNavigate();

  const [config, setConfig] = useState({ status: 'loading', data: null, error: null, loadedAt: 0 });
  const [openedLocally, setOpenedLocally] = useState(false);
  const [introOpen, setIntroOpen] = useState(false);

  const [step, setStep] = useState(1);
  const [pickedDayId, setPickedDayId] = useState('');
  const [sportId, setSportId] = useState('');
  const [form, setForm] = useState(EMPTY_FORM);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState(null); // { kind, title?, text, action? }
  const [submitting, setSubmitting] = useState(false);
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(() => Date.now());

  const submittingRef = useRef(false);
  // Ključ idempotentnosti: isti za sve pokušaje slanja istog popunjenog obrasca.
  const requestIdRef = useRef(null);
  const requestSeq = useRef(0);
  const openTimer = useRef(null);
  const stepHeading = useRef(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      clearTimeout(openTimer.current);
    };
  }, []);

  /** Dohvat konfiguracije. `silent` ne ruši već prikazanu stranicu ako dohvat ne uspije. */
  const load = useCallback(
    async ({ silent = false } = {}) => {
      const seq = ++requestSeq.current;
      try {
        const data = await publicApi.getConfig(orgSlug);
        if (!mounted.current || seq !== requestSeq.current) return null;
        setConfig({ status: 'ready', data, error: null, loadedAt: Date.now() });
        return data;
      } catch (error) {
        if (!mounted.current || seq !== requestSeq.current) return null;
        setConfig((prev) => (silent && prev.data ? prev : { status: 'error', data: null, error, loadedAt: 0 }));
        return null;
      }
    },
    [orgSlug],
  );

  useEffect(() => {
    setConfig({ status: 'loading', data: null, error: null, loadedAt: 0 });
    setOpenedLocally(false);
    load();
  }, [load, orgSlug]);

  // Uvod se prikazuje jednom po sesiji i eventu, čim je event poznat.
  const eventId = config.data?.event?.id;
  useEffect(() => {
    if (!eventId || introSeen(orgSlug, eventId)) return;
    markIntroSeen(orgSlug, eventId); // odmah, da ga osvježavanje stranice ne vrati
    setIntroOpen(true);
  }, [eventId, orgSlug]);

  // Povratak na karticu (npr. nakon zaključanog ekrana): osvježi stanje i sat.
  const loadedAt = config.loadedAt;
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || submittingRef.current) return;
      if (loadedAt && Date.now() - loadedAt > 10000) load({ silent: true });
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load, loadedAt]);

  const data = config.data;
  const event = data?.event || null;
  const days = useMemo(() => data?.days || [], [data]);
  const features = event?.features || {};

  const dayId = pickedDayId || (days.length === 1 ? days[0].id : '');
  const day = days.find((d) => d.id === dayId) || null;
  const sport = day?.sports?.find((s) => s.id === sportId) || null;

  const serverRegistration = event?.registration;
  const registration = serverRegistration === 'upcoming' && openedLocally ? 'open' : serverRegistration;

  // Korak ne može biti ispred onoga što je odabrano (npr. sport je u međuvremenu isključen).
  const maxStep = !day ? 1 : !sport ? 2 : 3;
  const currentStep = Math.min(step, maxStep);

  const theme = day?.theme || event?.theme;

  useEffect(() => {
    if (event) document.title = `${event.texts?.naslov || event.naziv} – prijava`;
  }, [event]);

  /**
   * Odbrojavanje je isteklo. Forma se prikazuje odmah, a stanje se potvrđuje dohvatom
   * nakon nasumične odgode, da svi klijenti ne pogode server u istoj milisekundi.
   * Ako server još kaže "upcoming" (keš do 2 s), pokušava se ponovno uz rastuću odgodu.
   */
  const handleCountdownZero = useCallback(() => {
    setOpenedLocally(true);
    let attempt = 0;
    const check = async () => {
      const fresh = await load({ silent: true });
      if (!mounted.current) return;
      if (fresh && fresh.event?.registration !== 'upcoming') return;
      if (fresh?.event) {
        const left = Date.parse(fresh.event.opensAt) - (Date.now() + fresh.clockOffset);
        if (left > 3000) {
          setOpenedLocally(false); // sat je bio pogrešno procijenjen: natrag na odbrojavanje
          return;
        }
      }
      attempt += 1;
      if (attempt < 6) openTimer.current = setTimeout(check, attempt * 1000 + Math.random() * 1000);
    };
    clearTimeout(openTimer.current);
    const [min, max] = OPEN_JITTER_MS;
    openTimer.current = setTimeout(check, min + Math.random() * (max - min));
  }, [load]);

  const goToStep = (next) => {
    setStep(next);
    setFormError(null);
    // Popunjenost se mijenja iz sekunde u sekundu: pri dolasku na odabir sporta uzmi svježe stanje.
    if (next === 2 && Date.now() - config.loadedAt > 5000) load({ silent: true });
    requestAnimationFrame(() => stepHeading.current?.focus({ preventScroll: true }));
  };

  const handleDayChange = (id) => {
    if (id === dayId) return;
    setPickedDayId(id);
    setSportId('');
    requestIdRef.current = null;
    setFormError(null);
  };

  const handleSportChange = (id) => {
    const nextSport = day?.sports?.find((s) => s.id === id);
    if (id !== sportId) requestIdRef.current = null;
    setSportId(id);
    setFieldErrors({});
    setFormError(null);
    if (nextSport) setForm((f) => ({ ...f, clanovi: fitMembers(f.clanovi, nextSport) }));
  };

  const handleFormChange = (next) => {
    setForm(next);
    if (Object.keys(fieldErrors).length) setFieldErrors({});
    // Poruka o grešci vrijedi za ono što je bilo poslano; zabrana zbog previše zahtjeva ostaje.
    if (formError && !formError.rateLimited) setFormError(null);
  };

  // Sekundni sat samo dok traje zabrana zbog previše zahtjeva.
  useEffect(() => {
    if (!retryAt) return undefined;
    const interval = setInterval(() => {
      const t = Date.now();
      setNow(t);
      if (t >= retryAt) setRetryAt(0);
    }, 500);
    return () => clearInterval(interval);
  }, [retryAt]);
  const retryIn = retryAt ? Math.max(0, Math.ceil((retryAt - now) / 1000)) : 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submittingRef.current || retryIn > 0 || !sport || currentStep !== 3) return;

    const emailRequired = Boolean(features.email);
    const errors = validateTeam(form, sport, emailRequired);
    if (Object.keys(errors).length) {
      setFieldErrors(errors);
      setFormError({ kind: 'error', text: 'Provjeri označena polja.' });
      focusFirstError(errors);
      return;
    }

    submittingRef.current = true;
    setSubmitting(true);
    setFieldErrors({});
    setFormError(null);

    const email = form.email.trim();
    if (!requestIdRef.current) requestIdRef.current = newRequestId();
    const payload = {
      requestId: requestIdRef.current,
      sportId: sport.id,
      nazivTima: form.nazivTima.trim(),
      odgovornaOsoba: form.odgovornaOsoba.trim(),
      clanovi: form.clanovi.map((c) => c.trim()),
      ...(email ? { email } : {}),
    };

    try {
      const res = await publicApi.createTeam(orgSlug, payload);
      const team = res.team;
      requestIdRef.current = null;
      navigate(`/${orgSlug}/prijava/${team.manageToken}`, {
        state: {
          fresh: true,
          // Pozicija na listi čekanja iz ovog odgovora je samo snimka; mjerodavnu
          // dohvaća stranica potvrde, pa se ovdje ne prenosi.
          team: { ...team, waitlistPosition: null },
          canCancel: true,
          event: { naziv: event.naziv, theme: event.theme, closesAt: event.closesAt },
          organization: data.organization,
        },
      });
      return; // stranica se mijenja; gumb ostaje zaključan
    } catch (err) {
      if (!mounted.current) return;
      handleSubmitError(err);
    }
    submittingRef.current = false;
    setSubmitting(false);
  };

  const handleSubmitError = (err) => {
    const pickOther = { label: 'Odaberi drugi sport', onClick: () => goToStep(2) };
    switch (err.code) {
      case 'validation': {
        const errors = serverFieldErrors(err.fields);
        const { sportId: sportError, ...rest } = errors;
        setFieldErrors(rest);
        if (sportError) setFormError({ kind: 'error', text: sportError, action: pickOther });
        else setFormError({ kind: 'error', text: Object.keys(rest).length ? 'Provjeri označena polja.' : err.serverMessage || errorMessage(err) });
        focusFirstError(rest);
        break;
      }
      case 'duplicate_team': {
        const errors = { nazivTima: errorMessage(err) };
        setFieldErrors(errors);
        setFormError({ kind: 'error', text: 'Naziv tima je zauzet.' });
        focusFirstError(errors);
        break;
      }
      case 'duplicate_contact': {
        const errors = { odgovornaOsoba: `${errorMessage(err)} Ako je to tvoja prijava, otvori link koji si dobio nakon prijave.` };
        setFieldErrors(errors);
        setFormError({ kind: 'error', text: 'Ovaj kontakt već ima prijavu.' });
        focusFirstError(errors);
        break;
      }
      case 'sport_full':
        setFormError({ kind: 'error', title: 'Sport je popunjen', text: 'Netko je bio brži: zadnje mjesto je upravo zauzeto. Tvoji podaci su sačuvani, možeš odabrati drugi sport.', action: pickOther });
        // Server je mjerodavan, a javni keš može kasniti do 2 s: sport se lokalno označi popunjenim
        // da ga popis sportova ne nudi ponovno kao slobodan.
        load({ silent: true }).then(() => {
          const fullId = sport?.id;
          if (!mounted.current || !fullId) return;
          setConfig((prev) =>
            prev.data
              ? {
                  ...prev,
                  data: {
                    ...prev.data,
                    days: prev.data.days.map((d) => ({
                      ...d,
                      sports: d.sports.map((s) => (s.id === fullId ? { ...s, confirmedCount: s.maxTimovi, full: true } : s)),
                    })),
                  },
                }
              : prev,
          );
        });
        break;
      case 'not_open': {
        const opensAt = err.opensAt || event?.opensAt;
        const when = formatDateTime(opensAt);
        setFormError({ kind: 'warn', title: 'Prijave još nisu otvorene', text: `${when ? `Otvaraju se ${when}. ` : ''}Tvoji podaci su sačuvani, pokušaj ponovno kad se prijave otvore.` });
        // Server je mjerodavan: ako do otvaranja ima još vremena, vrati odbrojavanje
        // odmah prema `opensAt` iz greške, a zatim potvrdi stanje svježim dohvatom.
        const farOff = (at, offset) => Date.parse(at) - (Date.now() + offset) > 3000;
        if (err.opensAt && data && farOff(err.opensAt, data.clockOffset)) {
          setOpenedLocally(false);
          setConfig((prev) =>
            prev.data?.event ? { ...prev, data: { ...prev.data, event: { ...prev.data.event, opensAt: err.opensAt, registration: 'upcoming' } } } : prev,
          );
        }
        load({ silent: true }).then((fresh) => {
          if (!mounted.current || fresh?.event?.registration !== 'upcoming') return;
          if (farOff(fresh.event.opensAt, fresh.clockOffset)) setOpenedLocally(false);
        });
        break;
      }
      case 'closed':
        setFormError({ kind: 'error', title: 'Prijave su zatvorene', text: 'Rok za prijavu je istekao ili je event završen.' });
        load({ silent: true });
        break;
      case 'not_found':
        setFormError({ kind: 'error', title: 'Sport više nije dostupan', text: 'Organizator je u međuvremenu isključio ovaj sport. Odaberi drugi.', action: pickOther });
        load({ silent: true });
        break;
      case 'rate_limited':
        setNow(Date.now());
        setRetryAt(Date.now() + (err.retryAfter && err.retryAfter > 0 ? err.retryAfter : 60) * 1000);
        setFormError({ kind: 'warn', title: 'Previše pokušaja', rateLimited: true, exact: Boolean(err.retryAfter), text: 'Poslano je previše zahtjeva u kratkom vremenu. Tvoji podaci su sačuvani.' });
        break;
      case 'network':
        setFormError({ kind: 'error', title: 'Nema veze sa serverom', text: 'Prijava nije poslana. Tvoji podaci su sačuvani: provjeri internet i pritisni "Prijavi tim" ponovno.' });
        break;
      default:
        setFormError({ kind: 'error', text: `${errorMessage(err)} Tvoji podaci su sačuvani.` });
    }
  };

  /* ---------- Ekrani izvan same prijave ---------- */

  if (config.status === 'loading') {
    return (
      <ThemedPage center>
        <Spinner />
      </ThemedPage>
    );
  }

  if (config.status === 'error') {
    if (config.error?.code === 'not_found') {
      return (
        <MessageScreen icon={SearchX} title="Stranica nije pronađena">
          <p>Organizacija s adresom „{orgSlug}” ne postoji. Provjeri link koji si dobio.</p>
        </MessageScreen>
      );
    }
    return (
      <MessageScreen icon={WifiOff} title="Stranica se nije učitala">
        <p>{errorMessage(config.error)}</p>
        <button type="button" className="t-btn" onClick={() => { setConfig((c) => ({ ...c, status: 'loading' })); load(); }}>
          Pokušaj ponovno
        </button>
      </MessageScreen>
    );
  }

  if (!event) {
    return (
      <MessageScreen icon={CalendarX2} title="Trenutno nema otvorenih prijava">
        <p>
          {data.organization?.naziv || 'Organizacija'} trenutno nema aktivan event. Navrati ponovno kad prijave budu
          najavljene.
        </p>
      </MessageScreen>
    );
  }

  const title = event.texts?.naslov || event.naziv;
  const intro = introOpen && (
    <IntroOverlay
      event={event}
      theme={theme}
      onClose={() => setIntroOpen(false)}
    />
  );

  if (registration === 'closed') {
    return (
      <>
        {intro}
        <MessageScreen theme={event.theme} icon={Lock} title="Prijave su zatvorene">
          <p className="text-lg font-semibold">{title}</p>
          <p>
            {event.closesAt ? `Rok za prijavu istekao je ${formatDateTime(event.closesAt)}. ` : ''}
            Ako si već prijavio tim, svoju prijavu i dalje možeš otvoriti preko linka koji si dobio nakon prijave.
          </p>
          <Footer event={event} organization={data.organization} />
        </MessageScreen>
      </>
    );
  }

  if (registration === 'upcoming') {
    const opensAtMs = Date.parse(event.opensAt);
    return (
      <>
        {intro}
        <ThemedPage theme={event.theme} center>
          <main className="t-card w-full max-w-3xl p-5 text-center sm:p-10">
            <CalendarClock className="mx-auto mb-4 h-12 w-12" aria-hidden="true" />
            <h1 className="text-3xl font-extrabold leading-tight break-words md:text-5xl">{title}</h1>
            {event.texts?.podnaslov && <p className="mt-3 text-lg font-medium break-words">{event.texts.podnaslov}</p>}

            <p className="mt-8 mb-4 text-lg font-semibold">Prijave se otvaraju za</p>
            <Countdown targetMs={opensAtMs} clockOffset={data.clockOffset} onZero={handleCountdownZero} />
            <p className="mt-4">
              Otvaranje: <strong>{formatDateTime(event.opensAt)}</strong>
            </p>
            <p className="t-muted mt-2 text-sm">
              Ostavi stranicu otvorenom: forma za prijavu pojavit će se sama, bez osvježavanja.
            </p>

            {days.some((d) => d.sports?.length) && (
              <section className="mt-8 text-left" aria-labelledby="preview-title">
                <h2 id="preview-title" className="mb-3 text-xl font-bold">
                  Što se igra
                </h2>
                <div className="grid gap-4 sm:grid-cols-2">
                  {days.map((d) => (
                    <div key={d.id} className="rounded-xl border-2 border-t-btn-border p-4">
                      <h3 className="mb-2 font-bold break-words">{dayLabel(d)}</h3>
                      <ul className="m-0 list-none space-y-1 p-0 text-sm">
                        {(d.sports || []).map((s) => (
                          <li key={s.id} className="flex justify-between gap-3">
                            <span className="min-w-0 break-words">{s.naziv}</span>
                            <span className="t-muted shrink-0">{s.maxTimovi} timova</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </section>
            )}

            <Footer event={event} organization={data.organization} />
          </main>
        </ThemedPage>
      </>
    );
  }

  /* ---------- Prijava u tri koraka ---------- */

  const availability = sport ? sportAvailability(sport, features.waitlist) : null;
  const canGoNext = (currentStep === 1 && day) || (currentStep === 2 && sport && availability.state !== 'full');
  const stepTitles = { 1: 'Korak 1 od 3: odabir dana', 2: 'Korak 2 od 3: odabir sporta', 3: 'Korak 3 od 3: podaci o timu' };

  return (
    <ThemedPage theme={theme}>
      {intro}

      <header className="t-card mb-6 w-full max-w-3xl p-6 text-center sm:mb-8 sm:p-10">
        <h1 className="text-3xl font-extrabold leading-tight break-words md:text-5xl">{title}</h1>
        {event.texts?.podnaslov && <p className="mt-3 text-lg font-medium break-words">{event.texts.podnaslov}</p>}
      </header>

      <main className="t-card w-full max-w-3xl p-5 sm:p-10">
        <StepIndicator step={currentStep} maxStep={maxStep} onStepClick={goToStep} />

        <h2 ref={stepHeading} tabIndex={-1} className="sr-only">
          {stepTitles[currentStep]}
        </h2>

        <form onSubmit={handleSubmit} noValidate className="space-y-6" aria-busy={submitting}>
          {currentStep === 1 &&
            (days.length === 0 ? (
              <Notice kind="info">Organizator još nije objavio dane i sportove.</Notice>
            ) : (
              <DaySelect days={days} dayId={dayId} onChange={handleDayChange} />
            ))}

          {currentStep === 2 && <SportSelect day={day} sportId={sportId} onChange={handleSportChange} waitlistEnabled={features.waitlist} />}

          {currentStep === 3 && (
            <>
              <p className="rounded-xl bg-t-overlay p-3 text-sm break-words">
                <strong>{sport.naziv}</strong> · {dayLabel(day)}
                {sport.vrijeme ? ` · ${sport.vrijeme}` : ''}
              </p>
              {availability.state === 'waitlist' && (
                <Notice kind="warn" title="Sport je popunjen">
                  <p>Ova prijava ide na listu čekanja. Mjesto dobivaš ako netko od prijavljenih odustane.</p>
                </Notice>
              )}
              <TeamForm
                form={form}
                onChange={handleFormChange}
                errors={fieldErrors}
                sport={sport}
                showEmail={Boolean(features.email)}
                emailRequired={Boolean(features.email)}
                disabled={submitting}
              />
            </>
          )}

          {formError && (
            <Notice kind={formError.kind} title={formError.title} live>
              <p>
                {formError.text}
                {formError.rateLimited && retryIn > 0 && ` ${formError.exact ? retryHint(retryIn) : retryHint(0)}`}
                {formError.rateLimited && retryIn === 0 && ' Sada možeš pokušati ponovno.'}
              </p>
              {formError.action && (
                <button type="button" className="t-btn" onClick={formError.action.onClick}>
                  {formError.action.label}
                </button>
              )}
            </Notice>
          )}

          <div className="flex flex-wrap justify-between gap-3 pt-2">
            {currentStep > 1 && (
              <button type="button" className="t-btn t-btn-ghost" onClick={() => goToStep(currentStep - 1)} disabled={submitting}>
                Natrag
              </button>
            )}

            {currentStep < 3 && (
              <button type="button" className="t-btn ml-auto" onClick={() => goToStep(currentStep + 1)} disabled={!canGoNext}>
                Dalje
              </button>
            )}

            {currentStep === 3 && (
              <button type="submit" className="t-btn ml-auto" disabled={submitting || retryIn > 0}>
                {submitting
                  ? 'Prijava u tijeku…'
                  : retryIn > 0
                    ? `Pričekaj ${retryIn} s`
                    : availability.state === 'waitlist'
                      ? 'Prijavi tim na listu čekanja'
                      : 'Prijavi tim'}
              </button>
            )}
          </div>
        </form>

        <Footer event={event} organization={data.organization} />
      </main>

      {submitting && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-t-bg/90 p-6">
          <Spinner label="Prijava u tijeku, molimo pričekajte…" />
        </div>
      )}
    </ThemedPage>
  );
}
