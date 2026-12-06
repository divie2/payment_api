import { Inject, Injectable } from '@nestjs/common';
import { Pool } from 'pg';
import { PG_POOL } from '../database/database.module.js';

@Injectable()
export class WebhooksService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  /** Stores the event. Returns true if it's new, false if we've seen it before. */
  async record(payload: { event: string; data: { id: number | string } }): Promise<boolean> {
    const { rows } = await this.pool.query(
      `INSERT INTO webhook_events (event_type, provider_id, payload)
       VALUES ($1, $2, $3)
       ON CONFLICT DO NOTHING
       RETURNING id`,
      [payload.event, String(payload.data.id), payload],
    );
    return rows.length === 1;   // 1 row = inserted (new), 0 rows = duplicate
  }
}