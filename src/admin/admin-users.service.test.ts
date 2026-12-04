import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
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

import { CreditsService } from "../credits/credits.service";
import type { Database } from "../db/client";
import { schema } from "../db/client";
import { user } from "../db/schema/auth";
import { creditWallets } from "../db/schema/credits";
import { profiles } from "../db/schema/profile";
import { ProfileService } from "../profile/profile.service";
import type { R2Service } from "../r2/r2.service";
import { AdminUsersService } from "./admin-users.service";

// Account management for the admin page, against a real Postgres (PGlite) with the real migrations.
let client: PGlite;
let db: Database;
let service: AdminUsersService;

const fakeR2 = { publicUrl: () => null, deletePrefix: async () => {} } as unknown as R2Service;

beforeAll(async () => {
  client = new PGlite();
  const pg = drizzle(client, { schema });
  await migrate(pg, { migrationsFolder: "drizzle" });
  db = pg as unknown as Database;
  service = new AdminUsersService(db, new ProfileService(db, fakeR2, new CreditsService(db)));
  await db.insert(user).values({ id: "boss", name: "Boss", email: "boss@test.local" });
  await db.insert(profiles).values({ id: "boss", role: "admin" });
  await db.insert(creditWallets).values({ userId: "boss", balance: 7 });
});

afterAll(async () => {
  await client.close();
});

describe("creating an account", () => {
  it("makes the user, the profile and the wallet, on the free trial with the user role by default", async () => {
    const made = await service.create({ email: "  Ann@Test.Local ", name: "Ann" });
    expect(made).toMatchObject({ email: "ann@test.local", name: "Ann", role: "user", plan: "free_trial", balance: 0 });
    expect(await db.query.profiles.findFirst({ where: eq(profiles.id, made.id) })).toMatchObject({ displayName: "Ann" });
    expect(await db.query.creditWallets.findFirst({ where: eq(creditWallets.userId, made.id) })).toBeTruthy();
  });

  it("can start with a role and a plan", async () => {
    const made = await service.create({ email: "cat@test.local", name: "Cat", role: "creator", plan: "lifetime" });
    expect(made).toMatchObject({ role: "creator", plan: "lifetime" });
  });

  it("refuses an e-mail that is taken, whatever its case, and leaves no half-made account", async () => {
    await expect(service.create({ email: "ANN@test.local", name: "Other" })).rejects.toMatchObject({ status: 409 });
    const rows = await db.select().from(user).where(eq(user.email, "ann@test.local"));
    expect(rows).toHaveLength(1);
  });
});

describe("listing accounts", () => {
  it("shows the balance and pages with a cursor, newest first", async () => {
    const first = await service.list({ limit: 2 });
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const all = await service.list({ limit: 100 });
    expect(all.nextCursor).toBeNull();
    expect(all.items.find((u) => u.id === "boss")).toMatchObject({ balance: 7, role: "admin" });
  });

  it("searches the e-mail and the name, and treats % and _ as plain characters", async () => {
    expect((await service.list({ q: "CAT@", limit: 10 })).items.map((u) => u.email)).toEqual(["cat@test.local"]);
    expect((await service.list({ q: "boss", limit: 10 })).items).toHaveLength(1);
    expect((await service.list({ q: "%", limit: 10 })).items).toHaveLength(0);
    expect((await service.list({ q: "nobody", limit: 10 })).items).toHaveLength(0);
  });
});

describe("editing an account", () => {
  it("grants a plan and changes the role, the name and the e-mail", async () => {
    const { id } = await service.create({ email: "dan@test.local", name: "Dan" });
    const edited = await service.update("boss", id, { plan: "lifetime", role: "creator", name: "Daniel", email: "Daniel@Test.local" });
    expect(edited).toMatchObject({ plan: "lifetime", role: "creator", name: "Daniel", email: "daniel@test.local" });
    expect((await db.query.profiles.findFirst({ where: eq(profiles.id, id) }))?.displayName).toBe("Daniel");
  });

  it("changes nothing for an empty patch", async () => {
    const { id } = await service.create({ email: "eve@test.local", name: "Eve" });
    expect(await service.update("boss", id, {})).toMatchObject({ name: "Eve", role: "user", plan: "free_trial" });
  });

  it("refuses an e-mail that another account has, and keeps the other fields as they were", async () => {
    const { id } = await service.create({ email: "fay@test.local", name: "Fay" });
    await expect(service.update("boss", id, { email: "boss@test.local", plan: "lifetime" })).rejects.toMatchObject({ status: 409 });
    expect(await service.update("boss", id, {})).toMatchObject({ plan: "free_trial", email: "fay@test.local" });
  });

  it("does not let an admin change their own role, but lets them change their own plan", async () => {
    await expect(service.update("boss", "boss", { role: "user" })).rejects.toMatchObject({ status: 400, response: { error: { code: "OWN_ROLE" } } });
    expect((await service.update("boss", "boss", { role: "admin", plan: "lifetime" })).plan).toBe("lifetime");
  });

  it("is not found for an account that does not exist", async () => {
    await expect(service.update("boss", "nobody", { plan: "lifetime" })).rejects.toMatchObject({ status: 404 });
  });
});

describe("deleting an account", () => {
  it("removes the user and everything that hangs on it", async () => {
    const { id } = await service.create({ email: "gus@test.local", name: "Gus" });
    await service.remove("boss", id);
    expect(await db.query.user.findFirst({ where: eq(user.id, id) })).toBeUndefined();
    expect(await db.query.profiles.findFirst({ where: eq(profiles.id, id) })).toBeUndefined();
    expect(await db.query.creditWallets.findFirst({ where: eq(creditWallets.userId, id) })).toBeUndefined();
  });

  it("does not let an admin delete their own account", async () => {
    await expect(service.remove("boss", "boss")).rejects.toMatchObject({ status: 400, response: { error: { code: "OWN_ACCOUNT" } } });
    expect(await db.query.user.findFirst({ where: eq(user.id, "boss") })).toBeTruthy();
  });

  it("is not found twice", async () => {
    await expect(service.remove("boss", "nobody")).rejects.toMatchObject({ status: 404 });
  });
});
