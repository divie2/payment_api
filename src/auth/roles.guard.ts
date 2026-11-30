import { CanActivate, ExecutionContext, Injectable, ForbiddenException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from './roles.decorator.js';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    // read the @Roles(...) note from the route (or the whole controller)
    const required = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required) {
      return true;                          // no @Roles on this route: should everyone be let in?
    }

    const user = context.switchToHttp().getRequest().user;   // what did JwtAuthGuard attach?
    if (!required.includes(user?.role)) {
      throw new ForbiddenException('You do not have permission');          // which exception means 403?
    }
    return true;
  }
}
