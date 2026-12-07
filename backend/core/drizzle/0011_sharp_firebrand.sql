CREATE TABLE "gsc_sync_batches" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"date_range_start" text NOT NULL,
	"date_range_end" text NOT NULL,
	"status" text NOT NULL,
	"metrics_count" integer DEFAULT 0 NOT NULL,
	"inspections_count" integer DEFAULT 0 NOT NULL,
	"inspections_requested" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"fetched_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer DEFAULT 1 NOT NULL,
	"reset_at" timestamp with time zone NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
DROP INDEX "gsc_url_inspections_site_url_idx";--> statement-breakpoint
ALTER TABLE "gsc_url_inspections" ADD COLUMN "sync_batch_id" uuid;--> statement-breakpoint
ALTER TABLE "gsc_sync_batches" ADD CONSTRAINT "gsc_sync_batches_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_sync_batches" ADD CONSTRAINT "gsc_sync_batches_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gsc_sync_batches_site_fetched_idx" ON "gsc_sync_batches" USING btree ("workspace_id","site_id","fetched_at");--> statement-breakpoint
CREATE INDEX "rate_limits_reset_idx" ON "rate_limits" USING btree ("reset_at");--> statement-breakpoint
CREATE INDEX "gsc_search_metrics_batch_idx" ON "gsc_search_metrics" USING btree ("sync_batch_id");--> statement-breakpoint
CREATE INDEX "gsc_url_inspections_batch_idx" ON "gsc_url_inspections" USING btree ("sync_batch_id");--> statement-breakpoint
CREATE INDEX "gsc_url_inspections_site_url_idx" ON "gsc_url_inspections" USING btree ("site_id","normalized_url","inspected_at");