import { Body,Get,UseGuards,Req, Controller, HttpCode, Post} from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';
import {JwtAuthGuard} from './jwt-auth.guard.js'
import { Throttle } from '@nestjs/throttler';


@Controller('auth')
export class AuthController {

    constructor(private readonly authService: AuthService) { }


    @Get('me')
    @UseGuards(JwtAuthGuard)
    me(@Req() req: any) {
    return req.user;
    }

    @Post('register')
        async register(@Body() dto: RegisterDto) :Promise <any>{
             return await this.authService.register(dto)
            }
    
    @Post('login')
    @HttpCode(200)
    @Throttle({ default: { limit: 5, ttl: 60_000 } })   // 5 attempts per minute
    @Post('login')
        async login(@Body() dto: LoginDto):Promise<{accessToken: string;}> {
            return await this.authService.login(dto)
        }

}
