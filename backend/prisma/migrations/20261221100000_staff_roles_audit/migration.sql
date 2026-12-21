-- Staff roles: the single 'admin' role is replaced by owner / manager / staff. Existing admins become owners.
ALTER TYPE "UserRole" RENAME TO "UserRole_old";
CREATE TYPE "UserRole" AS ENUM ('user', 'owner', 'manager', 'staff');
ALTER TABLE "users" ALTER COLUMN "role" DROP DEFAULT;
ALTER TABLE "users" ALTER COLUMN "role" TYPE "UserRole"
  USING (CASE "role"::text WHEN 'admin' THEN 'owner' ELSE "role"::text END)::"UserRole";
ALTER TABLE "users" ALTER COLUMN "role" SET DEFAULT 'user';
DROP TYPE "UserRole_old";

ALTER TABLE "users" ADD COLUMN "deactivated_at" TIMESTAMP(3);

CREATE TABLE "audit_logs" (
  "id" TEXT NOT NULL,
  "actor_id" TEXT,
  "actor_name" TEXT NOT NULL,
  "actor_role" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "entity" TEXT NOT NULL,
  "entity_id" TEXT,
  "summary" JSONB NOT NULL,
  "money_action" BOOLEAN NOT NULL DEFAULT false,
  "ip" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at");
CREATE INDEX "audit_logs_entity_entity_id_idx" ON "audit_logs"("entity", "entity_id");
CREATE INDEX "audit_logs_actor_id_idx" ON "audit_logs"("actor_id");
