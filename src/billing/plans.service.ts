import { Inject, Injectable } from "@nestjs/common";
import { asc, eq } from "drizzle-orm";
import { ApiError } from "../common/api-error";
import type { Database } from "../db/client";
import { DATABASE } from "../db/database.module";
import { subscriptionPlans } from "../db/schema/plans";

export const PLAN_PERIODS = ["year", "month"] as const;
export type PlanPeriod = (typeof PLAN_PERIODS)[number];

const PLAN_ID = /^[a-z][a-z0-9_-]{0,31}$/;

export type PlanInput = { name: string; priceVnd: number; period: PlanPeriod; active?: boolean; sortOrder?: number };

@Injectable()
export class PlansService {
  constructor(@Inject(DATABASE) private readonly db: Database) {}

  /** The public price list: only plans on sale, without admin fields. */
  async listActive() {
    const rows = await this.db.select().from(subscriptionPlans).where(eq(subscriptionPlans.active, true)).orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.planId));
    return { items: rows.map((row) => ({ planId: row.planId, name: row.name, priceVnd: row.priceVnd, currency: "VND" as const, period: row.period })) };
  }

  async listAll() {
    return { items: await this.db.select().from(subscriptionPlans).orderBy(asc(subscriptionPlans.sortOrder), asc(subscriptionPlans.planId)) };
  }

  /** Creates the plan or changes it; `active: false` takes it off the public list. */
  async upsert(planId: string, input: PlanInput) {
    if (!PLAN_ID.test(planId)) throw new ApiError(400, "Invalid plan id", "INVALID_PLAN_ID");
    const values = { name: input.name, priceVnd: input.priceVnd, period: input.period, active: input.active ?? true, sortOrder: input.sortOrder ?? 0, updatedAt: new Date() };
    const [row] = await this.db
      .insert(subscriptionPlans)
      .values({ planId, ...values })
      .onConflictDoUpdate({ target: subscriptionPlans.planId, set: values })
      .returning();
    return row;
  }
}
