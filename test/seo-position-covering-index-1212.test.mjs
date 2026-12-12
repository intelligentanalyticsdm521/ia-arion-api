import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function extractFunction(source, name) {
  const declaration = new RegExp(
    `(?:async\\s+)?function\\s+${name}\\s*\\(|(?:const|let|var)\\s+${name}\\s*=`,
  );
  const match = declaration.exec(source);
  assert.ok(match, `could not find ${name} in rankRead.js`);

  const start = match.index;
  const end = source.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `unterminated body for ${name}`);
  return source.slice(start, end + 2);
}

test('SEO position covering index covers rankRead query columns', async () => {
  const [migration, rankRead] = await Promise.all([
    readFile(path.join(repoRoot, 'db/migrations/189_seo_position_covering_index.sql'), 'utf8'),
    readFile(path.join(repoRoot, 'lib/seoOwn/rankRead.js'), 'utf8'),
  ]);

  assert.match(migration, /IF\s+NOT\s+EXISTS/i, 'migration must be idempotent');
  assert.match(migration, /IX_seo_position_site_day_cover/);
  assert.match(migration, /ONLINE\s*=\s*ON/i);

  const keysMatch = migration.match(
    /ON\s+arion\.seo_position\s*\(([^)]+)\)/i,
  );
  assert.ok(keysMatch, 'index keys must be declared');
  const keys = keysMatch[1].split(',').map((column) => column.trim().toLowerCase());
  assert.deepEqual(keys, ['site_id', 'checked_for']);

  const includeMatch = migration.match(/INCLUDE\s*\(([^)]+)\)/i);
  assert.ok(includeMatch, 'index INCLUDE list must be declared');
  const included = new Set(
    includeMatch[1].split(',').map((column) => column.trim().toLowerCase()),
  );
  const covered = new Set([...keys, ...included]);

  for (const name of ['readOwnBlocks', 'readRankRowsSince', 'readCompetitorMoves']) {
    const source = extractFunction(rankRead, name);
    const references = new Set(
      [...source.matchAll(/\bp\.([a-z_][a-z0-9_]*)\b/gi)]
        .map((match) => match[1].toLowerCase()),
    );
    assert.ok(references.size > 0, `${name} should reference arion.seo_position p columns`);
    for (const column of references) {
      assert.ok(covered.has(column), `${name} references uncovered p.${column}`);
    }
  }
});
