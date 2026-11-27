export type Role = 'CREATOR' | 'APPROVER';

/** The user attached to every authenticated request (req.user). */
export interface AuthUser {
  id: string;
  username: string;
  displayName: string;
  roles: Role[];
}

export const SESSION_COOKIE = 'po_session';
export const SESSION_TTL_SECONDS = 8 * 60 * 60; // one working day
