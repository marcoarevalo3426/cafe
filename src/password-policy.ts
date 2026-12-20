export const PASSWORD_HELP =
  "Use 7–128 characters, including at least one number and one special character.";
export function passwordValid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length >= 7 &&
    value.length <= 128 &&
    /[0-9]/.test(value) &&
    /[^\p{L}\p{N}\s]/u.test(value)
  );
}
