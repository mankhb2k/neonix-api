CREATE TABLE "subscription_plans" (
	"plan_id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"price_vnd" integer NOT NULL,
	"period" text NOT NULL,
	"active" boolean DEFAULT true NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "subscription_plans_price_check" CHECK ("subscription_plans"."price_vnd" > 0),
	CONSTRAINT "subscription_plans_period_check" CHECK ("subscription_plans"."period" in ('year', 'month'))
);
--> statement-breakpoint
INSERT INTO "subscription_plans" ("plan_id", "name", "price_vnd", "period", "active", "sort_order") VALUES ('annual', 'Annual plan', 499000, 'year', true, 1);
