CREATE TABLE "github_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"site_id" uuid NOT NULL,
	"github_login" text NOT NULL,
	"installation_id" text,
	"selected_repo_full_name" text,
	"selected_branch" text,
	"available_repos" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"encrypted_refresh_token" text,
	"encrypted_access_token" text NOT NULL,
	"access_token_expires_at" timestamp with time zone,
	"last_commit_sha" text,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_analyzed_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "github_connections" ADD CONSTRAINT "github_connections_site_id_sites_id_fk" FOREIGN KEY ("site_id") REFERENCES "public"."sites"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "github_connections_site_unique_idx" ON "github_connections" USING btree ("site_id");--> statement-breakpoint
CREATE INDEX "github_connections_workspace_idx" ON "github_connections" USING btree ("workspace_id");