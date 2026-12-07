CREATE TABLE "competitor_benchmarks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"competitor_url" text NOT NULL,
	"competitor_domain" text NOT NULL,
	"status_code" integer,
	"title" text,
	"meta_description" text,
	"word_count" integer DEFAULT 0 NOT NULL,
	"h1_count" integer DEFAULT 0 NOT NULL,
	"h2_count" integer DEFAULT 0 NOT NULL,
	"images_count" integer DEFAULT 0 NOT NULL,
	"images_missing_alt" integer DEFAULT 0 NOT NULL,
	"internal_links_count" integer DEFAULT 0 NOT NULL,
	"external_links_count" integer DEFAULT 0 NOT NULL,
	"structured_data_types" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"structured_data_errors" integer DEFAULT 0 NOT NULL,
	"structured_data_issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"response_time_ms" integer,
	"comparison_summary" jsonb NOT NULL,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wp_cms_change_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"connection_id" uuid NOT NULL,
	"resource_type" text NOT NULL,
	"wp_object_id" integer NOT NULL,
	"resource_url" text NOT NULL,
	"resource_title" text NOT NULL,
	"field_key" text NOT NULL,
	"original_value" text,
	"proposed_value" text NOT NULL,
	"rationale" text NOT NULL,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"applied_by_user_id" uuid,
	"applied_at" timestamp with time zone,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "wp_cms_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"wp_site_url" text NOT NULL,
	"username" text NOT NULL,
	"encrypted_app_password" text NOT NULL,
	"seo_plugin" text DEFAULT 'unknown' NOT NULL,
	"woocommerce_active" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_synced_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "competitor_benchmarks" ADD CONSTRAINT "competitor_benchmarks_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "competitor_benchmarks" ADD CONSTRAINT "competitor_benchmarks_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_change_proposals" ADD CONSTRAINT "wp_cms_change_proposals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_change_proposals" ADD CONSTRAINT "wp_cms_change_proposals_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_change_proposals" ADD CONSTRAINT "wp_cms_change_proposals_connection_id_wp_cms_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."wp_cms_connections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_change_proposals" ADD CONSTRAINT "wp_cms_change_proposals_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_change_proposals" ADD CONSTRAINT "wp_cms_change_proposals_applied_by_user_id_users_id_fk" FOREIGN KEY ("applied_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_connections" ADD CONSTRAINT "wp_cms_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "wp_cms_connections" ADD CONSTRAINT "wp_cms_connections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "competitor_benchmarks_site_idx" ON "competitor_benchmarks" USING btree ("workspace_id","site_id","measured_at");--> statement-breakpoint
CREATE INDEX "wp_cms_proposals_site_created_idx" ON "wp_cms_change_proposals" USING btree ("workspace_id","site_id","created_at");--> statement-breakpoint
CREATE INDEX "wp_cms_proposals_conn_idx" ON "wp_cms_change_proposals" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "wp_cms_connections_site_idx" ON "wp_cms_connections" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "wp_cms_connections_workspace_idx" ON "wp_cms_connections" USING btree ("workspace_id","site_id");