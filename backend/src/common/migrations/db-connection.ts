import * as fs from 'fs';

const URL_TLS_PARAMS = [
  'sslmode',
  'ssl',
  'sslcert',
  'sslkey',
  'sslrootcert',
  'uselibpqcompat',
];
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

export type TlsSettings = false | { rejectUnauthorized: boolean; ca?: string };

export function databaseClientConfig(
  databaseUrl: string,
  ca?: string,
): { connectionString: string; ssl: TlsSettings } {
  const url = new URL(databaseUrl);
  const disabled = url.searchParams.get('sslmode') === 'disable';
  for (const name of URL_TLS_PARAMS) url.searchParams.delete(name);
  const ssl: TlsSettings =
    disabled || LOCAL_HOSTS.has(url.hostname)
      ? false
      : ca
        ? { rejectUnauthorized: true, ca }
        : { rejectUnauthorized: false };
  return { connectionString: url.toString(), ssl };
}

export function caCertificate(
  settings: Record<string, string | undefined>,
): string | undefined {
  const file = settings.MIGRATE_DATABASE_SSL_CA ?? process.env.MIGRATE_DATABASE_SSL_CA;
  return file ? fs.readFileSync(file, 'utf8') : undefined;
}
