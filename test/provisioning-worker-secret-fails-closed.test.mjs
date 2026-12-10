// test/provisioning-worker-secret-fails-closed.test.mjs: POST /provisioning/worker-progress refuses
// when PROVISIONER_SHARED_SECRET is unset (code sweep 1210 S4). On origin/main 8aaf89d the check
// was `if (expected && ...)`, so with no secret the request went through to the job update.
// These requests carry no body, so the handler never reaches the database: before the fix the
// no-secret request answers 400 (jobId + state required), after it 503.
import test from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import provisioningRouter from '../routes/provisioning.js';

async function post(headers = {}) {
  const app = express();
  app.use(express.json());
  app.use('/provisioning', provisioningRouter);
  const server = app.listen(0);
  try {
    const { port } = server.address();
    const r = await fetch(`http://127.0.0.1:${port}/provisioning/worker-progress`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: '{}',
    });
    return r.status;
  } finally { server.close(); }
}

const saved = process.env.PROVISIONER_SHARED_SECRET;
test.afterEach(() => {
  if (saved === undefined) delete process.env.PROVISIONER_SHARED_SECRET;
  else process.env.PROVISIONER_SHARED_SECRET = saved;
});

test('secret unset: the door refuses with 503 and never reads the body', async () => {
  delete process.env.PROVISIONER_SHARED_SECRET;
  assert.equal(await post(), 503);
  assert.equal(await post({ 'x-worker-secret': '' }), 503);
});

test('secret set: a wrong or missing header is 401', async () => {
  process.env.PROVISIONER_SHARED_SECRET = 'test-secret-value';
  assert.equal(await post(), 401);
  assert.equal(await post({ 'x-worker-secret': 'test-secret-valuX' }), 401);
  assert.equal(await post({ 'x-worker-secret': 'short' }), 401);
});

test('secret set and matching: the request passes the check (400 for the empty body)', async () => {
  process.env.PROVISIONER_SHARED_SECRET = 'test-secret-value';
  assert.equal(await post({ 'x-worker-secret': 'test-secret-value' }), 400);
});
