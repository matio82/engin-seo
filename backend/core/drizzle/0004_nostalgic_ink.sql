CREATE TABLE "ai_analyses" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"audit_id" uuid NOT NULL,
	"task_type" text NOT NULL,
	"input_hash" text NOT NULL,
	"model_name" text NOT NULL,
	"model_version" text NOT NULL,
	"prompt_version" text NOT NULL,
	"status" text NOT NULL,
	"output_json" jsonb,
	"guard_warnings" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"error_message" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "max_ai_calls_per_month" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "workspaces" ADD COLUMN "ai_monthly_token_cap" integer DEFAULT 500000 NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ai_analyses" ADD CONSTRAINT "ai_analyses_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_analyses_lookup_idx" ON "ai_analyses" USING btree ("workspace_id","audit_id","task_type","input_hash");--> statement-breakpoint
CREATE INDEX "ai_analyses_quota_idx" ON "ai_analyses" USING btree ("workspace_id","created_at");