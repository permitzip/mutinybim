/**
 * Operator commands for the hosted app, run on the server with the same
 * settings as the app (MUTINYBIM_WEB_DATA, MUTINYBIM_WEB_ORIGIN):
 *
 *   npm run web:reset-password -- person@example.com
 *
 * prints a one-time link that sets a new password for that account. It works
 * once, for an hour; only its digest is stored. Hand it to the person over a
 * channel you trust. This is the recovery path for accounts with no linked
 * sign-in when the server sends no email, and it keeps working when it does.
 *
 *   npm run web:confirm-email -- person@example.com
 *
 * confirms that account's current address, so invitations to it can be
 * accepted. Run it only once you know the person controls the inbox. It's the
 * way to confirm an address on a server with no email and no sign-in provider.
 *
 *   npm run web:migrate
 *
 * sets up or updates the database in MUTINYBIM_WEB_DATABASE_URL. Run it before
 * the first start and before each new version.
 */
import path from "node:path";
import { readConfig } from "./config";
import { openDb } from "./db";
import { issuePasswordReset, RESET_LINK_HOURS } from "./secrets";

const USAGE = "Usage: npm run web:reset-password -- person@example.com\n       npm run web:confirm-email -- person@example.com\n       npm run web:migrate";

async function main(argv: readonly string[]): Promise<number> {
  const [command, email] = argv;
  if (command === "migrate") {
    const { database } = readConfig();
    if (!database) {
      console.error("Set MUTINYBIM_WEB_DATABASE_URL first. SQLite needs no migration.");
      return 2;
    }
    const files = await (await import("./db-postgres")).migratePostgres(database);
    console.log(files.length ? `Applied ${files.length} migrations:\n${files.join("\n")}` : "The database is already up to date.");
    return 0;
  }
  if ((command !== "reset-password" && command !== "confirm-email") || !email) {
    console.error(USAGE);
    return 2;
  }
  const config = readConfig();
  // Local invitation confirmation only needs SQLite. Avoid loading the hosted
  // adapter and its model dependencies on every operator command.
  const db = config.database
    ? (await import("./db-postgres")).openPostgresStore(config.database)
    : config.supabase?.secretKey
    ? (await import("./db-supabase")).openSupabaseStore({ url: config.supabase.url, secretKey: config.supabase.secretKey })
    : openDb(path.join(config.dataDir, "accounts.sqlite"));
  try {
    const user = await db.userByEmail(email.trim().toLowerCase());
    if (!user) {
      console.error(`No account uses ${email} in ${config.database ? "the Postgres database" : config.supabase?.secretKey ? "Supabase" : config.dataDir}. Check the address and configuration.`);
      return 1;
    }
    if (command === "confirm-email") {
      if (user.email_confirmed_at) {
        console.log(`${user.email} was already confirmed on ${user.email_confirmed_at}. Nothing changed.`);
        return 0;
      }
      if (!(await db.confirmEmail(user.id, user.email))) {
        console.error(`The account's address changed while confirming ${user.email}. Nothing changed; run the command again with its current address.`);
        return 1;
      }
      console.log(`Confirmed ${user.email}. Invitations to this address can now be accepted.`);
      return 0;
    }
    const token = await issuePasswordReset(db.createPasswordReset, user.id);
    console.log(`Reset link for ${user.email} (works once, for ${RESET_LINK_HOURS} hour):\n${config.origin}/reset/${token}`);
    return 0;
  } finally {
    await db.close();
  }
}

void main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    console.error(err);
    process.exitCode = 1;
  },
);
