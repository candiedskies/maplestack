import { rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export default function globalTeardown(): void {
  rmSync(join(tmpdir(), 'maplestack-e2e'), { recursive: true, force: true });
}
