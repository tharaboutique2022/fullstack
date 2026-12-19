-- AlterEnum (kept in its own migration: a new enum value cannot be used in the transaction that adds it)
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'return';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'review';
ALTER TYPE "NotificationType" ADD VALUE IF NOT EXISTS 'reminder';
