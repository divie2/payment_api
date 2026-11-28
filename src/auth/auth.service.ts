import { Injectable, Inject, ConflictException } from '@nestjs/common';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import { PG_POOL } from '../database/database.module.js';
import { RegisterDto } from './dto/register.dto.js';

@Injectable()
export class AuthService {
  constructor(@Inject(PG_POOL) private readonly pool: Pool) {}

  async register(dto: RegisterDto) {
    const passwordHash = await bcrypt.hash(dto.password, 12);

    try {
      const result = await this.pool.query(
        `INSERT INTO users (email, password_hash) VALUES ($1, $2)
         RETURNING id, email, role, created_at`,          // note: NOT password_hash
        [dto.email, passwordHash],
      );
      return result.rows[0];
    } catch (err: any) {
      if (err.code === '23505') {                        // Postgres code for "unique constraint violated"
        throw new ConflictException('Email already registered');      // which HTTP error means "conflict"?
      }
      throw err;
    }
  }
}
