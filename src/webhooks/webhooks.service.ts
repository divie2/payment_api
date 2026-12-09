import { Inject, Injectable, Logger } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module.js';

// which payment status each Paystack event leads to
const STATUS_FOR_EVENT: Record<string, 'success' | 'failed'> = {
  'charge.success': 'success',
  'charge.failed': 'failed',
};

@Injectable()
export class WebhooksService {
  private readonly logger = new Logger(WebhooksService.name);

  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /**
   * Saves the event and applies it to the payment, all in ONE transaction:
   * if anything fails, nothing is saved, so Paystack's retry is processed as new.
   */
  async handle(payload: {
    event: string;
    data: { id: number | string; reference?: string; amount?: number; currency?: string };
  }): Promise<{ duplicate: boolean }> {
    const client = await this.pool.connect();          // borrow ONE connection

    try {
      await client.query('BEGIN');

      // 1. save the event (dedupe)
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO webhook_events (event_type, provider_id, payload)
         VALUES ($1, $2, $3)
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [payload.event, String(payload.data.id), payload],
      );
      if (inserted.rows.length === 0) {
        await client.query('COMMIT');
        return { duplicate: true };                    // seen before: do nothing
      }
      const eventId = inserted.rows[0].id;

      // 2. state machine: only pending can move
      const newStatus = STATUS_FOR_EVENT[payload.event];   // undefined for events we don't handle
      if (newStatus && payload.data.reference) {
        const { rows } = await client.query<{ id: string; status: string; amount_kobo: number; currency: string }>(
          'SELECT id, status, amount_kobo, currency FROM payments WHERE reference = $1 FOR UPDATE',   // lock the row
          [payload.data.reference],
        );
        const payment = rows[0];

        if (payment && payment.status === 'pending') {   // success/failed are final
          // never mark success if Paystack charged a different amount or currency
          const amountMatches =
            payload.data.amount === payment.amount_kobo && payload.data.currency === payment.currency;

          if (newStatus === 'success' && !amountMatches) {
            this.logger.warn(`Amount/currency mismatch for ${payload.data.reference}`);
            // leave it pending: a human must check it
          } else {
            await client.query(
              'UPDATE payments SET status = $1, updated_at = NOW() WHERE reference = $2',
              [newStatus, payload.data.reference],
            );

            // money actually arrived: record it in the ledger (same transaction!)
            if (newStatus === 'success') {
              await client.query(
                `INSERT INTO ledger_entries (payment_id, entry_type, amount_kobo, currency, source_event_id)
                 VALUES ($1, 'charge', $2, $3, $4)`,
                [payment.id, payment.amount_kobo, payment.currency, eventId],
              );
            }
          }
        }
      }

      // 3. mark the event as handled
      await client.query('UPDATE webhook_events SET processed_at = NOW() WHERE id = $1', [eventId]);

      await client.query('COMMIT');                    // make it all permanent
      return { duplicate: false };
    } catch (err) {
      await client.query('ROLLBACK');                  // undo everything since BEGIN
      throw err;
    } finally {
      client.release();                                // give the connection back to the pool
    }
  }
}
