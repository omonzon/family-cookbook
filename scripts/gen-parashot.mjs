// Generates src/occasions/parashot.json: every Shabbat from 2026 to 2036 → the Hebrew name of its
// weekly Torah portion, Israel reading schedule. Shabbatot with no regular portion (a festival or
// Chol HaMoed) are left out; the app names those itself (src/occasions/shabbat.ts).
//   node scripts/gen-parashot.mjs
// @hebcal/core is GPL, so it is a devDependency used only here, at build time; the app ships the
// generated table (plain data), never the library.
import { writeFileSync } from 'node:fs';
import { HDate, Locale, Sedra } from '@hebcal/core';

const FIRST_YEAR = 2026;
const LAST_YEAR = 2036;
const OUT = 'src/occasions/parashot.json';
const MAQAF = String.fromCodePoint(0x05be);

const pad = (n) => String(n).padStart(2, '0');
const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const table = {};
const sedras = new Map();
// First Saturday on or after 1 Jan FIRST_YEAR (local dates, noon to dodge DST).
const day = new Date(FIRST_YEAR, 0, 1, 12);
day.setDate(day.getDate() + ((6 - day.getDay() + 7) % 7));
for (; day.getFullYear() <= LAST_YEAR; day.setDate(day.getDate() + 7)) {
  const h = new HDate(day);
  const year = h.getFullYear();
  if (!sedras.has(year)) sedras.set(year, new Sedra(year, true)); // true = Israel
  const s = sedras.get(year).lookup(h);
  if (s.chag) continue;
  table[iso(day)] = s.parsha.map((p) => Locale.gettext(p, 'he-x-NoNikud')).join(MAQAF);
}

writeFileSync(OUT, `${JSON.stringify(table, null, 0).replace(/","/g, '",\n"').replace(/^\{/, '{\n').replace(/\}$/, '\n}')}\n`);
console.log(`wrote ${OUT}: ${Object.keys(table).length} Shabbatot, ${FIRST_YEAR}–${LAST_YEAR}`);
