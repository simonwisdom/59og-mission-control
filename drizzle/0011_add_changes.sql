CREATE TABLE "changes" (
	"id" serial PRIMARY KEY NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"who" text,
	"via" text NOT NULL,
	"kind" text NOT NULL,
	"target_id" integer NOT NULL,
	"action" text NOT NULL,
	"label" text NOT NULL,
	"fields" jsonb DEFAULT '{}'::jsonb NOT NULL
);
--> statement-breakpoint
CREATE INDEX "changes_kind_target_idx" ON "changes" USING btree ("kind","target_id");--> statement-breakpoint
CREATE INDEX "changes_at_idx" ON "changes" USING btree ("at");