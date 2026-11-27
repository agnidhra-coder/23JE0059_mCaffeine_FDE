import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { AuthUser, Role } from './auth.types';
import { ROLES } from './decorators';

/**
 * RULE 2 — role check. Runs after AuthGuard; if the route has @Roles(...)
 * the user must hold at least one of them, otherwise 403.
 * (Ownership and "not your own PO" are per-record checks and live in the
 * PO service, because they need the PO row.)
 */
@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<Role[] | undefined>(ROLES, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (!required?.length) return true;
    const user = ctx.switchToHttp().getRequest<{ user?: AuthUser }>().user;
    if (!user || !required.some((r) => user.roles.includes(r))) {
      throw new ForbiddenException(`This action needs the ${required.join(' or ')} role.`);
    }
    return true;
  }
}
