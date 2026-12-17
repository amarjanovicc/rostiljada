# API ugovor (faza 2)

Ovaj dokument je jedini izvor istine za backend, javni frontend i admin panel. Faza 1 je
isporučila modele (`backend/models/`), migraciju i kostur servera (`backend/api/server.js`,
samo `GET /api/health`). Sve ostale rute iz ovog dokumenta tek treba implementirati.

Stare rute (`/api/login`, `/api/teams/*`) su uklonjene i ne vraćaju se.

## 1. Opća pravila

- Bazni put: `/api`. Tijela zahtjeva i odgovora su JSON (`Content-Type: application/json`), osim CSV exporta.
- ID-evi su MongoDB ObjectId stringovi u polju `id` (ne `_id`). Vremena su ISO 8601 u UTC-u.
- Polja se zovu kao u modelima (hrvatski nazivi: `naziv`, `nazivTima`, `clanovi`, `maxTimovi`...).
- Neispravan ObjectId u putanji daje `404 not_found`, ne 500.
- Nepoznata polja u tijelu se ignoriraju. Polja koja klijent ne smije mijenjati (`confirmedCount`, tokeni, `event`...) se također ignoriraju.

### Oblik greške

```json
{ "error": { "code": "validation", "message": "Poruka za korisnika", "fields": { "nazivTima": "Obavezno polje" } } }
```

`fields` postoji samo kod `validation`. `message` je na hrvatskom i smije se prikazati korisniku.
Interne poruke grešaka (`err.message`) se nikad ne šalju klijentu.

| HTTP | `code` | Kada |
|---|---|---|
| 400 | `bad_request` | Neispravan JSON ili prevelik zahtjev |
| 400 | `validation` | Neispravna polja (s `fields`) |
| 401 | `unauthenticated` | Nema tokena, neispravan ili istekao |
| 401 | `invalid_credentials` | Krivo korisničko ime ili lozinka |
| 403 | `forbidden` | Uloga nema pravo na resurs |
| 403 | `not_open` | Prijave još nisu otvorene (odgovor sadrži `opensAt`) |
| 403 | `closed` | Prijave su zatvorene ili event nije aktivan |
| 403 | `feature_disabled` | Funkcija (npr. check-in) nije uključena za event |
| 404 | `not_found` | Resurs ne postoji ili nije vidljiv ovoj ulozi |
| 409 | `sport_full` | Sport je popunjen, a lista čekanja je isključena |
| 409 | `duplicate_team` | Naziv tima već postoji na tom sportu |
| 409 | `duplicate_contact` | Kontakt već ima prijavu na tom sportu |
| 409 | `conflict` | Ostali sukobi (zauzet slug, već postoji aktivan event, brisanje sporta s prijavama...) |
| 429 | `rate_limited` | Previše zahtjeva (zaglavlje `Retry-After` u sekundama) |
| 500 | `internal` | Neočekivana greška |

## 2. Modeli (sažetak)

Svi modeli imaju `createdAt` i `updatedAt`. Izvor: `backend/models/`.

| Model | Polja |
|---|---|
| `Organization` | `naziv`, `slug` (jedinstven; mala slova, brojke, crtice) |
| `User` | `username` (jedinstven, mala slova), `passwordHash` (bcrypt, nikad u odgovoru), `role`: `superadmin` \| `orgadmin` \| `voditelj`, `organization` (null samo za superadmina), `sports[]` (za voditelja), `aktivan` |
| `Event` | `organization`, `naziv`, `slug` (jedinstven unutar organizacije), `status`: `draft` \| `active` \| `archived`, `opensAt`, `closesAt`, `texts { naslov, podnaslov, intro, footer }`, `theme`, `logoUrl`, `sponsorLogos[{ url, alt }]`, `social { instagram, facebook, youtube, web }`, `contactEmail`, `features { waitlist, checkIn, email }` |
| `Day` | `event`, `naziv` (jedinstven unutar eventa), `datum`, `redoslijed`, `theme` (ako nema, vrijedi tema eventa) |
| `Sport` | `event`, `day`, `naziv` (jedinstven unutar dana), `voditelj`, `vrijeme`, `lokacija`, `opis`, `minClanovi`, `maxClanovi`, `maxTimovi`, `aktivan`, `redoslijed`, `confirmedCount`, `waitlistSeq` |
| `Team` | `event`, `day`, `sport`, `nazivTima`, `odgovornaOsoba`, `email?`, `clanovi[]`, `status`: `confirmed` \| `waitlist` \| `cancelled`, `waitlistSeq`, `manageToken`, `qrToken`, `checkedInAt`, `cancelledAt`, `nazivKey`, `kontaktKey`, `legacyDan?`, `legacySport?` |
| `EmailJob` | `team`, `event`, `type`: `confirmed` \| `waitlist` \| `promoted` \| `cancelled`, `to`, `status`: `pending` \| `sending` \| `sent` \| `failed`, `attempts`, `nextAttemptAt`, `lastError`, `sentAt` |

**Tema** (`theme`), sve vrijednosti su CSS boje, svaki ključ je opcionalan:
`bg`, `bgOverlay`, `cardBg`, `labelColor`, `buttonBg`, `buttonText`, `buttonBorder`,
`stepCompleted`, `stepCurrent`, `stepUpcoming`, `stepTextColor`. Zadane vrijednosti su u
`backend/models/theme.js` (`DEFAULT_THEME`). Frontend ih mapira na CSS varijable.

**Ograničenja u bazi** (jedinstveni indeksi, vrijede i pod paralelnim zahtjevima):

- najviše jedan event sa statusom `active` po organizaciji;
- `(sport, nazivKey)` i `(sport, kontaktKey)` su jedinstveni za prijave koje nisu stornirane;
- `qrToken` i `manageToken` su jedinstveni.

U kolekciji `teams` mogu postojati stari, nemigrirani dokumenti bez polja `event`. Svaki upit
nad timovima mora filtrirati po `event` ili `sport`, pa ih nikad ne vraća.

## 3. Pravila prijave

### 3.1 Kada su prijave otvorene

Prijava se prima samo ako je `event.status === 'active'` i `opensAt <= sada < closesAt`
(`null` znači bez granice) i `sport.aktivan === true`. Provjera se radi na serveru, po
serverskom satu. Klijent za odbrojavanje koristi `serverTime` iz javnog odgovora, ne svoj sat.

### 3.2 Atomsko zauzimanje mjesta

Kapacitet se nikad ne provjerava brojanjem timova. Koristi se brojač na sportu:

```js
const slot = await Sport.claimSlot(sportId);   // jedan upit: provjeri confirmedCount < maxTimovi i povećaj
```

Redoslijed u `POST .../teams`:

1. Validiraj tijelo i prozor prijava (konfiguracija iz keša, vidi 3.5).
2. `claimSlot`. Ako vrati sport: `status = 'confirmed'`.
3. Ako vrati `null`: kad je `features.waitlist` uključen, `status = 'waitlist'` i
   `waitlistSeq = await Sport.nextWaitlistSeq(sportId)`; inače `409 sport_full`.
4. `Team.create(...)`. Ako padne:
   - mjesto zauzeto u koraku 2 obavezno vrati s `Sport.releaseSlot(sportId)`;
   - `Team.duplicateField(err)` vraća `'nazivTima'` (→ `409 duplicate_team`) ili
     `'odgovornaOsoba'` (→ `409 duplicate_contact`).
5. Ako je `features.email` uključen i tim ima `email`, upiši `EmailJob` (`confirmed` ili
   `waitlist`). Email se ne šalje unutar zahtjeva.
6. Odgovori `201`.

Ključeve `nazivKey` i `kontaktKey` postavlja `pre('validate')` hook na `Team` (normalizacija:
bez dijakritike, mala slova, višestruki razmaci spojeni; kontakt bez razmaka). Ne postavljaju
se ručno.

### 3.3 Storniranje i lista čekanja

Storniranje (tim preko `manageToken`, ili admin) je jedan atomski upit koji vraća prethodno stanje:

```js
const before = await Team.findOneAndUpdate(
  { _id, status: { $ne: 'cancelled' } },
  { $set: { status: 'cancelled', cancelledAt: new Date(), waitlistSeq: null }, $unset: Team.CANCEL_UNSET }
);
```

- `before === null`: već je stornirano, odgovor je i dalje uspješan (idempotentno).
- `before.status === 'waitlist'`: ništa dalje.
- `before.status === 'confirmed'`: mjesto se predaje sljedećem s liste čekanja:

```js
const next = await Team.findOneAndUpdate(
  { sport, status: 'waitlist' },
  { $set: { status: 'confirmed', waitlistSeq: null } },
  { sort: { waitlistSeq: 1 }, new: true }
);
if (next) { /* brojač se ne mijenja; EmailJob 'promoted' ako tim ima email */ }
else await Sport.releaseSlot(sport);
```

Stornirane prijave se ne brišu. Trajno brisanje smije samo `orgadmin` i `superadmin`; ako je
tim bio `confirmed`, vrijedi isto pravilo predaje mjesta.

Kad admin poveća `maxTimovi` (ili ponovno aktivira sport), slobodna mjesta se pune s liste
čekanja: u petlji `claimSlot` → promoviraj sljedećeg; ako nema nikoga, `releaseSlot` i stani.
Smanjenje `maxTimovi` ispod `confirmedCount` je dozvoljeno i ne izbacuje nikoga: sport je
samo popunjen dok se broj ne spusti.

`confirmedCount` se mijenja isključivo kroz `claimSlot` / `releaseSlot`. Admin ga ne može upisati.

### 3.4 Validacija tima

| Polje | Pravilo |
|---|---|
| `sportId` | Postoji, pripada aktivnom eventu organizacije, `aktivan` |
| `nazivTima` | String, nakon `trim` 1–80 znakova |
| `odgovornaOsoba` | String, nakon `trim` 1–120 znakova |
| `email` | Opcionalan; ispravan email, do 200 znakova. Obavezan ako je `features.email` uključen |
| `clanovi` | Niz stringova; svaki nakon `trim` 1–80 znakova; broj između `sport.minClanovi` i `sport.maxClanovi` |

`day` i `event` se izvode iz sporta, klijent ih ne šalje.

### 3.5 Opterećenje

Cilj je val od tisuća prijava u minuti na jednom Node procesu.

- Javna konfiguracija (`GET /api/public/:orgSlug`) se servira iz keša u memoriji procesa, s
  istekom od najviše 2 sekunde, i poništava se kod svake admin izmjene eventa, dana ili sporta.
  Popunjenost u tom odgovoru smije kasniti do 2 sekunde; mjerodavan je `claimSlot`.
- Prijava radi najviše tri upisa u bazu (brojač, tim, opcionalno email posao) i nijedan vanjski poziv.
- Ograničenje zahtjeva po IP adresi (u memoriji): prijava tima 10/min, login 5/min po IP adresi
  i korisničkom imenu, odustajanje 20/min. Javni `GET` nema ograničenje. Iza proxyja treba
  postaviti `app.set('trust proxy', 1)`.
- `express.json` je ograničen na 50 kB.

## 4. Autentikacija i uloge

`Authorization: Bearer <JWT>`. Token vrijedi 8 sati, potpisan s `JWT_SECRET` (HS256), sadržaj:
`{ sub: userId, role, org: organizationId | null }`. Kod svakog zahtjeva korisnik se učitava
iz baze: ako ne postoji ili je `aktivan === false`, odgovor je `401 unauthenticated`.

| Uloga | Smije |
|---|---|
| `superadmin` | Sve, u svim organizacijama. Jedini upravlja organizacijama. |
| `orgadmin` | Sve unutar svoje organizacije: eventi, dani, sportovi, izgled, korisnici (`orgadmin` i `voditelj`), prijave, export, check-in. |
| `voditelj` | Čita evente, dane i sportove svoje organizacije. Prijave vidi i uređuje samo za sportove iz `user.sports`: izmjena, storniranje, check-in, export. Ne briše trajno. |

Resurs druge organizacije (ili sport koji voditelju nije dodijeljen) vraća `404 not_found`, ne 403.
Superadmin kod kreiranja resursa navodi organizaciju (`organizationId`); ostalima se uzima iz tokena.

### `POST /api/auth/login` (javno)

Zahtjev: `{ "username": "demo-admin", "password": "..." }`

`200`:

```json
{
  "token": "eyJ...",
  "user": {
    "id": "...", "username": "demo-admin", "role": "orgadmin",
    "organization": { "id": "...", "naziv": "Demo organizacija", "slug": "demo" },
    "sports": []
  }
}
```

Greške: `400 validation`, `401 invalid_credentials` (ista poruka za nepostojećeg korisnika,
krivu lozinku i deaktiviran račun), `429 rate_limited`.

### `GET /api/auth/me` (sve uloge)

`200`: `{ "user": { ...kao gore } }`. Frontend ovim provjerava token pri ulasku u admin.

### `POST /api/auth/password` (sve uloge)

Zahtjev: `{ "currentPassword": "...", "newPassword": "..." }` (nova: najmanje 8 znakova).
`204`. Greške: `400 validation`, `401 invalid_credentials`.

## 5. Javni endpointi

### `GET /api/public/:orgSlug`

Aktivni event organizacije sa svime što javna stranica treba, u jednom pozivu.

`200`:

```json
{
  "serverTime": "2026-05-20T17:59:30.000Z",
  "organization": { "naziv": "Studentski zbor FOI", "slug": "szfoi" },
  "event": {
    "id": "...", "naziv": "Studentska Roštiljada 2026", "slug": "rostiljada-2026",
    "opensAt": "2026-05-20T18:00:00.000Z", "closesAt": "2026-05-25T22:00:00.000Z",
    "registration": "upcoming",
    "texts": { "naslov": "...", "podnaslov": "...", "intro": "...", "footer": "..." },
    "theme": { "bg": "#ffffff", "labelColor": "#d02241", "...": "..." },
    "logoUrl": "https://...", "sponsorLogos": [{ "url": "https://...", "alt": "Sponzor" }],
    "social": { "instagram": "https://...", "facebook": null, "youtube": null, "web": null },
    "contactEmail": "kontakt@primjer.hr",
    "features": { "waitlist": true, "checkIn": false, "email": true }
  },
  "days": [
    {
      "id": "...", "naziv": "Dan 1", "datum": "2026-05-27T00:00:00.000Z",
      "theme": { "bg": "#e6f7ff", "...": "..." },
      "sports": [
        {
          "id": "...", "naziv": "Košarka", "voditelj": "...", "vrijeme": "15:00-17:00h",
          "lokacija": "...", "opis": "...",
          "minClanovi": 3, "maxClanovi": 4, "maxTimovi": 12,
          "confirmedCount": 12, "waitlistCount": 3, "full": true
        }
      ]
    }
  ]
}
```

- `registration`: `upcoming` (prije `opensAt`), `open`, `closed` (nakon `closesAt`).
- `days` i `sports` su poredani po `redoslijed`. Neaktivni sportovi se ne vraćaju.
- `theme` dana je već spojena s temom eventa (dan nadjačava event, event nadjačava `DEFAULT_THEME`),
  pa su u odgovoru uvijek svi ključevi.
- Organizacija postoji, ali nema aktivan event: `200` s `"event": null, "days": []`.
- Greške: `404 not_found` (nepoznat slug).

### `POST /api/public/:orgSlug/teams`

Prijava tima. Pravila: poglavlje 3.

Zahtjev:

```json
{ "sportId": "...", "nazivTima": "Plavi", "odgovornaOsoba": "091 111 2222", "email": "tim@primjer.hr", "clanovi": ["Ana", "Ivo", "Maja"] }
```

`201`:

```json
{
  "team": {
    "id": "...", "status": "confirmed", "waitlistPosition": null,
    "nazivTima": "Plavi", "odgovornaOsoba": "091 111 2222", "email": "tim@primjer.hr", "clanovi": ["Ana", "Ivo", "Maja"],
    "sport": { "id": "...", "naziv": "Košarka", "vrijeme": "...", "lokacija": "..." },
    "day": { "id": "...", "naziv": "Dan 1", "datum": "..." },
    "qrToken": "...", "manageToken": "...", "createdAt": "..."
  }
}
```

- `status` je `confirmed` ili `waitlist`. Kod `waitlist`, `waitlistPosition` je redni broj u
  redu (1 = prvi; broj timova na listi tog sporta s manjim ili jednakim `waitlistSeq`).
- `manageToken` se vraća samo ovdje (i u emailu). Frontend od njega gradi tajni link
  `/{orgSlug}/prijava/{manageToken}`, a QR kod kodira `/{orgSlug}/p/{qrToken}`.
- Greške: `400 validation`, `403 not_open`, `403 closed`, `404 not_found` (organizacija ili sport),
  `409 sport_full`, `409 duplicate_team`, `409 duplicate_contact`, `429 rate_limited`.

### `GET /api/public/teams/:qrToken`

Dokaz prijave (stranica na koju vodi QR kod). Ne otkriva kontakt, email ni `manageToken`.

`200`:

```json
{
  "team": {
    "nazivTima": "Plavi", "clanovi": ["Ana", "Ivo", "Maja"],
    "status": "confirmed", "waitlistPosition": null, "checkedInAt": null,
    "sport": { "naziv": "Košarka", "vrijeme": "...", "lokacija": "..." },
    "day": { "naziv": "Dan 1", "datum": "..." },
    "event": { "naziv": "...", "theme": { "...": "..." } },
    "organization": { "naziv": "...", "slug": "szfoi" }
  }
}
```

Greške: `404 not_found`.

### `GET /api/public/manage/:manageToken`

Stranica tajnog linka. Odgovor kao `POST .../teams` (`team` s `qrToken`, kontaktom i emailom),
uz `event { naziv, theme, closesAt }`, `organization { naziv, slug }` i `canCancel` (false ako je
već stornirano ili je tim već označen kao pristigao). Greške: `404 not_found`.

### `POST /api/public/manage/:manageToken/cancel`

Odustajanje, prema 3.3. Idempotentno. `200`: `{ "team": { ...kao gore, "status": "cancelled" } }`.
Greške: `404 not_found`, `409 conflict` (tim je već označen kao pristigao), `429 rate_limited`.

## 6. Admin endpointi

Svi zahtijevaju token. Stupac "Uloge": S = superadmin, O = orgadmin, V = voditelj.
Liste vraćaju `{ "items": [...] }`; kreiranje vraća `201` s resursom, izmjena `200` s resursom,
brisanje `204`. `PATCH` prima samo polja koja se mijenjaju. Sve greške validacije su `400 validation`.

### Organizacije

| Metoda i put | Uloge | Opis |
|---|---|---|
| `GET /api/admin/organizations` | S | Sve organizacije |
| `POST /api/admin/organizations` | S | `{ naziv, slug }`. `409 conflict` ako je slug zauzet |
| `GET /api/admin/organizations/:id` | S, O (samo svoja) | |
| `PATCH /api/admin/organizations/:id` | S; O samo `naziv` | Promjena `slug`-a mijenja javni link |
| `DELETE /api/admin/organizations/:id` | S | `409 conflict` ako ima evente ili korisnike |

### Korisnici

Resurs: `{ id, username, role, organization: { id, naziv, slug } | null, sports: [sportId], aktivan, createdAt }`.

| Metoda i put | Uloge | Opis |
|---|---|---|
| `GET /api/admin/users?organizationId=` | S, O | O vidi samo svoju organizaciju |
| `POST /api/admin/users` | S, O | `{ username, password, role, organizationId?, sports? }`. O smije kreirati `orgadmin` i `voditelj` u svojoj organizaciji. Lozinka najmanje 8 znakova. `409 conflict` ako je `username` zauzet |
| `PATCH /api/admin/users/:id` | S, O | `{ role?, sports?, aktivan?, password? }`. `sports` moraju pripadati organizaciji korisnika. Korisnik ne može sam sebi promijeniti ulogu ni deaktivirati račun |
| `DELETE /api/admin/users/:id` | S, O | Ne može obrisati sam sebe. O ne može dirati superadmina |

### Eventi

Resurs: sva polja modela `Event`, plus `organization: { id, naziv, slug }` i
`stats { confirmed, waitlist, cancelled, checkedIn }`.

| Metoda i put | Uloge | Opis |
|---|---|---|
| `GET /api/admin/events?organizationId=&status=` | S, O, V | Uključuje arhivirane |
| `POST /api/admin/events` | S, O | `{ naziv, slug, organizationId?, opensAt?, closesAt?, texts?, theme?, logoUrl?, sponsorLogos?, social?, contactEmail?, features? }`. Novi event je uvijek `draft` |
| `GET /api/admin/events/:id` | S, O, V | S ugniježđenim `days[]`, a svaki dan sa `sports[]` (uključujući neaktivne, `confirmedCount`, `waitlistCount`) |
| `PATCH /api/admin/events/:id` | S, O | Sva polja osim `status` i `organization` |
| `POST /api/admin/events/:id/status` | S, O | `{ status }`. `409 conflict` pri aktivaciji ako organizacija već ima aktivan event (prvo treba arhivirati postojeći) |
| `POST /api/admin/events/:id/duplicate` | S, O | `{ naziv, slug }`. Kopira event, dane i sportove kao novi `draft`, bez prijava i s brojačima na nuli |
| `DELETE /api/admin/events/:id` | S, O | Samo `draft` bez prijava, inače `409 conflict` |

### Dani

| Metoda i put | Uloge | Opis |
|---|---|---|
| `POST /api/admin/events/:eventId/days` | S, O | `{ naziv, datum?, redoslijed?, theme? }`. `409 conflict` za dupli naziv |
| `PATCH /api/admin/days/:id` | S, O | `theme: null` vraća na temu eventa |
| `DELETE /api/admin/days/:id` | S, O | `409 conflict` ako dan ima sportove |
| `PUT /api/admin/events/:eventId/days/order` | S, O | `{ ids: [dayId, ...] }` postavlja `redoslijed` |

### Sportovi

| Metoda i put | Uloge | Opis |
|---|---|---|
| `POST /api/admin/days/:dayId/sports` | S, O | `{ naziv, voditelj?, vrijeme?, lokacija?, opis?, minClanovi?, maxClanovi, maxTimovi, aktivan?, redoslijed? }`. `409 conflict` za dupli naziv unutar dana |
| `PATCH /api/admin/sports/:id` | S, O | Ista polja. Povećanje `maxTimovi` ili ponovna aktivacija puni mjesta s liste čekanja (3.3) |
| `DELETE /api/admin/sports/:id` | S, O | `409 conflict` ako sport ima ijednu prijavu (uključujući stornirane); umjesto toga `aktivan: false` |
| `PUT /api/admin/days/:dayId/sports/order` | S, O | `{ ids: [sportId, ...] }` |

### Prijave (timovi)

Resurs: sva polja tima osim `manageToken`, `nazivKey`, `kontaktKey`; uz `sport { id, naziv }`,
`day { id, naziv }` i `waitlistPosition`.

| Metoda i put | Uloge | Opis |
|---|---|---|
| `GET /api/admin/events/:eventId/teams` | S, O, V | Filtri: `dayId`, `sportId`, `status` (zadano: sve osim `cancelled`), `checkedIn=true\|false`, `q` (traži po nazivu, kontaktu i članovima, bez regexa iz korisničkog unosa: escapirati). Stranice: `page` (od 1), `limit` (zadano 100, najviše 500). Odgovor: `{ items, total, page, limit }`. Redoslijed: sport, pa `confirmed` prije `waitlist`, pa vrijeme prijave |
| `GET /api/admin/teams/:id` | S, O, V | |
| `PATCH /api/admin/teams/:id` | S, O, V | `{ nazivTima?, odgovornaOsoba?, email?, clanovi? }`. Ista validacija kao prijava (uključujući min/max članova). Spremati preko `team.save()` da se osvježe ključevi; `409 duplicate_team` / `duplicate_contact` |
| `POST /api/admin/teams/:id/cancel` | S, O, V | Storniranje prema 3.3 |
| `DELETE /api/admin/teams/:id` | S, O | Trajno brisanje, s predajom mjesta ako je bio `confirmed` |
| `GET /api/admin/events/:eventId/teams/export` | S, O, V | Isti filtri kao lista, bez stranica. `text/csv; charset=utf-8` s BOM-om, separator `;`, `Content-Disposition: attachment`. Stupci: Dan; Sport; Status; Naziv tima; Kontakt; Email; Članovi (odvojeni zarezom); Prijavljen; Pristigao. Vrijednosti koje počinju s `=`, `+`, `-` ili `@` dobivaju prefiks `'` |

Voditelj u svim ovim rutama vidi samo timove sportova iz `user.sports`.

### Check-in

Vrijedi samo ako je `event.features.checkIn` uključen, inače `403 feature_disabled`.

| Metoda i put | Uloge | Opis |
|---|---|---|
| `POST /api/admin/check-in` | S, O, V | `{ qrToken }`. Skeniranje QR koda |
| `POST /api/admin/teams/:id/check-in` | S, O, V | Ručno označavanje |
| `DELETE /api/admin/teams/:id/check-in` | S, O, V | Poništavanje (`checkedInAt = null`) |

`200`: `{ "team": { ...resurs }, "alreadyCheckedIn": false }`. Ponovljeno skeniranje vraća
`alreadyCheckedIn: true` i izvorni `checkedInAt`. Greške: `404 not_found` (nepoznat token ili
tim izvan dosega uloge), `409 conflict` (tim nije `confirmed`; poruka kaže je li na listi
čekanja ili storniran).

## 7. Email (Resend)

- Radnik u istom procesu svakih nekoliko sekundi uzima poslove sa `status: 'pending'` i
  `nextAttemptAt <= sada` (atomski prebacuje u `sending`), šalje ih i označava `sent`.
- Neuspjeh: `attempts++`, eksponencijalna odgoda, nakon 5 pokušaja `failed`.
- Brzina slanja se ograničava (zadano 2 emaila u sekundi) da val prijava ne probije limit servisa.
- Bez varijable `RESEND_API_KEY` radnik ne šalje ništa: sadržaj emaila zapisuje u log i označava posao kao `sent`.
- Email sadrži: naziv tima, sport, dan, status, link na dokaz prijave (`qrToken`) i tajni link za odustajanje (`manageToken`).

Nove varijable okruženja za fazu 2: `RESEND_API_KEY`, `EMAIL_FROM`, `PUBLIC_URL` (bazni URL
frontenda za linkove u emailu). Postojeće: vidi `backend/.env.example`.

## 8. Frontend rute (dogovor)

| Put | Sadržaj |
|---|---|
| `/:orgSlug` | Javna prijava: odbrojavanje, odabir dana i sporta, forma |
| `/:orgSlug/prijava/:manageToken` | Potvrda s QR kodom i gumbom za odustajanje |
| `/:orgSlug/p/:qrToken` | Javni dokaz prijave (odredište QR koda) |
| `/login`, `/admin/*` | Prijava i admin panel |
| `/` | Preusmjerava na `/szfoi` (dosadašnja adresa) |

## 9. Lokalni razvoj

```bash
cd backend && cp .env.example .env   # pa upiši lokalni MONGO_URI
npm install
npm run seed      # demo organizacija `demo`, korisnici demo-admin / demo-voditelj
npm run dev
npm test          # koristi privremenu bazu u memoriji, ne MONGO_URI
```

`npm run migrate -- --dry-run` prikazuje što bi migracija stare baze napravila, bez upisa.
