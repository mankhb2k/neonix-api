import { randomUUID } from "node:crypto";
import { Inject, Injectable } from "@nestjs/common";
import { and, desc, eq, ilike, or, sql } from "drizzle-orm";
import { ApiError } from "../common/api-error";
import { afterCursor, msTrunc, toPage, type Cursor } from "../common/pagination";
import { isUniqueViolation } from "../common/pg-errors";
import type { Database } from "../db/client";
import { DATABASE } from "../db/database.module";
import { user } from "../db/schema/auth";
import { creditWallets } from "../db/schema/credits";
import { profiles } from "../db/schema/profile";
import { ProfileService } from "../profile/profile.service";

type Role = (typeof profiles.$inferSelect)["role"];
type Plan = (typeof profiles.$inferSelect)["plan"];

export type AdminUser = {
  id: string;
  email: string;
  name: string;
  role: Role;
  plan: Plan;
  balance: number;
  createdAt: Date;
};

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);

const columns = {
  id: user.id,
  email: user.email,
  name: user.name,
  role: profiles.role,
  plan: profiles.plan,
  balance: sql<number>`coalesce(${creditWallets.balance}, 0)`.mapWith(Number),
  createdAt: user.createdAt,
};

// Accounts for the admin page. Sign-in is Google/Apple, so an account made here has no credential:
// the person signs in with the same e-mail and Better Auth links that sign-in to it.
@Injectable()
export class AdminUsersService {
  constructor(
    @Inject(DATABASE) private readonly db: Database,
    private readonly profile: ProfileService,
  ) {}

  async list(query: { q?: string; limit: number; cursor?: Cursor }) {
    const q = query.q?.trim();
    const match = q ? or(ilike(user.email, `%${escapeLike(q)}%`), ilike(user.name, `%${escapeLike(q)}%`)) : undefined;
    const rows = await this.baseSelect()
      .where(and(match, afterCursor(user.createdAt, user.id, query.cursor)))
      .orderBy(desc(msTrunc(user.createdAt)), desc(user.id))
      .limit(query.limit + 1);
    return toPage(rows, query.limit, (r) => ({ t: r.createdAt.toISOString(), id: r.id }));
  }

  async create(input: { email: string; name: string; role?: Role; plan?: Plan }): Promise<AdminUser> {
    const id = randomUUID();
    try {
      await this.db.transaction(async (tx) => {
        await tx.insert(user).values({ id, name: input.name, email: normalizeEmail(input.email) });
        await tx.insert(profiles).values({ id, displayName: input.name, role: input.role, plan: input.plan });
        await tx.insert(creditWallets).values({ userId: id });
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, "An account with this e-mail already exists", "EMAIL_TAKEN");
      throw error;
    }
    return this.get(id);
  }

  async update(actorId: string, id: string, patch: { email?: string; name?: string; role?: Role; plan?: Plan }): Promise<AdminUser> {
    const current = await this.get(id);
    // An admin who could demote themselves could leave nobody able to open the page.
    if (id === actorId && patch.role !== undefined && patch.role !== current.role) {
      throw new ApiError(400, "You cannot change your own role", "OWN_ROLE");
    }
    try {
      await this.db.transaction(async (tx) => {
        const account = {
          ...(patch.email !== undefined ? { email: normalizeEmail(patch.email) } : {}),
          ...(patch.name !== undefined ? { name: patch.name } : {}),
        };
        if (Object.keys(account).length > 0) await tx.update(user).set({ ...account, updatedAt: new Date() }).where(eq(user.id, id));
        const settings = {
          ...(patch.name !== undefined ? { displayName: patch.name } : {}),
          ...(patch.role !== undefined ? { role: patch.role } : {}),
          ...(patch.plan !== undefined ? { plan: patch.plan } : {}),
        };
        if (Object.keys(settings).length > 0) await tx.update(profiles).set({ ...settings, updatedAt: new Date() }).where(eq(profiles.id, id));
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw new ApiError(409, "An account with this e-mail already exists", "EMAIL_TAKEN");
      throw error;
    }
    return this.get(id);
  }

  async remove(actorId: string, id: string): Promise<void> {
    if (id === actorId) throw new ApiError(400, "You cannot delete your own account here", "OWN_ACCOUNT");
    await this.get(id);
    await this.profile.deleteAccount(id);
  }

  private async get(id: string): Promise<AdminUser> {
    const [row] = await this.baseSelect().where(eq(user.id, id));
    if (!row) throw new ApiError(404, "Account not found", "NOT_FOUND");
    return row;
  }

  private baseSelect() {
    return this.db
      .select(columns)
      .from(user)
      .innerJoin(profiles, eq(profiles.id, user.id))
      .leftJoin(creditWallets, eq(creditWallets.userId, user.id));
  }
}

const normalizeEmail = (email: string) => email.trim().toLowerCase();
