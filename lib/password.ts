// One password rule for every place a password is chosen.
export const PASSWORD_MIN = 8;
// bcrypt only reads the first 72 bytes.
export const PASSWORD_MAX = 72;

/** An error message, or null when the password is acceptable. */
export function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < PASSWORD_MIN) {
    return `Password must be at least ${PASSWORD_MIN} characters.`;
  }
  if (new TextEncoder().encode(password).length > PASSWORD_MAX) {
    return `Password must be at most ${PASSWORD_MAX} characters.`;
  }
  return null;
}
