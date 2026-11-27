import { Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import bcrypt from 'bcryptjs';
import { DbService } from '../db/db.service';
import type { AuthUser, Role } from './auth.types';

interface UserRow {
  id: string;
  username: string;
  display_name: string;
  roles: Role[];
  password_hash: string;
}

// Compared against when the username doesn't exist, so a wrong username and a
// wrong password take the same time (no user enumeration by timing).
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

@Injectable()
export class AuthService {
  constructor(
    private readonly db: DbService,
    private readonly jwt: JwtService,
  ) {}

  async login(username: string, password: string): Promise<{ user: AuthUser; token: string }> {
    const { rows } = await this.db.query<UserRow>(
      'SELECT id, username, display_name, roles, password_hash FROM users WHERE username = $1',
      [username.trim().toLowerCase()],
    );
    const row = rows[0];
    const ok = await bcrypt.compare(password, row?.password_hash ?? DUMMY_HASH);
    if (!row || !ok) {
      // Same message for both cases on purpose.
      throw new UnauthorizedException('Invalid username or password.');
    }
    const user = toAuthUser(row);
    const token = await this.jwt.signAsync({ sub: user.id });
    return { user, token };
  }

  async findById(id: string): Promise<AuthUser | null> {
    const { rows } = await this.db.query<UserRow>(
      'SELECT id, username, display_name, roles FROM users WHERE id = $1',
      [id],
    );
    return rows[0] ? toAuthUser(rows[0]) : null;
  }
}

function toAuthUser(row: Omit<UserRow, 'password_hash'>): AuthUser {
  return { id: row.id, username: row.username, displayName: row.display_name, roles: row.roles };
}
