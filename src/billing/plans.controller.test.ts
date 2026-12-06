import { PGlite } from "@electric-sql/pglite";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  Object.assign(process.env, {
    DATABASE_URL: "postgres://unused",
    BETTER_AUTH_SECRET: "test",
    GOOGLE_CLIENT_ID: "test",
    GOOGLE_CLIENT_SECRET: "test",
  });
});

import { schema } from "../db/client";
import { DATABASE } from "../db/database.module";
import { PlansController } from "./plans.controller";
import { PlansService } from "./plans.service";

// The public route over real HTTP: no sign-in, the price from the migration, a short cache.
let client: PGlite;
let app: INestApplication;
let base: string;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client, { schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  const module = await Test.createTestingModule({
    controllers: [PlansController],
    providers: [PlansService, { provide: DATABASE, useValue: pg }],
  }).compile();
  app = module.createNestApplication();
  await app.listen(0);
  base = await app.getUrl();
});

afterAll(async () => {
  await app.close();
  await client.close();
});

describe("GET /v1/plans", () => {
  it("answers without a sign-in with the annual plan at 499.000 VND and may be cached for a minute", async () => {
    const response = await fetch(`${base}/v1/plans`);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("public, max-age=60");
    expect(await response.json()).toEqual({
      items: [{ planId: "annual", name: "Annual plan", priceVnd: 499000, currency: "VND", period: "year" }],
    });
  });
});
