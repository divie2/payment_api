import { Body, Controller, HttpCode, Post} from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { RegisterDto } from './dto/register.dto.js';
import { LoginDto } from './dto/login.dto.js';




@Controller('auth')
export class AuthController {

    constructor(private readonly authService: AuthService) { }

    @Post('register')
        async register(@Body() dto: RegisterDto) :Promise <any>{
             return await this.authService.register(dto)
            }
    
    @HttpCode(200)
    @Post('login')
        async login(@Body() dto: LoginDto):Promise<{accessToken: string;}> {
            return await this.authService.login(dto)
        }

}
