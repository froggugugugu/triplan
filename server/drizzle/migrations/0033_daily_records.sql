-- 日次の作業記録（ARCH_daily-time-records.md §5.2.3・§16）
--
-- 1担当者に紐づくユーザーを1人に限る部分uniqueを張る。既存環境で同じ担当者に複数の
-- ユーザーが紐づいていると作成に失敗するため、先に検出して分かるエラーで止める
-- （自動では解除しない。どのユーザーを残すかは管理者が決める）
DO $$
DECLARE
  duplicated text;
BEGIN
  SELECT string_agg(member_id::text, ', ') INTO duplicated
  FROM (
    SELECT member_id FROM "users"
    WHERE member_id IS NOT NULL
    GROUP BY member_id HAVING count(*) > 1
  ) d;
  IF duplicated IS NOT NULL THEN
    RAISE EXCEPTION '同じ担当者に複数のユーザーが紐づいています（member_id: %）。ユーザー管理画面で紐づけを1人に絞ってから、マイグレーションを再実行してください', duplicated;
  END IF;
END $$;
--> statement-breakpoint
CREATE TABLE "daily_record_managed_months" (
	"member_id" uuid NOT NULL,
	"month" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_record_managed_months_member_id_month_pk" PRIMARY KEY("member_id","month"),
	CONSTRAINT "daily_record_managed_months_month_check" CHECK ("daily_record_managed_months"."month" ~ '^\d{4}-(0[1-9]|1[0-2])$')
);
--> statement-breakpoint
CREATE TABLE "daily_record_reconcile_state" (
	"id" smallint PRIMARY KEY NOT NULL,
	"reconciled_as_of" date,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_record_reconcile_state_singleton" CHECK ("daily_record_reconcile_state"."id" = 1)
);
--> statement-breakpoint
CREATE TABLE "daily_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"member_id" uuid NOT NULL,
	"project_id" uuid,
	"work_date" date NOT NULL,
	"start_minute" integer NOT NULL,
	"end_minute" integer NOT NULL,
	"note" text,
	"note_author_user_id" uuid,
	"entered_by_user_id" uuid,
	"entered_by_name" text,
	"entered_as_proxy" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "daily_records_start_minute_check" CHECK ("daily_records"."start_minute" BETWEEN 0 AND 1425 AND "daily_records"."start_minute" % 15 = 0),
	CONSTRAINT "daily_records_end_minute_check" CHECK ("daily_records"."end_minute" > "daily_records"."start_minute" AND "daily_records"."end_minute" % 15 = 0 AND "daily_records"."end_minute" - "daily_records"."start_minute" <= 44640),
	CONSTRAINT "daily_records_note_length_check" CHECK (char_length("daily_records"."note") <= 4000)
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "system_kind" text;--> statement-breakpoint
ALTER TABLE "daily_record_managed_months" ADD CONSTRAINT "daily_record_managed_months_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_records" ADD CONSTRAINT "daily_records_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "daily_records" ADD CONSTRAINT "daily_records_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "daily_records_member_date_idx" ON "daily_records" USING btree ("member_id","work_date");--> statement-breakpoint
CREATE INDEX "daily_records_project_idx" ON "daily_records" USING btree ("project_id");--> statement-breakpoint
CREATE UNIQUE INDEX "projects_unplanned_work_per_parent" ON "projects" USING btree ("parent_id") WHERE "projects"."system_kind" = 'unplanned_work';--> statement-breakpoint
CREATE UNIQUE INDEX "users_member_id_unique" ON "users" USING btree ("member_id") WHERE "users"."member_id" IS NOT NULL;--> statement-breakpoint
-- 同じ担当者の枠は時間が重ならない（D20: 1人の実行時間は同時に2つへ使えない）。
-- 開始日が違う枠同士（日をまたぐ枠と翌日の枠）も比べられるよう、1970-01-01の0時からの
-- 分へ直した半開区間 [start, end) で排他する。境界が接するだけの枠は許す。
-- drizzle-kitは排他制約を表現できないため手書き（schema.tsのコメント参照）
CREATE EXTENSION IF NOT EXISTS btree_gist;--> statement-breakpoint
ALTER TABLE "daily_records" ADD CONSTRAINT "daily_records_no_overlap" EXCLUDE USING gist (
	"member_id" WITH =,
	int8range(
		("work_date" - DATE '1970-01-01')::bigint * 1440 + "start_minute",
		("work_date" - DATE '1970-01-01')::bigint * 1440 + "end_minute"
	) WITH &&
);
