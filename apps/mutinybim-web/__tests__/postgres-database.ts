// SPDX-License-Identifier: Apache-2.0
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { parseDatabase, type DatabaseConfig } from "../src/config";

/**
 * A disposable Postgres server for tests, as a role that may create databases.
 * Each test makes its own database there and drops it. Without the setting
 * these tests are skipped.
 */
export const postgresServer = process.env.MUTINYBIM_TEST_POSTGRES_URL;
export const withPostgres = postgresServer ? test : test.skip;

export async function inNewDatabase(work: (database: DatabaseConfig, sql: postgres.Sql) => Promise<void>): Promise<void> {
  const server = parseDatabase({ MUTINYBIM_WEB_DATABASE_URL: postgresServer });
  if (!server) throw new Error("no test server");
  if (server.tls) throw new Error("Use a disposable Postgres on loopback without TLS. This test client does not implement TLS.");
  const { user, password, host, port } = server;
  const name = `mutinybim_test_${randomUUID().replaceAll("-", "")}`;
  const open = (database: string) => postgres({ host, port, user, password: () => password, database, ssl: false, max: 2, onnotice: () => undefined });
  const admin = open(server.database);
  try {
    await admin.unsafe(`create database ${name}`);
    const sql = open(name);
    try { await work({ ...server, database: name }, sql); }
    finally {
      await sql.end({ timeout: 5 });
      await admin.unsafe(`drop database ${name} with (force)`);
    }
  } finally { await admin.end({ timeout: 5 }); }
}
