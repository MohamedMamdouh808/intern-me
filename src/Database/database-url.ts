const ALLOWED_PROTOCOLS = ['postgres:', 'postgresql:'];

/**
 * Validates a PostgreSQL connection URL and returns it unchanged.
 *
 * Error messages never include the URL or any part of its credentials.
 */
export function validateDatabaseUrl(
  rawUrl: string | undefined,
  variableName = 'DATABASE_URL',
): string {
  const value = rawUrl?.trim();

  if (!value) {
    throw new Error(`${variableName} is not defined`);
  }

  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${variableName} is not a valid URL`);
  }

  if (!ALLOWED_PROTOCOLS.includes(parsed.protocol)) {
    throw new Error(
      `${variableName} must use the postgres:// or postgresql:// protocol`,
    );
  }

  if (!parsed.hostname) {
    throw new Error(`${variableName} must include a host`);
  }

  const databaseName = parsed.pathname.slice(1);

  if (!databaseName || databaseName.includes('/')) {
    throw new Error(`${variableName} must include a database name`);
  }

  return value;
}
