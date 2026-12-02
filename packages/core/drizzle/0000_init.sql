CREATE TABLE "course_assessments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"course_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"name" text,
	"weight" double precision
);
--> statement-breakpoint
CREATE TABLE "course_history" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" uuid NOT NULL,
	"institution_id" uuid NOT NULL,
	"author" uuid NOT NULL,
	"at" timestamp (3) with time zone NOT NULL,
	"ops" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "course_prerequisites" (
	"course_id" uuid NOT NULL,
	"prerequisite_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	CONSTRAINT "course_prerequisites_course_id_prerequisite_id_pk" PRIMARY KEY("course_id","prerequisite_id")
);
--> statement-breakpoint
CREATE TABLE "courses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"institution_id" uuid NOT NULL,
	"title" text,
	"department" text,
	"level" text,
	"code" text,
	"credits" integer,
	"previous_codes" text[] DEFAULT '{}' NOT NULL,
	"programmes" text[] DEFAULT '{}' NOT NULL,
	"use_external_code" boolean DEFAULT false NOT NULL,
	"external_code" text,
	"total_weight" double precision DEFAULT 0 NOT NULL,
	"valid" boolean DEFAULT false NOT NULL,
	"validation_errors" text[] DEFAULT '{}' NOT NULL,
	"extra" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_by" uuid,
	"last_modified_by" uuid,
	"created_at" timestamp (3) with time zone,
	"updated_at" timestamp (3) with time zone
);
--> statement-breakpoint
CREATE TABLE "idempotency_keys" (
	"key" text PRIMARY KEY NOT NULL,
	"fingerprint" text NOT NULL,
	"course_id" uuid NOT NULL,
	"created_at" timestamp (3) with time zone NOT NULL
);
--> statement-breakpoint
CREATE TABLE "institutions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"name" text,
	"kind" text,
	"default_credits" integer,
	"use_external_code" boolean DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE "outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"occurred_at" timestamp (3) with time zone NOT NULL,
	"traceparent" text,
	"published_at" timestamp (3) with time zone,
	"attempts" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp (3) with time zone,
	"last_error" text
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"institution_ids" text[],
	"rights" jsonb
);
--> statement-breakpoint
ALTER TABLE "course_assessments" ADD CONSTRAINT "course_assessments_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_prerequisites" ADD CONSTRAINT "course_prerequisites_course_id_courses_id_fk" FOREIGN KEY ("course_id") REFERENCES "public"."courses"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "course_prerequisites" ADD CONSTRAINT "course_prerequisites_prerequisite_id_courses_id_fk" FOREIGN KEY ("prerequisite_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "courses" ADD CONSTRAINT "courses_institution_id_institutions_id_fk" FOREIGN KEY ("institution_id") REFERENCES "public"."institutions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_assessments_name_key" ON "course_assessments" USING btree ("course_id",lower("name"));--> statement-breakpoint
CREATE INDEX "course_history_course_idx" ON "course_history" USING btree ("course_id","at");--> statement-breakpoint
CREATE UNIQUE INDEX "courses_institution_code_key" ON "courses" USING btree ("institution_id","code") WHERE "courses"."code" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "courses_institution_external_code_key" ON "courses" USING btree ("institution_id","external_code") WHERE "courses"."external_code" is not null;--> statement-breakpoint
CREATE INDEX "courses_previous_codes_idx" ON "courses" USING gin ("previous_codes");--> statement-breakpoint
CREATE INDEX "outbox_pending_idx" ON "outbox" USING btree ("occurred_at") WHERE "outbox"."published_at" is null;