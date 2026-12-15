/** Resolves the seed admin account from the environment. There are deliberately NO defaults. */
export function resolveSeedAdmin(source: Record<string, string | undefined>) {
  const isProduction = source.NODE_ENV === 'production';
  const email = source.ADMIN_EMAIL?.trim().toLowerCase() ?? '';
  const password = source.ADMIN_PASSWORD ?? '';
  const name = source.ADMIN_NAME?.trim() || 'Admin';
  const minLength = isProduction ? 12 : 8;
  const problems: string[] = [];

  if (!email) problems.push('ADMIN_EMAIL is required');
  else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.push('ADMIN_EMAIL is not a valid email address');
  else if (isProduction && /@example\.(com|org|net)$/.test(email)) problems.push('ADMIN_EMAIL must be a real address in production');

  if (!password) problems.push('ADMIN_PASSWORD is required');
  else if (password.length < minLength) problems.push(`ADMIN_PASSWORD must be at least ${minLength} characters`);

  if (problems.length) {
    throw new Error(`Cannot seed the admin account:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
  }
  return { email, password, name };
}
