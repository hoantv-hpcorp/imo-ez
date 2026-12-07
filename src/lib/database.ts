import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import type { VerifiedAccount } from "./supabase";

let prisma: PrismaClient | undefined;

function getPrisma() {
  if (prisma) return prisma;

  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is required for database access");
  const ca = process.env.DATABASE_SSL_CA;
  if (ca && [...new URL(connectionString).searchParams.keys()].some((name) => name.startsWith("ssl"))) {
    throw new Error("Omit SSL query options from DATABASE_URL when DATABASE_SSL_CA is set");
  }

  const adapter = new PrismaPg({
    connectionString,
    ssl: ca ? { ca, rejectUnauthorized: true } : undefined,
    max: 2,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
  });
  prisma = new PrismaClient({ adapter });
  return prisma;
}

// Call with a verified Supabase account ID. Request data is not an identity source.
export function withAccountTransaction<Result>(
  account: VerifiedAccount,
  work: (transaction: Prisma.TransactionClient) => Promise<Result>,
): Promise<Result> {
  return getPrisma().$transaction(async (transaction) => {
    await transaction.$queryRaw`select set_config('imo.account_id', ${account.id}, true),
      set_config('imo.verified_email', ${account.email}, true)`;
    return work(transaction);
  });
}
