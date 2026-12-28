import { URL } from 'url';

export interface DatabaseConnectionInfo {
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  sslMode?: string;
}

/**
 * Parse DATABASE_URL or DIRECT_URL to extract connection parameters
 */
export function parseDatabaseUrl(databaseUrl: string): DatabaseConnectionInfo {
  try {
    const url = new URL(databaseUrl);

    return {
      host: url.hostname,
      port: url.port || '5432',
      database: url.pathname.slice(1), // Remove leading slash
      username: url.username,
      // URL keeps the password percent-encoded; the PostgreSQL tools need the literal value
      password: decodeURIComponent(url.password),
      sslMode: url.searchParams.get('sslmode') || 'require',
    };
  } catch (error) {
    // Only the message is used: it never includes the URL or the password
    throw new Error(
      `Invalid database URL format: ${error instanceof Error ? error.message : 'Unknown error'}`
    );
  }
}
