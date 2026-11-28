/** Client-side mirror of the backend password policy (docs/API.md). The server remains authoritative. */
export function passwordIssues(password: string, email?: string): string[] {
  const issues: string[] = [];
  if (password.length < 10) issues.push("Use at least 10 characters");
  if (password.length > 128) issues.push("Use at most 128 characters");
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (password.length > 0 && classes < 2) issues.push("Mix at least two of: lowercase, uppercase, numbers, symbols");
  const local = email?.split("@")[0]?.toLowerCase() ?? "";
  if (local.length >= 3 && password.toLowerCase().includes(local)) issues.push("Don't include your email name");
  return issues;
}

export function passwordStrength(password: string): 0 | 1 | 2 | 3 {
  if (!password) return 0;
  const classes = [/[a-z]/, /[A-Z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(password)).length;
  if (password.length >= 14 && classes >= 3) return 3;
  if (password.length >= 10 && classes >= 2) return 2;
  return 1;
}
