import { PGlite } from "@electric-sql/pglite";
import { plainToInstance } from "class-transformer";
import { validate } from "class-validator";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://unused",
    BETTER_AUTH_SECRET: "test",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
  });
});

import type { Database } from "../db/client";
import { schema } from "../db/client";
import { subscriptionPlans } from "../db/schema/plans";
import { UpsertPlanDto } from "./plans.controller";
import { PlansService } from "./plans.service";

// The plan list and its admin changes, against a real Postgres (PGlite) with the real migrations.
let client: PGlite;
let db: Database;
let service: PlansService;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client, { schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;
  service = new PlansService(db);
});

afterAll(async () => {
  await client.close();
});

// Every test starts from the migration's data: one annual plan at 499.000 VND.
beforeEach(async () => {
  await db.delete(subscriptionPlans);
  await db.insert(subscriptionPlans).values({ planId: "annual", name: "Annual plan", priceVnd: 499_000, period: "year", sortOrder: 1 });
});

describe("public list", () => {
  it("has the annual plan at 499.000 VND a year, without admin fields", async () => {
    const { items } = await service.listActive();
    expect(items).toEqual([{ planId: "annual", name: "Annual plan", priceVnd: 499_000, currency: "VND", period: "year" }]);
  });

  it("is empty when no plan is on sale", async () => {
    await service.upsert("annual", { name: "Annual plan", priceVnd: 499_000, period: "year", active: false });
    expect((await service.listActive()).items).toEqual([]);
    expect((await service.listAll()).items).toHaveLength(1);
  });

  it("lists several plans by sort order, then by id", async () => {
    await service.upsert("monthly", { name: "Monthly plan", priceVnd: 59_000, period: "month", sortOrder: 0 });
    await service.upsert("b-plan", { name: "B", priceVnd: 1, period: "year", sortOrder: 1 });
    const ids = (await service.listActive()).items.map((item) => item.planId);
    expect(ids).toEqual(["monthly", "annual", "b-plan"]);
  });
});

describe("migration data", () => {
  it("is the annual plan on sale at 499.000 VND", async () => {
    const fresh = new PGlite();
    const pg = drizzle(fresh, { schema });
    await migrate(pg, { migrationsFolder: "drizzle" });
    const rows = await pg.select().from(subscriptionPlans).where(eq(subscriptionPlans.planId, "annual"));
    expect(rows).toMatchObject([{ priceVnd: 499_000, period: "year", active: true }]);
    await fresh.close();
  });
});

describe("upsert", () => {
  it("changes the price of a plan without making a second row", async () => {
    await service.upsert("annual", { name: "Annual plan", priceVnd: 599_000, period: "year" });
    await service.upsert("annual", { name: "Annual plan", priceVnd: 599_000, period: "year" });
    const { items } = await service.listAll();
    expect(items).toHaveLength(1);
    expect(items[0].priceVnd).toBe(599_000);
  });

  it("puts a plan back on sale", async () => {
    await service.upsert("annual", { name: "Annual plan", priceVnd: 499_000, period: "year", active: false });
    await service.upsert("annual", { name: "Annual plan", priceVnd: 499_000, period: "year", active: true });
    expect((await service.listActive()).items).toHaveLength(1);
  });

  it("accepts the lowest price, 1 VND", async () => {
    const row = await service.upsert("tiny", { name: "Tiny", priceVnd: 1, period: "month" });
    expect(row.priceVnd).toBe(1);
  });

  it("refuses a price of zero or less, and a period that is not year or month (the table checks them)", async () => {
    await expect(service.upsert("free", { name: "Free", priceVnd: 0, period: "year" })).rejects.toThrow();
    await expect(service.upsert("free", { name: "Free", priceVnd: -5, period: "year" })).rejects.toThrow();
    await expect(service.upsert("weekly", { name: "Weekly", priceVnd: 10_000, period: "week" as "year" })).rejects.toThrow();
    expect((await service.listAll()).items.map((item) => item.planId)).toEqual(["annual"]);
  });

  it.each(["", "Annual", "1plan", "has space", "a".repeat(33), "annual/../x"])("refuses the plan id %j with INVALID_PLAN_ID", async (planId) => {
    await expect(service.upsert(planId, { name: "X", priceVnd: 1000, period: "year" })).rejects.toMatchObject({
      response: { error: { code: "INVALID_PLAN_ID" } },
    });
  });
});

describe("admin request body", () => {
  const check = async (body: object) => validate(plainToInstance(UpsertPlanDto, body));

  it("accepts a plan", async () => {
    expect(await check({ name: "Annual plan", priceVnd: 499000, period: "year" })).toEqual([]);
    expect(await check({ name: "Annual plan", priceVnd: "499000", period: "year", active: false, sortOrder: 2 })).toEqual([]);
  });

  it.each([
    ["a price of zero", { name: "A", priceVnd: 0, period: "year" }],
    ["a fractional price", { name: "A", priceVnd: 1.5, period: "year" }],
    ["a price over the limit", { name: "A", priceVnd: 100_000_001, period: "year" }],
    ["no price", { name: "A", period: "year" }],
    ["an empty name", { name: "", priceVnd: 1000, period: "year" }],
    ["a long name", { name: "x".repeat(81), priceVnd: 1000, period: "year" }],
    ["an unknown period", { name: "A", priceVnd: 1000, period: "week" }],
  ])("refuses %s", async (_label, body) => {
    expect((await check(body)).length).toBeGreaterThan(0);
  });
});
