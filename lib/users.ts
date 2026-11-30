/**
 * Accounts as the admin Users page manages them. Shared by the API
 * (app/api/admin/users) and the page, so both check input the same way.
 */

export type UserRole = "customer" | "admin";

/** One account as the admin sees it (no password hash or IP data). */
export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: UserRole;
  createdAt: string;
  lastLoginAt: string | null;
  /** True for the admin who is looking at the list. */
  isYou: boolean;
};

/** What the Add / Edit form sends. `password` is required to add, optional to edit (empty keeps it). */
export type UserInput = {
  name: string;
  email: string;
  phone: string;
  role: UserRole;
  password: string;
};

export type UserField = keyof UserInput;
export type UserErrors = Partial<Record<UserField, string>>;

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Must match passwordProblem() in lib/server/auth.ts (sign-up uses the same rules). */
export function passwordProblem(password: string) {
  if (password.length < 8) return "Password must be at least 8 characters.";
  if (password.length > 128) return "Password must be at most 128 characters.";
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) return "Password must contain at least one letter and one number.";
  return null;
}

/** Trims and tidies the form values the way they are stored. */
export function cleanUserInput(raw: Partial<Record<UserField, unknown>>): UserInput {
  const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
  return {
    name: text(raw.name, 200).trim().replace(/\s+/g, " "),
    email: text(raw.email, 300).trim().toLowerCase(),
    phone: text(raw.phone, 40).trim(),
    role: raw.role === "admin" ? "admin" : "customer",
    password: text(raw.password, 512),
  };
}

/** Problems with the form, by field. `passwordRequired` is true when adding a user. */
export function userInputErrors(input: UserInput, passwordRequired: boolean): UserErrors {
  const errors: UserErrors = {};
  if (input.name.length < 2) errors.name = "Enter the person's full name.";
  else if (input.name.length > 80) errors.name = "Name must be at most 80 characters.";
  else if (/[<>]/.test(input.name)) errors.name = "Name can't contain < or >.";

  if (!EMAIL_PATTERN.test(input.email) || input.email.length > 254) errors.email = "Enter a valid email address.";

  if (input.phone && !/^\+?[\d\s-]{7,20}$/.test(input.phone)) errors.phone = "Enter a valid phone number, e.g. +49 151 23456789.";

  if (input.password || passwordRequired) {
    const problem = input.password ? passwordProblem(input.password) : "Set a password for the new account.";
    if (problem) errors.password = problem;
  }
  return errors;
}
