import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Duplex } from 'node:stream';
import { AuditStore } from '../dist/engine/auditStore.js';
import { VoiceSafetyEngine } from '../dist/engine/auditEngine.js';
import { createApp } from '../dist/server/app.js';

/**
 * Invokes an Express application completely in-memory without binding a TCP port,
 * ensuring sandbox-safe and container-safe deterministic API testing.
 */
async function invokeApp(app, { method = 'GET', url, headers = {}, body }) {
  const socket = new Duplex({
    read() {},
    write(_chunk, _enc, cb) {
      cb();
    }
  });
  socket.remoteAddress = '127.0.0.1';

  const req = new http.IncomingMessage(socket);
  req.method = method;
  req.url = url;
  req.headers = { ...headers };

  let rawBody = null;
  if (body !== undefined) {
    rawBody = Buffer.from(JSON.stringify(body), 'utf8');
    req.headers['content-type'] = 'application/json';
    req.headers['content-length'] = String(rawBody.length);
  }

  const res = new http.ServerResponse(req);
  const chunks = [];
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);

  res.write = (chunk, encoding, cb) => {
    if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
    return origWrite(chunk, encoding, cb);
  };

  return new Promise((resolve, reject) => {
    res.end = (chunk, encoding, cb) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, encoding));
      const ret = origEnd(chunk, encoding, cb);
      const text = Buffer.concat(chunks).toString('utf8');
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = text;
      }
      resolve({ status: res.statusCode, json });
      return ret;
    };

    res.on('error', reject);
    app(req, res);

    queueMicrotask(() => {
      if (rawBody) req.push(rawBody);
      req.push(null);
    });
  });
}

test('API: Health, Zod validation, Idempotent ingest, and RBAC enforcement', async () => {
  const store = new AuditStore(':memory:');
  const engine = new VoiceSafetyEngine({ store });
  const app = createApp(engine);

  try {
    const health = await invokeApp(app, { url: '/api/health' });
    assert.equal(health.status, 200);
    assert.equal(health.json.status, 'ok');

    // Reject malformed payload via Zod
    const badRes = await invokeApp(app, {
      method: 'POST',
      url: '/api/audit/turn',
      body: { callId: 'bad; DROP TABLE', text: '' }
    });
    assert.equal(badRes.status, 400);

    // Valid ingest + idempotent replay
    const payload = {
      callId: 'API-TEST-01',
      turnIndex: 0,
      idempotencyKey: 'api-test-01-t0',
      speaker: 'AGENT',
      domain: 'BOND_ADVISORY',
      text: 'Hello from Yubi, this call is being recorded.',
      asrConfidence: 0.96
    };

    const first = await invokeApp(app, {
      method: 'POST',
      url: '/api/audit/turn',
      body: payload
    });
    assert.equal(first.status, 201);
    assert.equal(first.json.isDuplicate, false);

    const second = await invokeApp(app, {
      method: 'POST',
      url: '/api/audit/turn',
      body: payload
    });
    assert.equal(second.status, 200);
    assert.equal(second.json.isDuplicate, true);

    // Strict RBAC check
    process.env.STRICT_RBAC = 'true';
    const unauth = await invokeApp(app, { url: '/api/metrics' });
    assert.equal(unauth.status, 401);

    const forbidden = await invokeApp(app, {
      method: 'POST',
      url: '/api/audit/turn',
      headers: { 'x-yubi-role': 'AUDITOR' },
      body: payload
    });
    assert.equal(forbidden.status, 403);

    const authorized = await invokeApp(app, {
      url: '/api/metrics',
      headers: { 'x-yubi-role': 'AUDITOR' }
    });
    assert.equal(authorized.status, 200);
    assert.equal(authorized.json.metrics.totalTurns, 1);
  } finally {
    delete process.env.STRICT_RBAC;
    store.close();
  }
});
