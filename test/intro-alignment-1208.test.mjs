// Brandon on IA Game Lab's live site (8 Dec 2026): "the text for one section is left aligned and others appear to be
// like centered". Services' intro was left and 1200px wide; Why us and the closing banner were centred and narrow.
// Every card band's intro (Services, Why choose us, How it works) is now centred in a narrow column.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { blockToStudioSections, bandsFor, inkTokenFor, idMaker } from '../lib/websiteBuilder/studioAdapter.js';

const ctx = (pageKind) => ({ n: idMaker(pageKind), pageKind, bands: bandsFor('bold', inkTokenFor('#1E5B45')), colors: { primary: '#1E5B45' }, contact: {}, pictures: {}, servicePages: [] });
const blocks = {
  services: { headline: 'What we do', subheadline: 'A line about yourbusiness.', services: [{ title: 'One', description: 'x', icon_name: 'star' }, { title: 'Two', description: 'y', icon_name: 'star' }] },
  why_us: { headline: 'Why us', subheadline: 'Because.', points: [{ title: 'A', description: 'a' }] },
  process: { headline: 'How it works', subheadline: 'Three steps.', steps: [{ title: 'Ask', description: 'a' }] },
};

for (const [kind, block] of Object.entries(blocks)) {
  test(`${kind}: the intro is centred in a narrow column`, () => {
    const secs = blockToStudioSections(kind, block, ctx('home'));
    assert.ok(secs.length >= 2, kind);
    const intro = secs[0];
    assert.equal(intro.width, 'narrow', kind);
    for (const w of intro.columns[0].widgets) assert.equal(w.style?.base?.align, 'center', `${kind} ${w.type}`);
  });
}
