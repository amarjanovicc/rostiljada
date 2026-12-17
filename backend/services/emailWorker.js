const config = require('../config');
const { EmailJob, Team, Sport, Day, Event, Organization } = require('../models');

const RESEND_URL = 'https://api.resend.com/emails';
const STALE_SENDING_MS = 5 * 60 * 1000;

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const SUBJECTS = {
  confirmed: 'Prijava je potvrđena',
  waitlist: 'Na listi ste čekanja',
  promoted: 'Dobili ste mjesto',
  cancelled: 'Prijava je stornirana',
};
const STATUS_TEXT = {
  confirmed: 'Prijava je potvrđena.',
  waitlist: 'Sport je popunjen pa je tim na listi čekanja. Javit ćemo vam ako se oslobodi mjesto.',
  promoted: 'Oslobodilo se mjesto: tim je s liste čekanja prebačen među potvrđene prijave.',
  cancelled: 'Prijava je stornirana.',
};

function formatDate(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('hr-HR', { day: 'numeric', month: 'numeric', year: 'numeric', timeZone: 'Europe/Zagreb' }).format(new Date(date));
}

/** Sastavlja email: naziv tima, sport, dan, status, link na dokaz prijave i tajni link za odustajanje. */
function buildEmail(job, { team, sport, day, event, org }, publicUrl) {
  const base = String(publicUrl || '').replace(/\/+$/, '');
  const proofUrl = `${base}/${org.slug}/p/${team.qrToken}`;
  const manageUrl = `${base}/${org.slug}/prijava/${team.manageToken}`;
  const dayText = [day.naziv, formatDate(day.datum)].filter(Boolean).join(', ');
  const sportText = [sport.naziv, sport.vrijeme, sport.lokacija].filter(Boolean).join(', ');
  const cancelled = job.type === 'cancelled';

  const lines = [
    `${event.naziv}`,
    '',
    STATUS_TEXT[job.type],
    '',
    `Tim: ${team.nazivTima}`,
    `Sport: ${sportText}`,
    `Dan: ${dayText}`,
    '',
    `Dokaz prijave (QR kod): ${proofUrl}`,
  ];
  if (!cancelled) lines.push(`Pregled prijave i odustajanje (ne dijelite ovaj link): ${manageUrl}`);

  const html = [
    `<h2>${escapeHtml(event.naziv)}</h2>`,
    `<p>${escapeHtml(STATUS_TEXT[job.type])}</p>`,
    '<p>',
    `Tim: <strong>${escapeHtml(team.nazivTima)}</strong><br>`,
    `Sport: ${escapeHtml(sportText)}<br>`,
    `Dan: ${escapeHtml(dayText)}`,
    '</p>',
    `<p><a href="${escapeHtml(proofUrl)}">Dokaz prijave (QR kod)</a></p>`,
    cancelled ? '' : `<p><a href="${escapeHtml(manageUrl)}">Pregled prijave i odustajanje</a> (ne dijelite ovaj link)</p>`,
  ].join('\n');

  // Naslov je zaglavlje: bez znakova za novi red i drugih kontrolnih znakova iz korisničkog unosa.
  const subject = `${SUBJECTS[job.type]}: ${team.nazivTima} (${event.naziv})`.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').slice(0, 200);
  return { to: job.to, subject, text: lines.join('\n'), html, manageToken: team.manageToken };
}

async function loadContext(job) {
  const team = await Team.findById(job.team).lean();
  if (!team) return null;
  const [sport, day, event] = await Promise.all([
    Sport.findById(team.sport).lean(),
    Day.findById(team.day).lean(),
    Event.findById(team.event).lean(),
  ]);
  const org = event ? await Organization.findById(event.organization).lean() : null;
  return sport && day && event && org ? { team, sport, day, event, org } : null;
}

/**
 * Radnik u istom procesu (docs/API.md, 7). Uzima poslove jedan po jedan (atomski pending -> sending),
 * šalje ih preko Resend HTTP API-ja i ograničava brzinu slanja.
 */
function createEmailWorker(options = {}) {
  const opts = {
    apiKey: process.env.RESEND_API_KEY || '',
    from: process.env.EMAIL_FROM || '',
    publicUrl: process.env.PUBLIC_URL || '',
    fetchImpl: globalThis.fetch,
    log: console.log,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    redactTokens: process.env.NODE_ENV === 'production',
    ...config.email,
    ...options,
  };
  let timer = null;
  let running = null;
  let stopped = false;

  async function send(job, email) {
    if (!opts.apiKey) {
      // Bez ključa se ništa ne šalje: sadržaj ide u log, a posao se označava kao poslan.
      // U produkciji se tajni token (link za odustajanje) ne zapisuje u log.
      const text = opts.redactTokens ? email.text.split(email.manageToken).join('<manageToken>') : email.text;
      opts.log(`[email] (nije poslan, nema RESEND_API_KEY) ${email.to}: ${email.subject}\n${text}`);
      return;
    }
    if (!opts.from) throw new Error('EMAIL_FROM nije postavljen');
    const res = await opts.fetchImpl(RESEND_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${opts.apiKey}`,
        'Content-Type': 'application/json',
        // Ponovljeni pokušaj istog posla ne smije poslati dva emaila.
        'Idempotency-Key': `email-job-${job._id}`,
      },
      body: JSON.stringify({ from: opts.from, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Resend ${res.status}: ${body.slice(0, 300)}`);
    }
  }

  async function fail(job, err) {
    const attempts = job.attempts + 1;
    const failed = attempts >= opts.maxAttempts;
    await EmailJob.updateOne(
      { _id: job._id },
      {
        $set: {
          status: failed ? 'failed' : 'pending',
          attempts,
          lastError: String((err && err.message) || err).slice(0, 1000),
          // Eksponencijalna odgoda: 1x, 2x, 4x, 8x osnovnog razmaka.
          nextAttemptAt: new Date(Date.now() + opts.baseDelayMs * 2 ** (attempts - 1)),
        },
      }
    );
  }

  /** Obrađuje jedan posao. Vraća false ako trenutno nema posla. */
  async function processOne() {
    const job = await EmailJob.findOneAndUpdate(
      { status: 'pending', nextAttemptAt: { $lte: new Date() } },
      { $set: { status: 'sending' } },
      { sort: { nextAttemptAt: 1 }, new: true }
    ).lean();
    if (!job) return false;
    try {
      const context = await loadContext(job);
      if (!context) {
        await EmailJob.updateOne({ _id: job._id }, { $set: { status: 'failed', lastError: 'Tim više ne postoji' } });
        return true;
      }
      await send(job, buildEmail(job, context, opts.publicUrl));
      await EmailJob.updateOne({ _id: job._id }, { $set: { status: 'sent', sentAt: new Date() }, $unset: { lastError: '' } });
    } catch (err) {
      await fail(job, err);
    }
    return true;
  }

  /** Jedan prolaz: šalje dospjele poslove, najviše `ratePerSecond` u sekundi, do isteka intervala. */
  async function tick() {
    // Poslovi koji su ostali u 'sending' (npr. proces je pao usred slanja) vraćaju se u red.
    await EmailJob.updateMany(
      { status: 'sending', updatedAt: { $lt: new Date(Date.now() - STALE_SENDING_MS) } },
      { $set: { status: 'pending' } }
    );
    const gap = 1000 / opts.ratePerSecond;
    const budget = Math.max(1, Math.floor((opts.intervalMs / 1000) * opts.ratePerSecond));
    let processed = 0;
    while (!stopped && processed < budget) {
      const started = Date.now();
      if (!(await processOne())) break;
      processed += 1;
      const wait = gap - (Date.now() - started);
      if (wait > 0 && processed < budget) await opts.sleep(wait);
    }
    return processed;
  }

  function schedule() {
    if (stopped) return;
    timer = setTimeout(() => {
      running = tick()
        .catch((err) => console.error('[email] greška radnika:', err))
        .finally(() => {
          running = null;
          schedule();
        });
    }, opts.intervalMs);
    timer.unref();
  }

  return {
    tick,
    processOne,
    start() {
      stopped = false;
      if (!opts.apiKey) opts.log('[email] RESEND_API_KEY nije postavljen: emailovi se samo zapisuju u log.');
      else if (!opts.from) console.error('[email] EMAIL_FROM nije postavljen: slanje emailova neće uspjeti.');
      schedule();
    },
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (running) await running;
    },
  };
}

module.exports = { createEmailWorker, buildEmail };
