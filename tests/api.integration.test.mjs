import test from 'node:test';
import assert from 'node:assert/strict';

const BASE = process.env.TEST_BASE_URL || 'http://localhost:5173';

test('GET /api/health reports telemetry metrics, p95 latency & circuit state', async () => {
  const res = await fetch(`${BASE}/api/health`, {
    headers: { 'Accept-Encoding': 'br, gzip' },
  });
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.ok, true);
  assert.equal(typeof data.metrics?.p95Ms, 'number');
  assert.equal(typeof data.metrics?.circuitState, 'string');
  assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
});

test('GET /api/catalog returns catalog items, serves TTL cache & supports pagination', async () => {
  const first = await fetch(`${BASE}/api/catalog`);
  assert.equal(first.status, 200);
  const firstJson = await first.json();
  assert.ok(Array.isArray(firstJson.categories) && firstJson.categories.length >= 6);
  assert.ok(Array.isArray(firstJson.products) && firstJson.products.length >= 40);

  const warm = await fetch(`${BASE}/api/catalog`);
  assert.equal(warm.status, 200);
  assert.equal(warm.headers.get('x-cache'), 'HIT');

  const paged = await fetch(`${BASE}/api/catalog?limit=10&offset=5`);
  assert.equal(paged.status, 200);
  const pagedJson = await paged.json();
  assert.equal(pagedJson.products.length, 10);
  assert.equal(pagedJson.pagination.offset, 5);
  assert.equal(pagedJson.pagination.limit, 10);
  assert.ok(pagedJson.pagination.total >= 40);
});

test('Input validation rejects malformed PNR and train numbers cleanly with 400', async () => {
  const pnrRes = await fetch(`${BASE}/api/pnr/12345`);
  assert.equal(pnrRes.status, 400);

  const trainRes = await fetch(`${BASE}/api/train/22/live`);
  assert.equal(trainRes.status, 400);
});

test('Protected customer routes enforce RBAC 401 when unauthenticated', async () => {
  const res = await fetch(`${BASE}/api/profile`);
  assert.equal(res.status, 401);
  const ordRes = await fetch(`${BASE}/api/orders`);
  assert.equal(ordRes.status, 401);
});

test('Preview-user UUID guard & POST /api/orders store-status / idempotency protection work cleanly', async () => {
  const statusRes = await fetch(`${BASE}/api/store-status`);
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  const storeIsOpen = statusJson?.store?.is_open !== false;

  const idemKey = `test-idem-${Date.now()}`;
  const orderBody = {
    train_number: '12558',
    train_name: 'Sapt Kranti SF Express',
    coach: 'B3',
    seat_number: '24',
    items: [{ id: 'bisleri-1l', quantity: 2 }],
    payment_method: 'UPI on Seat Delivery',
  };

  const first = await fetch(`${BASE}/api/orders`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-dev-preview': '1',
      'x-idempotency-key': idemKey,
    },
    body: JSON.stringify(orderBody),
  });
  const j1 = await first.json();

  if (storeIsOpen) {
    assert.equal(first.status, 200);
    assert.equal(j1.success, true);

    const dup = await fetch(`${BASE}/api/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-dev-preview': '1',
        'x-idempotency-key': idemKey,
      },
      body: JSON.stringify(orderBody),
    });
    assert.equal(dup.status, 200);
    const j2 = await dup.json();
    assert.equal(j2.order.order_code, j1.order.order_code);
    assert.equal(j2.idempotentReplay, true);
  } else {
    assert.equal(first.status, 409);
    assert.equal(j1.storeClosed, true);
  }

  // Ensure invalid Indian mobile numbers (starting with 0-5) are rejected with 400
  const badPhoneRes = await fetch(`${BASE}/api/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dev-preview': '1' },
    body: JSON.stringify({ preferred_name: 'Test', phone: '3876543210', onboarding_completed: true }),
  });
  assert.equal(badPhoneRes.status, 400);

  // Ensure preview-user profile & analytics calls never trigger Postgres UUID errors
  const pRes = await fetch(`${BASE}/api/profile`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-dev-preview': '1' },
    body: JSON.stringify({ preferred_name: 'Test', phone: '+91 9876543210', onboarding_completed: true }),
  });
  assert.equal(pRes.status, 200);
  const actRes = await fetch(`${BASE}/api/analytics/event`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-dev-preview': '1',
      'x-skip-analytics': '1',
    },
    body: JSON.stringify({ event_type: 'search_typed', event_label: 'bisleri' }),
  });
  assert.equal(actRes.status, 200);
});
