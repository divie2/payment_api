import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { DatabaseModule } from './database/database.module.js';
import { HealthModule } from './health/health.module.js';
import { PaymentsModule } from './payments/payments.module.js';
import { AuthModule } from './auth/auth.module.js';
import { ThrottlerModule, ThrottlerGuard } from '@nestjs/throttler';
import { APP_GUARD } from '@nestjs/core';
import {WebhooksModule} from './webhooks/webhooks.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true }),
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 100 }]),   // 100 requests per MINUTE. ttl is in milliseconds
    DatabaseModule, HealthModule, PaymentsModule, WebhooksModule ,AuthModule,
  ],
  providers: [
    { provide: APP_GUARD, useClass: ThrottlerGuard },       // run the throttler on EVERY route
  ],
})

export class AppModule {}
