import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { AuthService } from './auth.service';
import { SESSION_COOKIE } from './auth.types';
import { IS_PUBLIC } from './decorators';

/**
 * RULE 1 — no valid login → 401.
 * Registered globally (APP_GUARD), so every route is protected by default and a
 * new endpoint can't be accidentally left open; only @Public() routes skip it.
 * The token only identifies the user: roles are re-read from the DB on every
 * request, so a role change or deleted user takes effect immediately.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly auth: AuthService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest<Request & { user?: unknown }>();
    const token: unknown = req.cookies?.[SESSION_COOKIE];
    if (typeof token !== 'string' || !token) {
      throw new UnauthorizedException('Please log in.');
    }

    let sub: string;
    try {
      ({ sub } = await this.jwt.verifyAsync<{ sub: string }>(token));
    } catch {
      throw new UnauthorizedException('Your session has expired. Please log in again.');
    }

    const user = await this.auth.findById(sub);
    if (!user) throw new UnauthorizedException('Please log in.');
    req.user = user;
    return true;
  }
}
