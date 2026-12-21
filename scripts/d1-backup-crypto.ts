import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scryptSync,
} from 'node:crypto';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, resolve } from 'node:path';

const MAGIC = Buffer.from('MSD1BK1\0', 'ascii');
const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + SALT_BYTES + IV_BYTES + TAG_BYTES;
const USAGE =
  'Usage: node scripts/d1-backup-crypto.ts <encrypt|decrypt> <input> <output> (set D1_BACKUP_PASSPHRASE)';

function deriveKey(passphrase: string, salt: Buffer): Buffer {
  return scryptSync(passphrase, salt, 32, {
    N: 16384,
    r: 8,
    p: 1,
    maxmem: 64 * 1024 * 1024,
  });
}

function requirePassphrase(): string {
  const passphrase = process.env.D1_BACKUP_PASSPHRASE;
  if (!passphrase) {
    throw new Error('D1_BACKUP_PASSPHRASE is required.');
  }
  if (passphrase.length < 16) {
    throw new Error('D1_BACKUP_PASSPHRASE must be at least 16 characters.');
  }
  return passphrase;
}

function writePrivate(path: string, data: Buffer): void {
  if (existsSync(path)) {
    throw new Error(`Output file already exists: ${path}`);
  }
  mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  process.umask(0o077);
  const tempPath = `${path}.tmp-${process.pid}`;
  rmSync(tempPath, { force: true });
  try {
    writeFileSync(tempPath, data, { mode: 0o600 });
    chmodSync(tempPath, 0o600);
    renameSync(tempPath, path);
  } catch (error) {
    rmSync(tempPath, { force: true });
    throw error;
  }
}

function run(): void {
  const [mode, inputArg, outputArg, ...extra] = process.argv.slice(2);
  if (mode === '--help' || mode === '-h') {
    console.log(USAGE);
    return;
  }
  if ((mode !== 'encrypt' && mode !== 'decrypt') || !inputArg || !outputArg) {
    throw new Error(USAGE);
  }
  if (extra.length > 0) throw new Error(USAGE);

  const passphrase = requirePassphrase();
  const inputPath = resolve(inputArg);
  const outputPath = resolve(outputArg);
  if (!existsSync(inputPath)) {
    throw new Error(`Input file not found: ${inputPath}`);
  }
  const input = readFileSync(inputPath);

  if (mode === 'encrypt') {
    const salt = randomBytes(SALT_BYTES);
    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv(
      'aes-256-gcm',
      deriveKey(passphrase, salt),
      iv,
    );
    const ciphertext = Buffer.concat([cipher.update(input), cipher.final()]);
    const tag = cipher.getAuthTag();
    const output = Buffer.concat([MAGIC, salt, iv, tag, ciphertext]);
    writePrivate(outputPath, output);
    console.log(`[backup-crypto] Encrypted backup to ${outputPath}.`);
    return;
  }

  if (
    input.length < HEADER_BYTES + 16 ||
    !input.subarray(0, MAGIC.length).equals(MAGIC)
  ) {
    throw new Error('Not a valid encrypted MapleStack D1 backup.');
  }
  let offset = MAGIC.length;
  const salt = input.subarray(offset, (offset += SALT_BYTES));
  const iv = input.subarray(offset, (offset += IV_BYTES));
  const tag = input.subarray(offset, (offset += TAG_BYTES));
  const ciphertext = input.subarray(offset);

  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv(
      'aes-256-gcm',
      deriveKey(passphrase, salt),
      iv,
    );
    decipher.setAuthTag(tag);
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    throw new Error('Decryption failed: wrong passphrase or damaged backup.');
  }
  writePrivate(outputPath, plaintext);
  console.log(`[backup-crypto] Decrypted backup to ${outputPath}.`);
}

try {
  run();
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[backup-crypto] ERROR: ${message}`);
  process.exitCode = 1;
}
