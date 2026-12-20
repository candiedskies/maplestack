import type { UserRow } from './db-shared.ts';

export type SessionUser = Pick<UserRow, 'id' | 'email' | 'created_at'>;
export type AppEnv = {
  Variables: { user: SessionUser; requestId: string };
};
