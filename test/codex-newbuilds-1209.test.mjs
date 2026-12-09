// Codex 9 Dec 2026 (report 2026-12-09-new-builds-r1, pages-save-draft): Publish answered "This website has no host to publish to yet.
// Your service provider sets it up with you." and offered nothing more. The answer now names the next step (the button on
// Website > Pages that asks the service provider). The Portal says it before the press (pagePublish.noHostYet), and keys on the
// first sentence below, so it stays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveTarget, PublishError } from '../lib/sitePublish/publisher.js';

const store = { getTarget: async () => null };

test('no host: the answer keeps its first sentence and names the next step', async () => {
  await assert.rejects(() => resolveTarget({}, { site_id: 'S', publish_mode: 'static' }, 'production', store), (e) => {
    assert.ok(e instanceof PublishError);
    assert.equal(e.code, 'NO_TARGET');
    assert.equal(e.status, 409);
    assert.match(e.message, /^This website has no host to publish to yet\. /);
    assert.match(e.message, /Website > Pages has the button that asks your service provider to set one up/);
    assert.doesNotMatch(e.message, /^[^.]*\. Your service provider sets it up with you\.$/, 'not the old dead end');
    return true;
  });
});
