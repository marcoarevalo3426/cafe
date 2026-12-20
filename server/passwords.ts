import { randomBytes, randomInt, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { assert } from "./domain";
import { PASSWORD_RECOVERY_MINUTES } from "../src/password-recovery";
import { passwordValid, PASSWORD_HELP } from "../src/password-policy";
const derive = promisify(scrypt);
export interface PasswordRecord {
  id: string;
  salt: string;
  hash: string;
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
    hash: ((await derive(password, salt, 64)) as Buffer).toString("hex"),
  };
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
  if (typeof password !== "string" || password.length > 128) return false;
  const expected = Buffer.from(record.hash, "hex");
  const actual = (await derive(password, record.salt, 64)) as Buffer;
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}
