import type { User } from "./types";

export const adminEmails = [
  "marco.arevalo3426@gmail.com",
  "marevalo@nepgroup.com",
] as const;

export const isAdminEmail = (value: unknown) =>
  typeof value === "string" &&
  adminEmails.some((email) => email === value.trim().toLowerCase());

// Admin-managed email changes retain privileges on the existing account ID.
export const isAdminAccount = (user: Pick<User, "email" | "adminAccount">) =>
  isAdminEmail(user.email) || user.adminAccount === true;

export const canChangeProtectedAccountType = (user: Pick<User, "email">) =>
  user.email.trim().toLowerCase() === "marevalo@nepgroup.com";
