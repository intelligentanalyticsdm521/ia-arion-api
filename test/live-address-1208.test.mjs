// Brandon, 8 Dec 2026: "is there no view website button anymore so I can quickly view the site?" A free site's
// summary carries liveAddress (<label>.idasites.com) so the Portal's site card can link it; primaryDomain stays
// the owned domain only (SEO pages read it).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../routes/arion.js', import.meta.url), 'utf8');

test('the site summary gives a free site its live address and keeps primaryDomain the owned domain', () => {
  assert.match(src, /primaryDomain: row\.domain \|\| null,/);
  assert.match(src, /liveAddress: row\.domain \|\| \(row\.free_address \? `\$\{row\.free_address\}\.\$\{freeSitesDomain\(\)\}` : null\),/);
  assert.match(src, /^import \{ freeSitesDomain \} from '\.\.\/lib\/freeSites\/rules\.js';/m);
});
