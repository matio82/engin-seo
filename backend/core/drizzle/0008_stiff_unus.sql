CREATE TABLE "code_fix_proposals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"audit_id" uuid NOT NULL,
	"snapshot_id" uuid NOT NULL,
	"finding_id" uuid,
	"rule_id" text NOT NULL,
	"title" text NOT NULL,
	"rationale" text NOT NULL,
	"file_path" text NOT NULL,
	"change_type" text NOT NULL,
	"original_content" text,
	"proposed_content" text NOT NULL,
	"unified_diff" text NOT NULL,
	"base_content_sha256" text,
	"status" text DEFAULT 'pending_review' NOT NULL,
	"reviewed_by_user_id" uuid,
	"reviewed_at" timestamp with time zone,
	"rejection_reason" text,
	"pr_number" integer,
	"pr_url" text,
	"pr_branch" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_audit_id_audits_id_fk" FOREIGN KEY ("audit_id") REFERENCES "public"."audits"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_snapshot_id_code_snapshots_id_fk" FOREIGN KEY ("snapshot_id") REFERENCES "public"."code_snapshots"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_finding_id_findings_id_fk" FOREIGN KEY ("finding_id") REFERENCES "public"."findings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "code_fix_proposals" ADD CONSTRAINT "code_fix_proposals_reviewed_by_user_id_users_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "code_fix_proposals_site_created_idx" ON "code_fix_proposals" USING btree ("workspace_id","site_id","created_at");--> statement-breakpoint
CREATE INDEX "code_fix_proposals_audit_idx" ON "code_fix_proposals" USING btree ("audit_id");