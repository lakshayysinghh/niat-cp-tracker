ALTER TABLE "attendance" ALTER COLUMN "status" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance" ADD COLUMN "note" text;