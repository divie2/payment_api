import { Module } from '@nestjs/common';
import { WebhooksController } from './webhooks.controller.js'
// import { PaymentsService } from './payments.service.js';

@Module({
  controllers: [WebhooksController],
})
export class WebhooksModule {}
