import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { setupApp } from '../src/setup-app.js';
import { Pool } from 'pg';
import { PG_POOL } from '../src/database/database.module.js';
import { randomUUID, createHmac } from 'node:crypto';

describe('Payments API (e2e)', () => {
  let app: INestApplication<App>;
  let token: string;


  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication({ rawBody: true });

    setupApp(app)

    await app.init();

    // Start every test from an empty table, so results are predictable
    const pool = app.get<Pool>(PG_POOL);
    await pool.query('TRUNCATE payments, users, webhook_events, ledger_entries');
    



    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'tester@example.com', password: 'supersecret1' })
      .expect(201);

    await pool.query(`UPDATE users SET role = 'admin' WHERE email = 'tester@example.com'`);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'tester@example.com', password: 'supersecret1' })
      .expect(200);

    token = login.body.accessToken;


  });

  it('GET /payments without a token returns 401', () => {
    return request(app.getHttpServer())
      .get('/payments')
      .expect(401);
  });


  it('GET /health returns 200', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200);
  });

  it('GET /payments/:id with an unknown uuid returns 404', () => {
    return request(app.getHttpServer())
      .get('/payments/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${token}`)

      .expect(404);
  });

  it('POST /payments with a bad body returns 400', () => {
    return request(app.getHttpServer())
      .post('/payments')
      .send({ amountKobo: -5, customerEmail: 'not-an-email' })
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())

      .expect(400);
  });

  it('POST then GET: a created payment can be read back', async () => {
    // 1. Create a payment
    const created = await request(app.getHttpServer())
      .post('/payments')
      .send({ amountKobo: 7500, customerEmail: 'e2e@example.com' })
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())

      .expect(201);                       // which status code means "created"?

    // 2. Read it back using the id the API gave us
    const id = created.body.id;          // which field holds the new payment's id?

    const fetched = await request(app.getHttpServer())
      .get(`/payments/${id}`)
      .set('Authorization', `Bearer ${token}`)

      .expect(200);



    // 3. Check the data survived the trip
    expect(fetched.body.amountKobo).toBe(7500);
    expect(fetched.body.status).toBe('pending');   // what status does every new payment start with?  
  });

  it('GET /payments?page=0 should return 400', async () => {
    await request(app.getHttpServer()) // Use `request(app)` if using plain Express
      .get('/payments?page=0')
      .set('Authorization', `Bearer ${token}`)

      .expect(400);
  });

  it('GET /payments/summary counts exactly what is in the table', async () => {
    // The table is empty (TRUNCATE in beforeEach), so we know the exact answer
    const empty = await request(app.getHttpServer())
      .get('/payments/summary')
      .set('Authorization', `Bearer ${token}`)

      .expect(200);
    expect(empty.body.totalCount).toBe(0);

    // Add one payment, and the count must be exactly 1
    await request(app.getHttpServer())
      .post('/payments')
      .send({ amountKobo: 1000, customerEmail: 'e2e@example.com' })
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())

      .expect(201);

    const after = await request(app.getHttpServer())
      .get('/payments/summary')
      .set('Authorization', `Bearer ${token}`)

      .expect(200);
    expect(after.body.totalCount).toBe(1);
  });

  it('GET /payments/summary as a customer returns 403', async () => {
    // a second user, who stays a customer (no UPDATE)
    await request(app.getHttpServer())
      .post('/auth/register')
      .send({ email: 'customer@example.com', password: 'supersecret1' })
      .expect(201);

    const login = await request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'customer@example.com', password: 'supersecret1' })
      .expect(200);

    return request(app.getHttpServer())
      .get('/payments/summary')
      .set('Authorization', `Bearer ${login.body.accessToken}`)
      .expect(403);
  });

  it('POST /auth/login is rate limited after 5 attempts', async () => {
    // beforeEach already logged in ONCE, so how many more attempts are allowed?
    for (let i = 0; i < 4; i++) {
      await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email: 'tester@example.com', password: 'wrongpass1' })
        .expect(401);
    }

    return request(app.getHttpServer())
      .post('/auth/login')
      .send({ email: 'tester@example.com', password: 'wrongpass1' })
      .expect(429);
  }, 20_000);   // 5 bcrypt logins are slow on purpose; allow 20 s instead of the default 5 s


  it('two simultaneous completes: exactly one succeeds', async () => {
    // create a payment to fight over
    const created = await request(app.getHttpServer())
      .post('/payments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ amountKobo: 3000, customerEmail: 'race@example.com' })
      .expect(201);
    const id = created.body.id;

    // fire BOTH requests at the same time, without awaiting the first before sending the second
    const [a, b] = await Promise.all([
      request(app.getHttpServer()).post(`/payments/${id}/complete`).set('Authorization', `Bearer ${token}`),
      request(app.getHttpServer()).post(`/payments/${id}/complete`).set('Authorization', `Bearer ${token}`),
    ]);

    // we don't know WHICH one wins, so sort the two status codes
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 409]);    // smallest first
  });

  it('POST /payments without an Idempotency-Key returns 400', () => {
    return request(app.getHttpServer())
      .post('/payments')
      .set('Authorization', `Bearer ${token}`)
      .send({ amountKobo: 4000, customerEmail: 'retry@example.com' })
      .expect(400);
  });

  it('POST /payments retried with the same Idempotency-Key returns the original payment', async () => {
    const key = randomUUID();
    const send = () =>
      request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', key)
        .send({ amountKobo: 4000, customerEmail: 'retry@example.com' });

    const first = await send();
    const retry = await send();

    // same payment returned, and only ONE row exists
    expect(retry.body.id).toBe(first.body.id);
    const summary = await request(app.getHttpServer())
      .get('/payments/summary')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(summary.body.totalCount).toBe(1);
  });

  it('same Idempotency-Key with a different body returns 422', async () => {
    const key = randomUUID();
    await request(app.getHttpServer())
      .post('/payments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ amountKobo: 4000, customerEmail: 'retry@example.com' })
      .expect(201);

    return request(app.getHttpServer())
      .post('/payments')
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', key)
      .send({ amountKobo: 9000, customerEmail: 'retry@example.com' })
      .expect(422);
  });

    describe('POST /webhooks/paystack', () => {
    const body = JSON.stringify({ event: 'charge.success', data: { id: 1001, reference: 'e2e-ref-1' } });
    const sign = (raw: string) =>
      createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(raw).digest('hex');

    it('rejects a request with no signature (401)', () => {
      return request(app.getHttpServer())
        .post('/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .send(body)
        .expect(401);
    });

    it('accepts a correctly signed request (200)', () => {
      return request(app.getHttpServer())
        .post('/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sign(body))
        .send(body)
        .expect(200);
    });

    it('rejects a tampered body with a real signature (401)', () => {
      const tampered = body.replace('e2e-ref-1', 'e2e-ref-2');
      return request(app.getHttpServer())
        .post('/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sign(body))      // the attacker reuses the ORIGINAL body's signature
        .send(tampered)
        .expect(401);
    });

    // helpers for the state-machine tests
    const createPayment = async () => {
      const res = await request(app.getHttpServer())
        .post('/payments')
        .set('Authorization', `Bearer ${token}`)
        .set('Idempotency-Key', randomUUID())
        .send({ amountKobo: 5000, customerEmail: 'webhook@example.com' })
        .expect(201);
      return res.body as { id: string; reference: string };
    };

    const sendEvent = (event: string, id: number, reference: string) => {
      // real Paystack events always carry amount + currency; these match createPayment()
      const raw = JSON.stringify({ event, data: { id, reference, amount: 5000, currency: 'NGN' } });
      return request(app.getHttpServer())
        .post('/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sign(raw))
        .send(raw)
        .expect(200);
    };

    const statusOf = async (id: string) => {
      const res = await request(app.getHttpServer())
        .get(`/payments/${id}`)
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      return res.body.status;
    };

    it('charge.success moves a pending payment to success', async () => {
      const payment = await createPayment();
      expect(await statusOf(payment.id)).toBe('pending');

      await sendEvent('charge.success', 2001, payment.reference);

      expect(await statusOf(payment.id)).toBe('success');
    });

    it('a late charge.failed does NOT undo a success (forward only)', async () => {
      const payment = await createPayment();
      await sendEvent('charge.success', 2002, payment.reference);

      await sendEvent('charge.failed', 2003, payment.reference);   // arrives late, out of order

      expect(await statusOf(payment.id)).toBe('success');
    });

    it('the same event twice is processed once (duplicate: true)', async () => {
      const payment = await createPayment();

      const first = await sendEvent('charge.success', 2004, payment.reference);
      const second = await sendEvent('charge.success', 2004, payment.reference);

      expect(first.body.duplicate).toBe(false);
      expect(second.body.duplicate).toBe(true);
      expect(await statusOf(payment.id)).toBe('success');
    });

    it('a successful charge writes exactly ONE ledger row, even if the event is sent twice', async () => {
      const pool = app.get<Pool>(PG_POOL);
      const payment = await createPayment();

      await sendEvent('charge.success', 2006, payment.reference);
      await sendEvent('charge.success', 2006, payment.reference);   // duplicate

      const { rows } = await pool.query(
        'SELECT entry_type, amount_kobo FROM ledger_entries WHERE payment_id = $1',
        [payment.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0].entry_type).toBe('charge');
      expect(Number(rows[0].amount_kobo)).toBe(5000);   // BIGINT comes back from pg as a string
    });

    it('the ledger is append-only: UPDATE is refused by the database', async () => {
      const pool = app.get<Pool>(PG_POOL);
      const payment = await createPayment();
      await sendEvent('charge.success', 2007, payment.reference);

      await expect(
        pool.query('UPDATE ledger_entries SET amount_kobo = 1 WHERE payment_id = $1', [payment.id]),
      ).rejects.toThrow('append-only');
    });

    it('charge.success with the WRONG amount leaves the payment pending', async () => {
      const payment = await createPayment();                // 5000 kobo
      const raw = JSON.stringify({
        event: 'charge.success',
        data: { id: 2005, reference: payment.reference, amount: 50, currency: 'NGN' },   // charged far less
      });
      await request(app.getHttpServer())
        .post('/webhooks/paystack')
        .set('Content-Type', 'application/json')
        .set('x-paystack-signature', sign(raw))
        .send(raw)
        .expect(200);                                        // 200 so Paystack doesn't retry; a human checks the log

      expect(await statusOf(payment.id)).toBe('pending');   // NOT success: no goods for an underpayment
    });
  });



  afterEach(async () => {
    await app.close();
  });
});
