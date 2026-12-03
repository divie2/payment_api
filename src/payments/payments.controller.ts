import { Body, Controller, HttpCode, Post, UseGuards, Get, Param, ParseUUIDPipe, NotFoundException, Query, Headers, BadRequestException } from '@nestjs/common';
import { PaymentsService } from './payments.service.js';
import { CreatePaymentDto } from './dto/create-payment.dto.js';
import type { Payment, PaymentList, PaymentSummary } from './payment.types.js';
import { ListPaymentsQueryDto } from './dto/list-payments-query.dto.js';
import { JwtAuthGuard } from '../auth/jwt-auth.guard.js'
import { RolesGuard } from '../auth/roles.guard.js';
import { Roles } from '../auth/roles.decorator.js';

@UseGuards(JwtAuthGuard, RolesGuard)
@Controller('payments')
export class PaymentsController {

    constructor(private readonly paymentService: PaymentsService) { }

    @Post()
    async create(
        @Body() dto: CreatePaymentDto,
        @Headers('idempotency-key') idempotencyKey?: string,       // import Headers from @nestjs/common
    ): Promise<Payment> {
        if (!idempotencyKey) {
            throw new BadRequestException('Idempotency-Key header is required');    // missing input from the client: which exception?
        }
        return this.paymentService.create(dto, idempotencyKey);
    }

    @Get()
    async listPayments(@Query() query: ListPaymentsQueryDto): Promise<PaymentList> {
        return await this.paymentService.findAll(query)
    }

    @Roles('admin')
    @Get('summary')
    async getSummary(): Promise<PaymentSummary> {
        return await this.paymentService.getSummary()
    }

    @Get(':id')
    async findOne(@Param('id', ParseUUIDPipe) id: string): Promise<Payment> {
        const payment = await this.paymentService.findOne(id);
        if (!payment) {
            throw new NotFoundException('Payment not found');
        }

        return payment;
    }

    @Post(':id/complete')
    @HttpCode(200)
    @Roles('admin')
    async complete(@Param('id', ParseUUIDPipe) id: string): Promise<Payment> {
        return this.paymentService.complete(id);
    }


}
