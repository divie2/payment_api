import { createHash, randomUUID } from 'node:crypto';
import { Injectable, Inject, NotFoundException, ConflictException,UnprocessableEntityException} from '@nestjs/common';
import { PG_POOL } from '../database/database.module.js';
import { Pool } from 'pg'
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import { PaymentRow, toPayment, Payment, PaymentList, PaymentSummaryRow, PaymentSummary } from './payment.types.js';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto.js';

@Injectable()
export class PaymentsService {

    constructor(@Inject(PG_POOL) private readonly pool: Pool) { }

async create(dto: CreatePaymentDto, idempotencyKey: string): Promise<Payment> {
  // fingerprint of the request: fields in a FIXED order, so the same body always gives the same hash
  const requestHash = createHash('sha256')
    .update(JSON.stringify([dto.amountKobo, dto.customerEmail, dto.description ?? null]))
    .digest('hex');

  // our id for this payment at Paystack; Paystack sends it back as data.reference in webhooks
  const reference = `pay_${randomUUID()}`;

  try {
    const result = await this.pool.query<PaymentRow>(
      `INSERT INTO payments (amount_kobo, customer_email, description, idempotency_key, request_hash, reference)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [dto.amountKobo, dto.customerEmail, dto.description ?? null, idempotencyKey, requestHash, reference],
    );
    return toPayment(result.rows[0]);
    
  } catch (err: any) {
    if (err.code === '23505') {
      const existing = await this.pool.query<PaymentRow>(
        'SELECT * FROM payments WHERE idempotency_key = $1',
        [idempotencyKey],
      );
      const row = existing.rows[0];

      if (row.request_hash !== requestHash) {          // the stored fingerprint vs this request's
        throw new UnprocessableEntityException('Idempotency-Key was already used with a different request');
      }
      return toPayment(row);                     // same body: a genuine retry
    }
    throw err;
  }
}
    async findOne(id: string): Promise<Payment | undefined> {
        const result = await this.pool.query<PaymentRow>(
            'SELECT * FROM payments WHERE id = $1', [id]
        );

        const row = result.rows[0]
        if (!row) {
            return undefined
        }
        return toPayment(row);
    }

    async findAll(query: ListPaymentsQueryDto): Promise<PaymentList> {

        const { status, page, limit } = query;

        const offset = (page - 1) * limit

        const [listResult, countResult] = await Promise.all([
            this.pool.query<PaymentRow>(
                ` SELECT * FROM payments 
                WHERE ($1::text IS NULL OR status = $1) 
                ORDER BY created_at DESC, id DESC 
                LIMIT $2 OFFSET $3`, [status ?? null, limit, offset]

            ),
            this.pool.query<{ total: string }>(
                `SELECT COUNT(*) as total FROM payments WHERE ($1::text IS NULL OR status = $1)`, [status ?? null]
            ),
        ]);

        const total = Number(countResult.rows[0].total)

        const totalPages = Math.ceil(total / limit)

        return {
            data: listResult.rows.map(toPayment),
            pagination: { page, limit, total, totalPages }
        }

    }

    async getSummary(): Promise<PaymentSummary> {
        const result = await this.pool.query<PaymentSummaryRow>(
            `
    SELECT 
      COUNT(*)::INT AS "totalCount",
      JSON_BUILD_OBJECT(
        'pending', COUNT(*) FILTER (WHERE status = 'pending') ::INT,
        'success', COUNT(*) FILTER (WHERE status = 'success') ::INT,
        'failed',  COUNT(*) FILTER (WHERE status = 'failed') ::INT
      ) AS "byStatus",
      COALESCE(SUM(amount_kobo) FILTER (WHERE status = 'success') , 0) AS "successAmountKobo",
      COALESCE(ROUND(AVG(amount_kobo) FILTER (WHERE status = 'success'))::INT,0) AS "averageAmountKobo"
    FROM payments;
  `);
        const summary = result.rows[0]

        return {

            totalCount: summary.totalCount,
            byStatus: summary.byStatus,
            successAmountKobo: Number(summary.successAmountKobo),
            averageAmountKobo: summary.averageAmountKobo
        }
    }

    async complete(id: string): Promise<Payment> {
        const client = await this.pool.connect();          // borrow ONE connection for the whole transaction

        try {
            await client.query('BEGIN');

            // Lock this row: anyone else trying to lock it must WAIT until we COMMIT or ROLLBACK
            const result = await client.query<PaymentRow>(
                'SELECT * FROM payments WHERE id = $1 FOR UPDATE',
                [id],
            );
            const row = result.rows[0];

            if (!row) {
                throw new NotFoundException('Payment not found');
            }
            if (row.status !== 'pending') {                        // only this status can be completed
                throw new ConflictException(`Payment is already ${row.status}`);
            }

            const updated = await client.query<PaymentRow>(
                `UPDATE payments SET status = 'success', updated_at = NOW()
       WHERE id = $1 RETURNING *`,
                [id],
            );

            await client.query('COMMIT');                         // make the change permanent and release the lock
            return toPayment(updated.rows[0]);
        } catch (err) {
            await client.query('ROLLBACK');                         // undo everything since BEGIN
            throw err;
        } finally {
            client.release();                                      // give the connection BACK to the pool
        }
    }

}
