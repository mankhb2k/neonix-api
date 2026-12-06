import { sql } from "drizzle-orm";
import { boolean, check, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

// What can be bought: `priceVnd` is the price of one `period`, in đồng. The admin changes it; the public list reads it.
export const subscriptionPlans = pgTable(
  "subscription_plans",
  {
    planId: text("plan_id").primaryKey(),
    name: text("name").notNull(),
    priceVnd: integer("price_vnd").notNull(),
    period: text("period").notNull(),
    active: boolean("active").notNull().default(true),
    sortOrder: integer("sort_order").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check("subscription_plans_price_check", sql`${table.priceVnd} > 0`),
    check("subscription_plans_period_check", sql`${table.period} in ('year', 'month')`),
  ],
);
