import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { assert } from "./domain";
import { PASSWORD_RECOVERY_MINUTES } from "../src/password-recovery";
import { passwordValid, PASSWORD_HELP } from "../src/password-policy";
export const PASSWORD_HASH_VERSION = 2;
// OWASP's documented 32 MiB scrypt profile: N=32768, r=8, p=3.
// Fixed, versioned parameters keep stored data from requesting unbounded work.
const profiles = {
  1: { N: 16384, r: 8, p: 1, maxmem: 32 * 1024 * 1024 },
  2: { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 },
};
const derive = (password: string, salt: string, version: 1 | 2) =>
  new Promise<Buffer>((resolve, reject) => {
    scrypt(password, salt, 64, profiles[version], (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
export interface PasswordRecord {
  id: string;
  salt: string;
  hash: string;
  algorithm?: "scrypt";
  version?: 1 | 2;
  temporary?: boolean;
  recoveryExpiresAt?: number;
  failedAttempts?: number;
}
export async function passwordRecord(
  id: string,
  password: unknown,
): Promise<PasswordRecord> {
  assert(passwordValid(password), PASSWORD_HELP);
  return hashPassword(id, password);
}
async function hashPassword(
  id: string,
  password: string,
): Promise<PasswordRecord> {
  const salt = randomBytes(16).toString("hex");
  return {
    id,
    salt,
    hash: (await derive(password, salt, PASSWORD_HASH_VERSION)).toString("hex"),
    algorithm: "scrypt",
    version: PASSWORD_HASH_VERSION,
  };
}
export const passwordNeedsUpgrade = (record: PasswordRecord) =>
  record.version === undefined || record.version === 1;

// Called only after passwordMatches succeeds; preserve temporary-password expiry
// and attempt limits while replacing the salt and hash.
export async function upgradedPasswordRecord(
  record: PasswordRecord,
  password: string,
) {
  return { ...record, ...(await hashPassword(record.id, password)) };
}
export interface PasswordResetRecord extends PasswordRecord {
  userId: string;
  email: string;
  expires: number;
  createdAt: number;
  attempts: number;
}
export async function recoveryPasswordRecord(id: string) {
  const password = String(randomInt(1000000, 10000000));
  return {
    password,
    record: {
      ...(await hashPassword(id, password)),
      temporary: true,
      recoveryExpiresAt: Date.now() + PASSWORD_RECOVERY_MINUTES * 60000,
      failedAttempts: 0,
    },
  };
}
export function temporaryPassword() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  const numbers = "0123456789";
  const symbols = "!@#$%&*?";
  const value = Array.from(
    { length: 5 },
    () => letters[randomInt(letters.length)],
  );
  value.push(
    numbers[randomInt(numbers.length)],
    symbols[randomInt(symbols.length)],
  );
  for (let index = value.length - 1; index > 0; index--) {
    const swap = randomInt(index + 1);
    [value[index], value[swap]] = [value[swap], value[index]];
  }
  return value.join("");
}
export async function passwordMatches(
  record: PasswordRecord,
  password: unknown,
) {
  if (
    typeof password !== "string" ||
    !password.length ||
    password.length > 128 ||
    typeof record.hash !== "string" ||
    !/^[a-f0-9]{128}$/i.test(record.hash) ||
    typeof record.salt !== "string" ||
    !/^[a-f0-9]{32}$/i.test(record.salt) ||
    (record.algorithm !== undefined && record.algorithm !== "scrypt") ||
    (record.version !== undefined &&
      record.version !== 1 &&
      record.version !== 2) ||
    (record.version === 2 && record.algorithm !== "scrypt")
  )
    return false;
  const expected = Buffer.from(record.hash, "hex");
  const actual = await derive(password, record.salt, record.version ?? 1);
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
