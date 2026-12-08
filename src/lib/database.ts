import "server-only";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "@/generated/prisma/client";
import type { VerifiedAccount } from "./supabase";

let prisma: PrismaClient | undefined;
let workerPrisma: PrismaClient | undefined;

function buildPrismaClient(envVar: "DATABASE_URL" | "WORKER_DATABASE_URL", max: number) {
  const connectionString = process.env[envVar];
  if (!connectionString) throw new Error(`${envVar} is required for database access`);
  const ca = process.env.DATABASE_SSL_CA;
  if (ca && [...new URL(connectionString).searchParams.keys()].some((name) => name.startsWith("ssl"))) {
    throw new Error(`Omit SSL query options from ${envVar} when DATABASE_SSL_CA is set`);
  }

  const adapter = new PrismaPg({
    connectionString,
    ssl: ca ? { ca, rejectUnauthorized: true } : undefined,
    max,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 10_000,
  });
  return new PrismaClient({ adapter });
}

function getPrisma() {
  if (!prisma) prisma = buildPrismaClient("DATABASE_URL", 2);
  return prisma;
}

function getWorkerPrisma() {
  if (!workerPrisma) workerPrisma = buildPrismaClient("WORKER_DATABASE_URL", 2);
  return workerPrisma;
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

// Narrow background-job transaction using the restricted imo_worker database login.
export function withWorkerTransaction<Result>(
  work: (transaction: Prisma.TransactionClient) => Promise<Result>,
): Promise<Result> {
  return getWorkerPrisma().$transaction(work);
}
