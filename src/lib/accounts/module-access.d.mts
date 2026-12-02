import type { Actor } from "./context.mjs";
export function actorCan(capability: string, actor?: Actor | null): boolean;
export function jobActor(db: import("@/generated/prisma").PrismaClient, userId: number): Promise<Actor | null>;

export function assertCapability(capability: string): void;

export function withJobAuthority(db: import("@/generated/prisma").PrismaClient, userId: number, capability: string, action: (db: import("@/generated/prisma").Prisma.TransactionClient) => Promise<unknown>): Promise<boolean>;
