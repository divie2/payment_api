import { Injectable, Inject, ConflictException,  UnauthorizedException } from '@nestjs/common';
import { Pool } from 'pg';
import bcrypt from 'bcryptjs';
import { PG_POOL } from '../database/database.module.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import { JwtService } from '@nestjs/jwt';


@Injectable()
export class AuthService {
 constructor(
    @Inject(PG_POOL) private readonly pool: Pool,
    private readonly jwtService: JwtService,          // import from '@nestjs/jwt'
  ) {}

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


  // constructor gets a second dependency:
 

  async login(dto: LoginDto) {
    const result = await this.pool.query(
      'SELECT id, role, password_hash FROM users WHERE email = $1',
      [dto.email],
    );
    const user = result.rows[0];

    // compare the typed password with the stored hash
    const passwordOk = user && (await bcrypt.compare(dto.password, user.password_hash));

    if (!passwordOk) {
      throw new UnauthorizedException('Invalid email or password');      // which exception means 401?
    }

    const accessToken = await this.jwtService.signAsync({ sub: user.id, role: user.role });
    return { accessToken };
  }


}
