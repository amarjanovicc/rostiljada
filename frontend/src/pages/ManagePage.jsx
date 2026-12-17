import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import { Ban, CheckCircle2, Clock, Copy, SearchX, WifiOff } from 'lucide-react';

import { publicApi } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { MessageScreen, Notice, Spinner, StatusBadge, ThemedPage } from '../components/ui';
import TeamDetails from '../components/TeamDetails';

const HEADINGS = {
  confirmed: { Icon: CheckCircle2, fresh: 'Prijava uspješna!', title: 'Prijava je potvrđena', text: 'Tim je prijavljen i ima osigurano mjesto.' },
  waitlist: { Icon: Clock, fresh: 'Tim je na listi čekanja', title: 'Tim je na listi čekanja', text: 'Sport je popunjen. Mjesto dobivate ako netko od prijavljenih odustane.' },
  cancelled: { Icon: Ban, fresh: 'Prijava je stornirana', title: 'Prijava je stornirana', text: 'Ova prijava više ne vrijedi.' },
};

/** Tajna stranica tima: status, QR kod i odustajanje. Sve se učitava iz tokena u adresi. */
export default function ManagePage() {
  const { orgSlug, manageToken } = useParams();
  const location = useLocation();
  // Odmah nakon prijave podaci stižu kroz navigaciju, pa se potvrda vidi bez čekanja.
  const initial = location.state?.team?.manageToken === manageToken ? location.state : null;

  const [state, setState] = useState({ status: initial ? 'ready' : 'loading', data: initial, error: null });
  const [confirming, setConfirming] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState(null);
  const [justCancelled, setJustCancelled] = useState(false);
  const [copied, setCopied] = useState('');
  const cancellingRef = useRef(false);
  const confirmRef = useRef(null);
  const fresh = Boolean(initial?.fresh);

  const load = useCallback(async () => {
    try {
      const data = await publicApi.getManage(manageToken);
      setState({ status: 'ready', data, error: null });
    } catch (error) {
      // Ako se potvrda već prikazuje, prolazna greška je ne smije sakriti.
      setState((prev) => (prev.data && error.code !== 'not_found' ? prev : { status: 'error', data: null, error }));
    }
  }, [manageToken]);

  useEffect(() => {
    load();
    const onVisible = () => {
      if (document.visibilityState === 'visible' && !cancellingRef.current) load();
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
  }, [confirming]);

  const team = state.data?.team;
  useEffect(() => {
    if (team) document.title = `${team.nazivTima} – prijava`;
  }, [team]);

  if (state.status === 'loading') {
    return (
      <ThemedPage center>
        <Spinner />
      </ThemedPage>
    );
  }

  if (state.status === 'error') {
    const notFound = state.error?.code === 'not_found';
    return (
      <MessageScreen icon={notFound ? SearchX : WifiOff} title={notFound ? 'Prijava nije pronađena' : 'Prijava se nije učitala'}>
        <p>{notFound ? 'Link nije ispravan ili je prijava trajno obrisana. Provjeri jesi li kopirao cijeli link.' : errorMessage(state.error)}</p>
        {!notFound && (
          <button type="button" className="t-btn" onClick={() => { setState({ status: 'loading', data: null, error: null }); load(); }}>
            Pokušaj ponovno
          </button>
        )}
        <p>
          <Link to={`/${orgSlug}`} className="inline-flex min-h-11 items-center underline">
            Natrag na prijave
          </Link>
        </p>
      </MessageScreen>
    );
  }

  const { event, organization, canCancel } = state.data;
  const slug = organization?.slug || orgSlug;
  const proofUrl = `${window.location.origin}/${slug}/p/${team.qrToken}`;
  const heading = HEADINGS[team.status] || HEADINGS.confirmed;
  const { Icon } = heading;
  const cancelled = team.status === 'cancelled';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied('ok');
    } catch {
      setCopied('fail');
    }
  };

  const doCancel = async () => {
    if (cancellingRef.current) return;
    cancellingRef.current = true;
    setCancelling(true);
    setCancelError(null);
    try {
      const res = await publicApi.cancel(manageToken);
      setState((prev) => ({
        status: 'ready',
        error: null,
        data: { ...prev.data, ...res, team: { ...prev.data.team, ...res.team, status: 'cancelled' }, canCancel: false },
      }));
      setConfirming(false);
      setJustCancelled(true);
    } catch (err) {
      setCancelError(
        errorMessage(err, {
          conflict: 'Tim je već označen kao pristigao, pa odustajanje više nije moguće. Javi se organizatoru.',
          not_found: 'Prijava više ne postoji.',
          network: 'Nema veze sa serverom. Odustajanje nije poslano, pokušaj ponovno.',
        }),
      );
      if (err.code === 'conflict') load();
    } finally {
      cancellingRef.current = false;
      setCancelling(false);
    }
  };

  return (
    <ThemedPage theme={event?.theme} center>
      <main className="t-card w-full max-w-xl p-5 sm:p-10">
        <div className="text-center">
          <Icon className="mx-auto mb-3 h-16 w-16" aria-hidden="true" />
          <h1 className="text-3xl font-extrabold leading-tight break-words sm:text-4xl">{fresh && !justCancelled ? heading.fresh : heading.title}</h1>
          {event?.naziv && <p className="t-muted mt-2 break-words">{event.naziv}</p>}
          <p className="mt-4 text-2xl font-bold break-words">{team.nazivTima}</p>
          <p className="mt-3">
            <StatusBadge status={team.status} waitlistPosition={team.waitlistPosition} />
          </p>
          <p className="mt-3">{heading.text}</p>
          {team.status === 'waitlist' && team.waitlistPosition && (
            <p className="mt-1 font-semibold">Pozicija na listi čekanja: {team.waitlistPosition}.</p>
          )}
          {team.checkedInAt && <p className="mt-1 font-semibold">Dolazak evidentiran: {formatDateTime(team.checkedInAt)}</p>}
        </div>

        {justCancelled && (
          <Notice kind="success" live className="mt-6">
            <p>Prijava je stornirana. Mjesto je oslobođeno za sljedeći tim.</p>
          </Notice>
        )}

        {!cancelled && (
          <section className="mt-8 text-center" aria-labelledby="qr-title">
            <h2 id="qr-title" className="text-xl font-bold">
              QR kod prijave
            </h2>
            <p className="t-muted mt-1 text-sm">Pokaži ga organizatoru na dan natjecanja kao dokaz prijave.</p>
            <div className="mx-auto mt-4 w-fit rounded-2xl bg-white p-4 shadow-md">
              <QRCodeSVG value={proofUrl} size={208} level="M" marginSize={0} title={`QR kod prijave tima ${team.nazivTima}`} />
            </div>
            <a href={proofUrl} className="mt-2 inline-flex min-h-11 items-center text-sm underline">
              Otvori dokaz prijave
            </a>
          </section>
        )}

        {!cancelled && (
          <Notice kind="warn" title="Spremi ovaj link" className="mt-6">
            <p>
              Ova stranica je jedini način da kasnije vidiš QR kod ili odustaneš od prijave. Spremi je u oznake ili kopiraj
              link. Ne dijeli ga: tko ima link, može stornirati prijavu.
            </p>
            {team.email && <p>Link stiže i na {team.email} (email može kasniti nekoliko minuta).</p>}
            <button type="button" onClick={copyLink} className="inline-flex min-h-11 items-center gap-2 rounded-lg border-2 border-amber-700 bg-white px-4 font-semibold text-amber-900">
              <Copy className="h-4 w-4" aria-hidden="true" />
              Kopiraj link
            </button>
            <p role="status" className="font-semibold">
              {copied === 'ok' && 'Link je kopiran.'}
              {copied === 'fail' && 'Kopiranje nije uspjelo: kopiraj adresu iz adresne trake preglednika.'}
            </p>
          </Notice>
        )}

        <section className="mt-8" aria-labelledby="details-title">
          <h2 id="details-title" className="mb-4 text-xl font-bold">
            Podaci o prijavi
          </h2>
          <TeamDetails team={team} />
        </section>

        {cancelError && (
          <Notice kind="error" className="mt-6">
            <p>{cancelError}</p>
          </Notice>
        )}

        {canCancel && !cancelled && !confirming && (
          <div className="mt-8 text-center">
            <button type="button" className="t-btn t-btn-ghost" onClick={() => { setCancelError(null); setConfirming(true); }}>
              Odustani od prijave
            </button>
          </div>
        )}

        {canCancel && !cancelled && confirming && (
          <div role="alertdialog" aria-labelledby="cancel-title" aria-describedby="cancel-text" className="mt-8 rounded-xl border-2 border-red-300 bg-red-50 p-4 text-red-900">
            <h2 id="cancel-title" className="text-lg font-bold">
              Odustati od prijave?
            </h2>
            <p id="cancel-text" className="mt-2 text-sm">
              Tim „{team.nazivTima}” bit će odjavljen sa sporta {team.sport?.naziv}
              {team.status === 'confirmed' ? ', a mjesto prelazi sljedećem timu s liste čekanja' : ''}. Ovo se ne može poništiti.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <button type="button" onClick={doCancel} disabled={cancelling} className="inline-flex min-h-11 items-center rounded-lg bg-red-700 px-4 font-semibold text-white disabled:opacity-60">
                {cancelling ? 'Storniranje…' : 'Da, odustani'}
              </button>
              <button ref={confirmRef} type="button" onClick={() => setConfirming(false)} disabled={cancelling} className="inline-flex min-h-11 items-center rounded-lg border-2 border-red-700 bg-white px-4 font-semibold text-red-900 disabled:opacity-60">
                Ne, zadrži prijavu
              </button>
            </div>
          </div>
        )}

        {!canCancel && !cancelled && team.checkedInAt && (
          <p className="t-muted mt-8 text-center text-sm">Tim je označen kao pristigao, pa odustajanje više nije moguće.</p>
        )}

        <p className="mt-8 text-center">
          <Link to={`/${slug}`} className="inline-flex min-h-11 items-center underline">
            {cancelled ? 'Natrag na prijave' : 'Prijavi još jedan tim'}
          </Link>
        </p>
      </main>
    </ThemedPage>
  );
}
