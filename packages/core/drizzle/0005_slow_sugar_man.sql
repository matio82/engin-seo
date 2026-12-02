CREATE TABLE "gsc_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"google_email" text NOT NULL,
	"gsc_property_url" text,
	"permission_level" text DEFAULT 'unknown' NOT NULL,
	"available_properties" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"encrypted_refresh_token" text NOT NULL,
	"encrypted_access_token" text,
	"access_token_expires_at" timestamp with time zone,
	"scopes" text NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_sync_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsc_search_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"sync_batch_id" uuid NOT NULL,
	"date_range_start" text NOT NULL,
	"date_range_end" text NOT NULL,
	"page_url" text NOT NULL,
	"normalized_url" text NOT NULL,
	"query" text,
	"clicks" integer DEFAULT 0 NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"ctr" double precision DEFAULT 0 NOT NULL,
	"position" double precision DEFAULT 0 NOT NULL,
	"synced_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "gsc_url_inspections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"page_url" text NOT NULL,
	"normalized_url" text NOT NULL,
	"verdict" text NOT NULL,
	"coverage_state" text NOT NULL,
	"indexing_state" text,
	"robots_txt_state" text,
	"google_canonical" text,
	"user_canonical" text,
	"last_crawl_time" timestamp with time zone,
	"inspected_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "site_onboarding_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"created_by_user_id" uuid,
	"token_hash" text NOT NULL,
	"recipient_label" text,
	"allowed_scopes" jsonb DEFAULT '["gsc_connect","verify_domain"]'::jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gsc_connections" ADD CONSTRAINT "gsc_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_connections" ADD CONSTRAINT "gsc_connections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_search_metrics" ADD CONSTRAINT "gsc_search_metrics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_search_metrics" ADD CONSTRAINT "gsc_search_metrics_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_url_inspections" ADD CONSTRAINT "gsc_url_inspections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "gsc_url_inspections" ADD CONSTRAINT "gsc_url_inspections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_onboarding_invites" ADD CONSTRAINT "site_onboarding_invites_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_onboarding_invites" ADD CONSTRAINT "site_onboarding_invites_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "site_onboarding_invites" ADD CONSTRAINT "site_onboarding_invites_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_connections_site_unique_idx" ON "gsc_connections" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "gsc_connections_workspace_idx" ON "gsc_connections" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "gsc_search_metrics_site_synced_idx" ON "gsc_search_metrics" USING btree ("workspace_id","site_id","synced_at");--> statement-breakpoint
CREATE INDEX "gsc_search_metrics_url_idx" ON "gsc_search_metrics" USING btree ("site_id","normalized_url");--> statement-breakpoint
CREATE UNIQUE INDEX "gsc_url_inspections_site_url_idx" ON "gsc_url_inspections" USING btree ("site_id","normalized_url");--> statement-breakpoint
CREATE INDEX "gsc_url_inspections_workspace_idx" ON "gsc_url_inspections" USING btree ("workspace_id","site_id");--> statement-breakpoint
CREATE UNIQUE INDEX "site_onboarding_invites_token_unique_idx" ON "site_onboarding_invites" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "site_onboarding_invites_site_idx" ON "site_onboarding_invites" USING btree ("workspace_id","site_id");