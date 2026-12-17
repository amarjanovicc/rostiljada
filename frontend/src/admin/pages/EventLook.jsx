import { useEffect, useId, useRef, useState } from 'react';
import { Check, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { api } from '../api';
import { useEvent, useSubmit, useToast } from '../context';
import { Button, Card, Checkbox, ErrorBox, IconButton, Notice, SelectField, TextAreaField, TextField } from '../ui';
import { DEFAULT_THEME, THEME_FIELDS, compactTheme, cx, httpsUrl, isStrictColor } from '../util';

const HEX6 = /^#[0-9a-f]{6}$/i;
const HEX3 = /^#[0-9a-f]{3}$/i;

/** Vrijednost za `<input type="color">`, koji prima samo #rrggbb. */
function toPickerValue(value) {
  const v = String(value || '').trim();
  if (HEX6.test(v)) return v.toLowerCase();
  if (HEX3.test(v)) return `#${v[1]}${v[1]}${v[2]}${v[2]}${v[3]}${v[3]}`.toLowerCase();
  return '#000000';
}

// Prazno znači "naslijedi"; upisana vrijednost mora proći strogu provjeru (hex, rgb/rgba, hsl/hsla).
const isCssColor = (value) => !value || isStrictColor(value);
const COLOR_ERROR = 'Dopušteni su hex (#d02241), rgb()/rgba() i hsl()/hsla().';

/**
 * Uređivač boja teme. Prazno polje znači "naslijedi" (od eventa ili zadane teme);
 * naslijeđena vrijednost se vidi kao placeholder i u biraču.
 */
function ThemeEditor({ value, onChange, inherited, inheritLabel, errors = {} }) {
  const baseId = useId();
  return (
    <div className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
      {THEME_FIELDS.map(({ key, label }) => {
        const current = value[key] || '';
        const effective = current || inherited[key];
        const id = `${baseId}-${key}`;
        const invalid = !isCssColor(current);
        const err = errors[key] || (invalid ? COLOR_ERROR : null);
        return (
          <div key={key}>
            <label htmlFor={id} className="mb-1 block text-sm font-medium text-slate-700">
              {label}
            </label>
            <div className="flex items-center gap-2">
              <input
                type="color"
                aria-label={`${label}: birač boje`}
                value={toPickerValue(effective)}
                onChange={(e) => onChange({ ...value, [key]: e.target.value })}
                className="h-10 w-12 shrink-0 cursor-pointer rounded-lg border border-slate-300 bg-white p-1 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-indigo-600"
              />
              <input
                id={id}
                type="text"
                value={current}
                placeholder={`${inherited[key]} (${inheritLabel})`}
                onChange={(e) => onChange({ ...value, [key]: e.target.value })}
                aria-invalid={err ? true : undefined}
                aria-describedby={err ? `${id}-err` : undefined}
                spellCheck={false}
                autoCapitalize="none"
                className={cx(
                  'block w-full min-w-0 rounded-lg border bg-white px-3 py-2 font-mono text-base text-slate-900 placeholder:font-sans placeholder:text-slate-400 focus:outline-2 focus:outline-indigo-600 sm:text-sm',
                  err ? 'border-red-500' : 'border-slate-300'
                )}
              />
              {current ? (
                <IconButton icon={RotateCcw} label={`${label}: vrati na ${inheritLabel}`} onClick={() => onChange({ ...value, [key]: '' })} />
              ) : (
                <span className="size-9 shrink-0" aria-hidden="true" />
              )}
            </div>
            {err ? (
              <p id={`${id}-err`} className="mt-1 text-sm text-red-700">
                {err}
              </p>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

/**
 * Umanjeni prikaz javne stranice s primijenjenim bojama. Boje se ne ugrađuju u CSS tekst:
 * svaka se, tek nakon stroge provjere, postavlja kao CSS varijabla preko `style.setProperty`,
 * a klase ispod samo čitaju te varijable. Neispravna vrijednost pada na zadanu boju.
 */
function Preview({ theme, fallback, texts, logoUrl, dayName, sportName }) {
  const ref = useRef(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    THEME_FIELDS.forEach(({ key }) => {
      const value = String(theme[key] || '').trim();
      el.style.setProperty(`--p-${key}`, isStrictColor(value) ? value : fallback[key]);
    });
  }, [theme, fallback]);

  const steps = [
    { n: 1, label: 'Dan', dot: 'bg-[var(--p-stepCompleted)]', done: true },
    { n: 2, label: 'Sport', dot: 'bg-[var(--p-stepCurrent)]', current: true },
    { n: 3, label: 'Tim', dot: 'bg-[var(--p-stepUpcoming)]' },
  ];
  return (
    <div ref={ref} data-testid="theme-preview" className="overflow-hidden rounded-xl border border-slate-300 bg-[var(--p-bg)]">
      <div className="bg-[color-mix(in_srgb,var(--p-bgOverlay)_60%,transparent)] p-4">
        <div className="mb-3 flex items-center gap-3">
          {logoUrl ? <img src={logoUrl} alt="" referrerPolicy="no-referrer" className="size-10 shrink-0 rounded object-contain" /> : null}
          <div className="min-w-0">
            <p className="break-words text-base font-bold leading-tight text-[color:var(--p-labelColor)]">{texts.naslov || 'Naslov eventa'}</p>
            {texts.podnaslov ? <p className="break-words text-xs text-slate-600">{texts.podnaslov}</p> : null}
          </div>
        </div>

        <div className="rounded-xl bg-[var(--p-cardBg)] p-4 shadow-sm" data-testid="theme-preview-card">
          <ol className="mb-4 flex items-start justify-between gap-2">
            {steps.map((s) => (
              <li key={s.n} className="flex flex-1 flex-col items-center gap-1">
                <span className={cx('flex size-8 items-center justify-center rounded-full text-sm font-bold text-[color:var(--p-stepTextColor)]', s.dot)}>
                  {s.done ? <Check className="size-4" aria-hidden="true" /> : s.n}
                </span>
                <span className={cx('text-xs', s.current ? 'font-bold text-[color:var(--p-stepCurrent)]' : 'text-gray-400')}>{s.label}</span>
              </li>
            ))}
          </ol>
          <p className="mb-1 text-sm font-semibold text-[color:var(--p-labelColor)]">{dayName ? `${dayName}: odaberi sport` : 'Odaberi sport'}</p>
          <div className="mb-3 break-words rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700">{sportName || 'Košarka'}</div>
          <div
            data-testid="theme-preview-button"
            className="rounded-lg border-2 border-[color:var(--p-buttonBorder)] bg-[var(--p-buttonBg)] px-4 py-2 text-center text-sm font-semibold text-[color:var(--p-buttonText)]"
          >
            Dalje
          </div>
        </div>
        {texts.footer ? <p className="mt-3 break-words text-center text-xs text-slate-600">{texts.footer}</p> : null}
      </div>
    </div>
  );
}

const fromEvent = (event) => ({
  naslov: event.texts?.naslov || '',
  podnaslov: event.texts?.podnaslov || '',
  intro: event.texts?.intro || '',
  footer: event.texts?.footer || '',
  logoUrl: event.logoUrl || '',
  sponsorLogos: (event.sponsorLogos || []).map((s) => ({ url: s.url || '', alt: s.alt || '' })),
  instagram: event.social?.instagram || '',
  facebook: event.social?.facebook || '',
  youtube: event.social?.youtube || '',
  web: event.social?.web || '',
  contactEmail: event.contactEmail || '',
  theme: { ...compactTheme(event.theme) },
});

const isUrl = (value) => Boolean(httpsUrl(value));
const URL_ERROR = 'Dopuštene su samo potpune sigurne adrese koje počinju s https:// (http://, javascript: i druge sheme se odbijaju).';

function DayTheme({ day, eventTheme, onPreview, reload }) {
  const toast = useToast();
  const saved = compactTheme(day.theme);
  const savedOn = Object.keys(saved).length > 0;
  const [on, setOn] = useState(savedOn);
  const [theme, setTheme] = useState(saved);
  const { busy, error, fields, submit } = useSubmit();
  const savedKey = JSON.stringify(saved);

  useEffect(() => {
    const next = JSON.parse(savedKey);
    setTheme(next);
    setOn(Object.keys(next).length > 0);
  }, [savedKey]);

  const draft = on ? compactTheme(theme) : {};
  const draftKey = JSON.stringify(draft);
  const dirty = draftKey !== savedKey;
  const invalid = Object.values(draft).some((v) => !isCssColor(v));

  // Pregled prati i nespremljene boje dana.
  useEffect(() => {
    onPreview(day.id, JSON.parse(draftKey));
  }, [day.id, draftKey, onPreview]);

  const save = async () => {
    const hasColors = Object.keys(draft).length > 0;
    const ok = await submit(() => api.updateDay(day.id, { theme: hasColors ? draft : null }));
    if (ok) {
      await reload();
      toast(hasColors ? `Boje dana «${day.naziv}» su spremljene.` : `Dan «${day.naziv}» koristi boje eventa.`);
    }
  };

  return (
    <div className="border-t border-slate-200 pt-4 first:border-t-0 first:pt-0">
      <Checkbox label={`«${day.naziv}» ima vlastite boje`} hint="Isključeno: dan koristi boje eventa." checked={on} onChange={(e) => setOn(e.target.checked)} />
      {on ? (
        <div className="mt-4">
          <ThemeEditor value={theme} onChange={setTheme} inherited={eventTheme} inheritLabel="boja eventa" errors={fields.theme && typeof fields.theme === 'object' ? fields.theme : {}} />
        </div>
      ) : null}
      <ErrorBox error={error} className="mt-3" />
      {dirty ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm" variant="primary" busy={busy} disabled={invalid} onClick={save}>
            Spremi boje dana
          </Button>
          <span className="text-sm text-amber-700">Boje ovog dana nisu spremljene.</span>
        </div>
      ) : null}
    </div>
  );
}

export default function EventLook() {
  const { event, reload } = useEvent();
  const toast = useToast();
  const [form, setForm] = useState(() => fromEvent(event));
  const [local, setLocal] = useState({});
  const [previewOf, setPreviewOf] = useState('event');
  const [dayDrafts, setDayDrafts] = useState({});
  const { busy, error, fields, submit } = useSubmit();
  const days = event.days || [];

  useEffect(() => {
    setForm(fromEvent(event));
  }, [event]);

  const [onDayPreview] = useState(() => (dayId, theme) => setDayDrafts((d) => ({ ...d, [dayId]: theme })));

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const setSponsor = (index, key, value) => setForm((f) => ({ ...f, sponsorLogos: f.sponsorLogos.map((s, i) => (i === index ? { ...s, [key]: value } : s)) }));
  const dirty = JSON.stringify(form) !== JSON.stringify(fromEvent(event));

  // Zadana tema dolazi s API-ja (`defaultTheme`); lokalna kopija vrijedi samo ako polja nema.
  const defaultTheme = event.defaultTheme || DEFAULT_THEME;
  const eventTheme = { ...defaultTheme, ...compactTheme(form.theme) };
  const previewDay = days.find((d) => d.id === previewOf) || null;
  const previewTheme = previewDay ? { ...eventTheme, ...(dayDrafts[previewDay.id] || compactTheme(previewDay.theme)) } : eventTheme;
  const themeErrors = fields.theme && typeof fields.theme === 'object' ? fields.theme : {};

  const onSubmit = async (e) => {
    e.preventDefault();
    const errs = {};
    if (form.logoUrl.trim() && !isUrl(form.logoUrl.trim())) errs.logoUrl = URL_ERROR;
    ['instagram', 'facebook', 'youtube', 'web'].forEach((k) => {
      if (form[k].trim() && !isUrl(form[k].trim())) errs[k] = URL_ERROR;
    });
    if (form.contactEmail.trim() && !/^\S+@\S+\.\S+$/.test(form.contactEmail.trim())) errs.contactEmail = 'Upišite ispravnu email adresu.';
    form.sponsorLogos.forEach((s, i) => {
      if (!isUrl(s.url.trim())) errs[`sponsor-${i}`] = s.url.trim() ? URL_ERROR : 'Upišite adresu slike (https://…) ili uklonite sponzora.';
    });
    if (Object.values(compactTheme(form.theme)).some((v) => !isCssColor(v))) errs.theme = 'Ispravite označene boje.';
    setLocal(errs);
    if (Object.keys(errs).length) return;

    const orNull = (v) => (v.trim() ? v.trim() : null);
    const ok = await submit(() =>
      api.updateEvent(event.id, {
        texts: { naslov: form.naslov.trim(), podnaslov: form.podnaslov.trim(), intro: form.intro.trim(), footer: form.footer.trim() },
        logoUrl: orNull(form.logoUrl),
        sponsorLogos: form.sponsorLogos.map((s) => ({ url: s.url.trim(), alt: s.alt.trim() })),
        social: { instagram: orNull(form.instagram), facebook: orNull(form.facebook), youtube: orNull(form.youtube), web: orNull(form.web) },
        contactEmail: orNull(form.contactEmail),
        // Tema se na serveru zamjenjuje cijela: šalju se sve postavljene boje, a null vraća zadanu temu.
        theme: Object.keys(compactTheme(form.theme)).length > 0 ? compactTheme(form.theme) : null,
      })
    );
    if (ok) {
      await reload();
      toast('Izgled je spremljen.');
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <div className="space-y-6 lg:col-span-3">
        <form onSubmit={onSubmit} noValidate className="space-y-6">
          <ErrorBox error={error} />
          {Object.keys(local).length > 0 ? <ErrorBox error="Ispravite označena polja pa spremite ponovno." /> : null}

          <Card className="space-y-4 p-5">
            <h2 className="text-base font-semibold text-slate-900">Tekstovi</h2>
            <TextField label="Naslov" value={form.naslov} onChange={set('naslov')} error={fields['texts.naslov']} />
            <TextField label="Podnaslov" value={form.podnaslov} onChange={set('podnaslov')} error={fields['texts.podnaslov']} />
            <TextAreaField label="Uvodni tekst" value={form.intro} onChange={set('intro')} rows={4} error={fields['texts.intro']} />
            <TextField label="Tekst u podnožju" value={form.footer} onChange={set('footer')} error={fields['texts.footer']} />
          </Card>

          <Card className="space-y-4 p-5">
            <h2 className="text-base font-semibold text-slate-900">Logo i sponzori</h2>
            <TextField label="Logo (adresa slike)" type="url" inputMode="url" value={form.logoUrl} onChange={set('logoUrl')} error={local.logoUrl || fields.logoUrl} placeholder="https://…" />

            <fieldset>
              <legend className="mb-2 text-sm font-medium text-slate-700">Logotipi sponzora</legend>
              {form.sponsorLogos.length === 0 ? <p className="mb-3 text-sm text-slate-500">Nema dodanih sponzora.</p> : null}
              <ul className="space-y-3">
                {form.sponsorLogos.map((s, i) => (
                  <li key={i} className="rounded-lg border border-slate-200 p-3">
                    <div className="flex items-start gap-3">
                      <div className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded border border-slate-200 bg-slate-50">
                        {isUrl(s.url) ? <img src={httpsUrl(s.url)} alt="" referrerPolicy="no-referrer" className="max-h-full max-w-full object-contain" /> : null}
                      </div>
                      <div className="grid min-w-0 flex-1 gap-3 sm:grid-cols-2">
                        <TextField
                          label={`Sponzor ${i + 1}: adresa slike`}
                          type="url"
                          inputMode="url"
                          value={s.url}
                          onChange={(e) => setSponsor(i, 'url', e.target.value)}
                          error={local[`sponsor-${i}`] || fields[`sponsorLogos.${i}.url`]}
                          placeholder="https://…"
                        />
                        <TextField label={`Sponzor ${i + 1}: opis slike`} value={s.alt} onChange={(e) => setSponsor(i, 'alt', e.target.value)} placeholder="Naziv sponzora" hint="Čitaju ga čitači ekrana." />
                      </div>
                      <IconButton
                        icon={Trash2}
                        tone="danger"
                        label={`Ukloni sponzora ${i + 1}`}
                        onClick={() => setForm((f) => ({ ...f, sponsorLogos: f.sponsorLogos.filter((_, idx) => idx !== i) }))}
                      />
                    </div>
                  </li>
                ))}
              </ul>
              <Button size="sm" icon={Plus} className="mt-3" onClick={() => setForm((f) => ({ ...f, sponsorLogos: [...f.sponsorLogos, { url: '', alt: '' }] }))}>
                Dodaj sponzora
              </Button>
              {fields.sponsorLogos ? <ErrorBox error={fields.sponsorLogos} className="mt-3" /> : null}
            </fieldset>
          </Card>

          <Card className="space-y-4 p-5">
            <h2 className="text-base font-semibold text-slate-900">Kontakt i društvene mreže</h2>
            <TextField label="Kontakt email" type="email" inputMode="email" value={form.contactEmail} onChange={set('contactEmail')} error={local.contactEmail || fields.contactEmail} />
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField label="Instagram" type="url" inputMode="url" value={form.instagram} onChange={set('instagram')} error={local.instagram || fields['social.instagram']} placeholder="https://…" />
              <TextField label="Facebook" type="url" inputMode="url" value={form.facebook} onChange={set('facebook')} error={local.facebook || fields['social.facebook']} placeholder="https://…" />
              <TextField label="YouTube" type="url" inputMode="url" value={form.youtube} onChange={set('youtube')} error={local.youtube || fields['social.youtube']} placeholder="https://…" />
              <TextField label="Web stranica" type="url" inputMode="url" value={form.web} onChange={set('web')} error={local.web || fields['social.web']} placeholder="https://…" />
            </div>
          </Card>

          <Card className="space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Boje eventa</h2>
              <p className="mt-1 text-sm text-slate-500">Prazno polje koristi zadanu boju. Osim birača možete upisati hex, rgb()/rgba() ili hsl()/hsla() vrijednost.</p>
            </div>
            <ThemeEditor value={form.theme} onChange={(theme) => setForm((f) => ({ ...f, theme }))} inherited={defaultTheme} inheritLabel="zadano" errors={themeErrors} />
            {typeof fields.theme === 'string' ? <ErrorBox error={fields.theme} /> : null}
          </Card>

          <div className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t border-slate-200 bg-slate-50/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border sm:bg-white/95">
            <Button type="submit" variant="primary" busy={busy} disabled={!dirty}>
              Spremi izgled
            </Button>
            {dirty ? (
              <>
                <Button onClick={() => setForm(fromEvent(event))} disabled={busy}>
                  Odbaci
                </Button>
                <span className="text-sm text-amber-700">Imate nespremljene promjene.</span>
              </>
            ) : (
              <span className="text-sm text-slate-500">Sve je spremljeno.</span>
            )}
          </div>
        </form>

        <Card className="space-y-4 p-5">
          <div>
            <h2 className="text-base font-semibold text-slate-900">Boje po danima</h2>
            <p className="mt-1 text-sm text-slate-500">Dan može imati vlastite boje (npr. plavi prvi dan, ljubičasti drugi). Boje koje ne postavite preuzimaju se od eventa.</p>
          </div>
          {days.length === 0 ? (
            <Notice tone="slate">Event još nema dana. Dodajte ih na kartici «Dani i sportovi».</Notice>
          ) : (
            days.map((day) => <DayTheme key={day.id} day={day} eventTheme={eventTheme} onPreview={onDayPreview} reload={reload} />)
          )}
        </Card>
      </div>

      <div className="lg:col-span-2">
        <div className="space-y-3 lg:sticky lg:top-6">
          <Card className="space-y-3 p-5">
            <h2 className="text-base font-semibold text-slate-900">Pregled</h2>
            <SelectField label="Prikaži boje za" value={previewOf} onChange={(e) => setPreviewOf(e.target.value)}>
              <option value="event">Event (zadane boje)</option>
              {days.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.naziv}
                </option>
              ))}
            </SelectField>
            <Preview
              theme={previewTheme}
              fallback={defaultTheme}
              texts={{ naslov: form.naslov || event.naziv, podnaslov: form.podnaslov, footer: form.footer }}
              logoUrl={httpsUrl(form.logoUrl) || ''}
              dayName={previewDay?.naziv}
              sportName={(previewDay || days[0])?.sports?.[0]?.naziv}
            />
            <p className="text-sm text-slate-500">Pregled prati i nespremljene promjene. Javna stranica se mijenja tek nakon spremanja.</p>
          </Card>
        </div>
      </div>
    </div>
  );
}
