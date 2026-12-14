import { randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { assert } from "./domain";
const derive = promisify(scrypt);
export interface PasswordRecord {
  id: string;
  salt: string;
  hash: string;
}
export async function passwordRecord(
  id: string,
  password: unknown,
): Promise<PasswordRecord> {
  assert(
    typeof password === "string" &&
      password.length >= 8 &&
      password.length <= 128,
    "Use a password between 8 and 128 characters.",
  );
  const salt = randomBytes(16).toString("hex");
  return {
    id,
    salt,
    hash: ((await derive(password, salt, 64)) as Buffer).toString("hex"),
  };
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
