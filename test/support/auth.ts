import { randomUUID } from "node:crypto";
import type { Storage } from "../../server/storage";
import type { Domain } from "../../server/domain";
import type { User } from "../../src/types";
import { isAdminEmail } from "../../src/allowed-accounts";
import { passwordRecord } from "../../server/passwords";

export const TEST_PASSWORD = "Fixture1!";
export async function setPasswordFixture(db: Storage, raw: string) {
  const address = raw.trim().toLowerCase();
  let user = (await db.list<User>("users")).find((u) => u.email === address);
  if (!user)
    user = await db.put<User>("users", {
      id: randomUUID(),
      email: address,
      name: "",
      phone: "",
      orderNotifications: true,
      announcements: true,
      ...(isAdminEmail(address) ? { role: "admin" as const } : {}),
    });
  await db.put("passwords", await passwordRecord(user.id, TEST_PASSWORD));
  return user;
}
export async function passwordLoginFixture(d: Domain, email: string) {
  await setPasswordFixture(d.db, email);
  return d.signInWithEmail(email, TEST_PASSWORD);
}
