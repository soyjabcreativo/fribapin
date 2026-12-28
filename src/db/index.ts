import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

const { Pool } = pg;

const sqlHost = process.env['SQL_HOST'];
const sqlPort = process.env['SQL_PORT'];
const useRemoteSsl =
  Boolean(sqlHost) &&
  !sqlHost!.startsWith('/') &&
  sqlHost !== 'localhost' &&
  sqlHost !== '127.0.0.1';

const pool = new Pool({
  host: sqlHost,
  port: sqlPort ? Number(sqlPort) : undefined,
  user: process.env['SQL_USER'],
  password: process.env['SQL_PASSWORD'],
  database: process.env['SQL_DB_NAME'],
  ssl: useRemoteSsl ? { rejectUnauthorized: false } : undefined,
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

export const db = drizzle(pool, { schema });
export { pool };
