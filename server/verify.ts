import { randomBytes } from 'node:crypto';
import { resolveTxt } from 'node:dns/promises';
import type { VerificationInfo } from '../src/types.ts';

export type TxtResolver = (recordName: string) => Promise<string[][]>;

export function newVerificationToken(): string {
  return randomBytes(16).toString('hex');
}

export function verificationInfo(
  website: string,
  token: string,
): VerificationInfo {
  let hostname = '';
  try {
    hostname = new URL(website).hostname.toLowerCase();
  } catch {
    hostname = '';
  }
  return {
    hostname,
    recordName: `_maplestack.${hostname}`,
    recordValue: `maplestack-verify=${token}`,
  };
}

export async function checkTxtVerification(
  recordName: string,
  token: string,
  resolver: TxtResolver = resolveTxt,
  timeoutMs = 5000,
): Promise<boolean> {
  const expected = `maplestack-verify=${token}`;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    const records = await Promise.race([
      resolver(recordName),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('DNS lookup timed out')), timeoutMs);
      }),
    ]);
    return records.some((chunks) => chunks.join('').trim() === expected);
  } catch {
    return false;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
