CREATE TABLE "page_speed_metrics" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"audit_id" uuid NOT NULL,
	"page_url" text NOT NULL,
	"normalized_url" text NOT NULL,
	"strategy" text NOT NULL,
	"metric_source" text NOT NULL,
	"performance_score" integer,
	"seo_score" integer,
	"accessibility_score" integer,
	"lcp_ms" double precision,
	"cls" double precision,
	"inp_ms" double precision,
	"tbt_ms" double precision,
	"fcp_ms" double precision,
	"ttfb_ms" double precision,
	"is_crawlable" boolean,
	"rendered_canonical" text,
	"lcp_element" text,
	"opportunities" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"measured_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "page_speed_metrics" ADD CONSTRAINT "page_speed_metrics_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_speed_metrics" ADD CONSTRAINT "page_speed_metrics_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "page_speed_metrics" ADD CONSTRAINT "page_speed_metrics_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "page_speed_metrics_site_measured_idx" ON "page_speed_metrics" USING btree ("workspace_id","site_id","measured_at");--> statement-breakpoint
CREATE INDEX "page_speed_metrics_url_strategy_idx" ON "page_speed_metrics" USING btree ("site_id","normalized_url","strategy");