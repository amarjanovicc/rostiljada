import { Plus, X } from 'lucide-react';
import { FieldError } from './ui';
import { LIMITS } from '../lib/validation';

export default function TeamForm({ form, onChange, errors, sport, showEmail, emailRequired, disabled }) {
  const min = sport.minClanovi ?? 1;
  const max = sport.maxClanovi ?? min;
  const count = form.clanovi.length;

  const set = (field) => (e) => onChange({ ...form, [field]: e.target.value });
  const setMember = (i, value) => onChange({ ...form, clanovi: form.clanovi.map((c, n) => (n === i ? value : c)) });
  const addMember = () => count < max && onChange({ ...form, clanovi: [...form.clanovi, ''] });
  const removeMember = (i) => count > min && onChange({ ...form, clanovi: form.clanovi.filter((_, n) => n !== i) });

  const describe = (name) => (errors[name] ? `err-${name}` : undefined);

  return (
    <div className="space-y-6">
      <div>
        <label htmlFor="nazivTima" className="mb-2 block text-lg font-semibold">
          Naziv tima
        </label>
        <input
          id="nazivTima"
          name="nazivTima"
          type="text"
          className="t-input"
          value={form.nazivTima}
          onChange={set('nazivTima')}
          maxLength={LIMITS.nazivTima}
          autoComplete="off"
          required
          disabled={disabled}
          aria-invalid={Boolean(errors.nazivTima)}
          aria-describedby={describe('nazivTima')}
        />
        <FieldError id="err-nazivTima">{errors.nazivTima}</FieldError>
      </div>

      <div>
        <label htmlFor="odgovornaOsoba" className="mb-2 block text-lg font-semibold">
          Kontakt broj odgovorne osobe
        </label>
        <input
          id="odgovornaOsoba"
          name="odgovornaOsoba"
          type="tel"
          className="t-input"
          value={form.odgovornaOsoba}
          onChange={set('odgovornaOsoba')}
          maxLength={LIMITS.odgovornaOsoba}
          autoComplete="tel"
          placeholder="npr. 091 111 2222"
          required
          disabled={disabled}
          aria-invalid={Boolean(errors.odgovornaOsoba)}
          aria-describedby={describe('odgovornaOsoba')}
        />
        <FieldError id="err-odgovornaOsoba">{errors.odgovornaOsoba}</FieldError>
      </div>

      {showEmail && (
        <div>
          <label htmlFor="email" className="mb-2 block text-lg font-semibold">
            Email{!emailRequired && <span className="t-muted text-sm font-normal"> (neobavezno)</span>}
          </label>
          <input
            id="email"
            name="email"
            type="email"
            inputMode="email"
            className="t-input"
            value={form.email}
            onChange={set('email')}
            maxLength={LIMITS.email}
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            required={emailRequired}
            disabled={disabled}
            aria-invalid={Boolean(errors.email)}
            aria-describedby={`hint-email${errors.email ? ' err-email' : ''}`}
          />
          <p id="hint-email" className="t-muted mt-2 text-sm">
            Na ovu adresu stiže potvrda s linkom za pregled i odustajanje.
          </p>
          <FieldError id="err-email">{errors.email}</FieldError>
        </div>
      )}

      <fieldset className="m-0 min-w-0 border-0 p-0" aria-describedby={describe('clanovi')}>
        <legend className="mb-2 block p-0 text-lg font-semibold">
          Članovi tima{' '}
          <span className="t-muted text-sm font-normal">
            ({min === max ? `točno ${min}` : `${min}–${max}`}, upisano {count})
          </span>
        </legend>

        <ul className="m-0 list-none space-y-2 p-0">
          {form.clanovi.map((clan, i) => (
            <li key={i}>
              <div className="flex gap-2">
                <input
                  id={`clan-${i}`}
                  name={`clanovi.${i}`}
                  type="text"
                  className="t-input min-w-0 flex-1"
                  value={clan}
                  onChange={(e) => setMember(i, e.target.value)}
                  maxLength={LIMITS.clan}
                  placeholder={`Član ${i + 1}`}
                  aria-label={`Član ${i + 1}, ime i prezime`}
                  autoComplete="off"
                  required
                  disabled={disabled}
                  aria-invalid={Boolean(errors[`clanovi.${i}`])}
                  aria-describedby={describe(`clanovi.${i}`)}
                />
                {count > min && (
                  <button
                    type="button"
                    onClick={() => removeMember(i)}
                    disabled={disabled}
                    aria-label={`Ukloni člana ${i + 1}`}
                    className="t-btn t-btn-ghost h-12 w-12 shrink-0 p-0"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </div>
              <FieldError id={`err-clanovi.${i}`}>{errors[`clanovi.${i}`]}</FieldError>
            </li>
          ))}
        </ul>

        <FieldError id="err-clanovi">{errors.clanovi}</FieldError>

        {count < max && (
          <button type="button" onClick={addMember} disabled={disabled} className="t-btn t-btn-ghost mt-3 w-full border-dashed text-base">
            <Plus className="h-5 w-5" aria-hidden="true" />
            Dodaj člana
          </button>
        )}
      </fieldset>
    </div>
  );
}
