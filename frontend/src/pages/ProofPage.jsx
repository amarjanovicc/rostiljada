import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Ban, CheckCircle2, Clock, SearchX, UserCheck, WifiOff } from 'lucide-react';

import { publicApi } from '../lib/api';
import { errorMessage } from '../lib/errors';
import { formatDateTime } from '../lib/format';
import { MessageScreen, Spinner, StatusBadge, ThemedPage } from '../components/ui';
import TeamDetails from '../components/TeamDetails';

const ICONS = { confirmed: CheckCircle2, waitlist: Clock, cancelled: Ban };
const TEXTS = {
  confirmed: 'Tim je prijavljen i ima osigurano mjesto.',
  waitlist: 'Tim je na listi čekanja i još nema osigurano mjesto.',
  cancelled: 'Ova prijava je stornirana i ne vrijedi.',
};

/** Javni dokaz prijave: odredište QR koda. Ne prikazuje kontakt ni email. */
export default function ProofPage() {
  const { qrToken } = useParams();
  const [state, setState] = useState({ status: 'loading', team: null, error: null });

  const load = useCallback(async () => {
    setState({ status: 'loading', team: null, error: null });
    try {
      const data = await publicApi.getProof(qrToken);
      setState({ status: 'ready', team: data.team, error: null });
    } catch (error) {
      setState({ status: 'error', team: null, error });
    }
  }, [qrToken]);

  useEffect(() => {
    load();
  }, [load]);

  const team = state.team;
  useEffect(() => {
    if (team) document.title = `${team.nazivTima} – dokaz prijave`;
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
      <MessageScreen icon={notFound ? SearchX : WifiOff} title={notFound ? 'Prijava nije pronađena' : 'Dokaz se nije učitao'}>
        <p>{notFound ? 'Ovaj QR kod ne odgovara nijednoj prijavi.' : errorMessage(state.error)}</p>
        {!notFound && (
          <button type="button" className="t-btn" onClick={load}>
            Pokušaj ponovno
          </button>
        )}
      </MessageScreen>
    );
  }

  const Icon = ICONS[team.status] || CheckCircle2;

  return (
    <ThemedPage theme={team.event?.theme} center>
      <main className="t-card w-full max-w-xl p-5 sm:p-10">
        <div className="text-center">
          <p className="t-muted text-sm font-semibold uppercase tracking-wide">Dokaz prijave</p>
          {team.event?.naziv && <p className="mt-1 break-words">{team.event.naziv}</p>}
          <Icon className="mx-auto mt-4 mb-3 h-16 w-16" aria-hidden="true" />
          <h1 className="text-3xl font-extrabold leading-tight break-words sm:text-4xl">{team.nazivTima}</h1>
          <p className="mt-3">
            <StatusBadge status={team.status} waitlistPosition={team.waitlistPosition} />
          </p>
          <p className="mt-3">{TEXTS[team.status]}</p>
        </div>

        {team.status === 'confirmed' && team.event?.features?.checkIn === true && (
          <div
            className={`mt-6 flex items-center justify-center gap-3 rounded-xl border-2 p-4 text-center font-semibold ${
              team.checkedInAt ? 'border-green-300 bg-green-50 text-green-900' : 'border-t-btn-border'
            }`}
          >
            <UserCheck className="h-6 w-6 shrink-0" aria-hidden="true" />
            <span>{team.checkedInAt ? `Dolazak evidentiran: ${formatDateTime(team.checkedInAt)}` : 'Dolazak još nije evidentiran'}</span>
          </div>
        )}

        <section className="mt-8" aria-label="Podaci o timu">
          <TeamDetails team={team} />
        </section>

        {team.organization?.naziv && <p className="t-muted mt-8 text-center text-sm break-words">{team.organization.naziv}</p>}
      </main>
    </ThemedPage>
  );
}
