import { dayLabel } from '../lib/format';

/** Podaci o timu na potvrdi i na dokazu prijave. Kontakt i email se prikazuju samo ako postoje. */
export default function TeamDetails({ team }) {
  const rows = [
    ['Sport', team.sport?.naziv],
    ['Dan', dayLabel(team.day)],
    ['Vrijeme', team.sport?.vrijeme],
    ['Lokacija', team.sport?.lokacija],
    ['Kontakt', team.odgovornaOsoba],
    ['Email', team.email],
  ].filter(([, value]) => value);

  return (
    <dl className="m-0 space-y-3 text-left">
      {rows.map(([term, value]) => (
        <div key={term} className="flex justify-between gap-4 border-b border-t-btn-border pb-3">
          <dt className="shrink-0 font-semibold">{term}</dt>
          <dd className="m-0 min-w-0 text-right break-words">{value}</dd>
        </div>
      ))}
      <div>
        <dt className="font-semibold">Članovi ({team.clanovi?.length || 0})</dt>
        <dd className="m-0">
          <ul className="mt-2 list-inside list-disc space-y-1 pl-0">
            {(team.clanovi || []).map((clan, i) => (
              <li key={i} className="break-words">
                {clan}
              </li>
            ))}
          </ul>
        </dd>
      </div>
    </dl>
  );
}
