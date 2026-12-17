import { Facebook, Globe, Instagram, Youtube } from 'lucide-react';
import { safeEmail, safeUrl } from '../lib/format';

const SOCIAL = [
  { key: 'instagram', label: 'Instagram', Icon: Instagram },
  { key: 'facebook', label: 'Facebook', Icon: Facebook },
  { key: 'youtube', label: 'YouTube', Icon: Youtube },
  { key: 'web', label: 'Web stranica', Icon: Globe },
];

/** Podnožje iz konfiguracije eventa: tekst, društvene mreže, sponzori, kontakt. */
export default function Footer({ event, organization }) {
  const social = SOCIAL.map((s) => ({ ...s, url: safeUrl(event?.social?.[s.key]) })).filter((s) => s.url);
  const sponsors = (event?.sponsorLogos || []).filter((s) => safeUrl(s?.url));
  const text = event?.texts?.footer || (organization?.naziv ? `© ${new Date().getFullYear()} ${organization.naziv}` : '');
  const email = safeEmail(event?.contactEmail);

  if (!text && social.length === 0 && sponsors.length === 0 && !email) return null;

  return (
    <footer className="mt-10 flex flex-col items-center gap-5 border-t-2 border-t-btn-border pt-6">
      <div className="flex w-full flex-col items-center justify-between gap-3 md:flex-row">
        {text && <p className="text-center text-sm whitespace-pre-line break-words md:text-left">{text}</p>}

        {social.length > 0 && (
          <ul className="m-0 flex list-none items-center gap-1 p-0">
            {social.map((item) => (
              <li key={item.key}>
                <a
                  href={item.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  referrerPolicy="no-referrer"
                  aria-label={`${item.label} (otvara se u novoj kartici)`}
                  className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-t-step-next"
                >
                  <item.Icon size={22} aria-hidden="true" />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>

      {sponsors.length > 0 && (
        <ul className="m-0 flex w-full list-none flex-wrap items-center justify-center gap-4 rounded-xl bg-white p-3">
          {sponsors.map((s, i) => (
            <li key={i}>
              <img src={safeUrl(s.url)} alt={s.alt || ''} referrerPolicy="no-referrer" loading="lazy" className="h-12 max-w-32 object-contain md:h-16" />
            </li>
          ))}
        </ul>
      )}

      {email && (
        <a href={`mailto:${email}`} className="flex min-h-11 items-center text-center text-sm underline break-all">
          Korisnička podrška: {email}
        </a>
      )}
    </footer>
  );
}
