-- MSG91 OTP widget access tokens that were already presented (task 6.2). Only a SHA-256 hash of the token is stored.
CREATE TABLE "widget_tokens" (
    "token_hash" TEXT NOT NULL,
    "phone" TEXT,
    "user_id" TEXT,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumed_at" TIMESTAMP(3),

    CONSTRAINT "widget_tokens_pkey" PRIMARY KEY ("token_hash")
);

CREATE INDEX "widget_tokens_expires_at_idx" ON "widget_tokens"("expires_at");
