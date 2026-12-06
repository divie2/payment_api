import { Controller, Post, Req, Headers, HttpCode, UnauthorizedException, BadRequestException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import type { Request } from 'express';
import { ConfigService } from '@nestjs/config';
import { SkipThrottle } from '@nestjs/throttler';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { WebhooksService } from './webhooks.service.js';

@SkipThrottle()            // Paystack can send many events in a burst; don't 429 them
@Controller('webhooks')
export class WebhooksController {
  constructor(
    private readonly config: ConfigService,
    private readonly webhooks: WebhooksService,
  ) {}

  @Post('paystack')
  @HttpCode(200)          // BLANK 1: what status tells Paystack "got it, stop retrying"?
  async handlePaystack(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-paystack-signature') signature: string | undefined,
  ) {
    const secret = this.config.getOrThrow<string>('PAYSTACK_SECRET_KEY');

    const expected = createHmac('sha512', secret)   // BLANK 2: which algorithm does Paystack use?
      .update(req.rawBody!)                          // BLANK 3: the ORIGINAL bytes, not req.body
      .digest('hex');

    if (!signature || !this.safeEqual(expected, signature)) {
      throw new UnauthorizedException('Invalid signature');
    }

    // never let a missing value become part of the unique key
    if (!req.body?.event || req.body?.data?.id === undefined) {
      throw new BadRequestException('Malformed webhook payload');
    }

    const isNew = await this.webhooks.record(req.body);
    return { received: true, duplicate: !isNew };
  }

  // compares two strings in the same amount of time, whether they match early or late
  private safeEqual(a: string, b: string): boolean {
    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
  }
}