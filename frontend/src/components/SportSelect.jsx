import Dropdown from './Dropdown';
import { Notice } from './ui';
import { plural } from '../lib/format';
import { sportAvailability } from '../lib/sport';

function membersText(sport) {
  const min = sport.minClanovi ?? 1;
  const max = sport.maxClanovi;
  return min === max ? `${max}` : `${min}–${max}`;
}

export default function SportSelect({ day, sportId, onChange, waitlistEnabled }) {
  const sports = day.sports || [];
  const sport = sports.find((s) => s.id === sportId) || null;

  const options = sports.map((s) => {
    const a = sportAvailability(s, waitlistEnabled);
    const hint = a.state === 'free' ? `Slobodno: ${a.free}` : a.state === 'waitlist' ? 'Lista čekanja' : 'Popunjeno';
    return { value: s.id, label: s.naziv, hint, disabled: a.state === 'full' };
  });

  const availability = sport ? sportAvailability(sport, waitlistEnabled) : null;
  const waiting = sport?.waitlistCount ?? 0;

  return (
    <div>
      {sports.length === 0 ? (
        <Notice kind="info">Za odabrani dan trenutno nema sportova.</Notice>
      ) : (
        <Dropdown label="Odaberi sport:" placeholder="Odaberi sport" options={options} value={sportId} onChange={onChange} />
      )}

      {sport && (
        <div className="mt-4 space-y-3 rounded-xl border-2 border-t-btn-border bg-t-overlay p-4 text-sm">
          <dl className="space-y-1">
            {sport.voditelj && <Row term="Voditelj" value={sport.voditelj} />}
            {sport.lokacija && <Row term="Lokacija" value={sport.lokacija} />}
            {sport.vrijeme && <Row term="Vrijeme" value={sport.vrijeme} />}
            <Row term="Članova po timu" value={membersText(sport)} />
            <Row term="Prijavljeno timova" value={`${sport.confirmedCount ?? 0} / ${sport.maxTimovi}`} />
            {sport.opis && <Row term="Opis" value={sport.opis} />}
          </dl>

          {availability.state === 'waitlist' && (
            <Notice kind="warn" title="Sport je popunjen">
              <p>
                Prijavom tim ulazi na listu čekanja
                {waiting > 0 && ` (trenutno ${waiting} ${plural(waiting, 'tim čeka', 'tima čekaju', 'timova čeka')})`}. Ako
                netko odustane, mjesto dobiva prvi tim s liste.
              </p>
            </Notice>
          )}
          {availability.state === 'full' && (
            <Notice kind="error" live={false} title="Sport je popunjen">
              <p>Prijave za ovaj sport više nisu moguće. Odaberi drugi sport.</p>
            </Notice>
          )}
        </div>
      )}
    </div>
  );
}

function Row({ term, value }) {
  return (
    <div className="break-words">
      <dt className="inline font-bold">{term}: </dt>
      <dd className="inline">{value}</dd>
    </div>
  );
}
