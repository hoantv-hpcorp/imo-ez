import { loadEnvConfig } from "@next/env";
import { defineConfig } from "prisma/config";

loadEnvConfig(process.cwd());

const directDatabaseUrl = process.env.DIRECT_DATABASE_URL || undefined;
const shadowDatabaseUrl = process.env.SHADOW_DATABASE_URL || undefined;

if (shadowDatabaseUrl) {
  // Prisma can erase a configured shadow database while replaying migrations.
  const direct = directDatabaseUrl ? new URL(directDatabaseUrl) : undefined;
  const shadow = new URL(shadowDatabaseUrl);
  const loopbackHosts = ["localhost", "127.0.0.1", "[::1]"];
  if (
    !direct
    || !loopbackHosts.includes(shadow.hostname)
    || direct.hostname !== shadow.hostname
    || (direct.port || "5432") !== (shadow.port || "5432")
    || shadow.pathname !== "/imo_prisma_shadow"
    || decodeURIComponent(direct.pathname) === shadow.pathname
    || shadow.searchParams.get("schema") !== "imo_private"
    || direct.searchParams.has("host")
    || shadow.searchParams.has("host")
  ) {
    throw new Error("SHADOW_DATABASE_URL must use the separate local imo_prisma_shadow database on the migration server, with schema=imo_private.");
  }
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: directDatabaseUrl, shadowDatabaseUrl },
});
