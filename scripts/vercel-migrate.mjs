import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";

// Applies committed Prisma migrations during a Vercel build. Local builds skip this step.
// Set DIRECT_DATABASE_URL only in the Vercel environments that should migrate their database.
const caPath = "/tmp/supabase-ca.pem";

function migrate() {
  if (!process.env.VERCEL) {
    console.log("Skipping migrations: not a Vercel build.");
    return 0;
  }

  if (!process.env.DIRECT_DATABASE_URL) {
    console.warn(`Skipping migrations: DIRECT_DATABASE_URL is not set for the Vercel ${process.env.VERCEL_ENV ?? "unknown"} environment.`);
    return 0;
  }

  if (process.env.DATABASE_SSL_CA) {
    writeFileSync(caPath, `${process.env.DATABASE_SSL_CA.trim()}\n`, { mode: 0o600 });
  }

  console.log(`Applying migrations for the Vercel ${process.env.VERCEL_ENV} environment.`);
  const result = spawnSync("npx", ["prisma", "migrate", "deploy"], { stdio: "inherit" });
  if (result.error) {
    console.error(result.error);
    return 1;
  }
  return result.status ?? 1;
}

process.exitCode = migrate();
