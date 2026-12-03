-- Per-user encrypted Anthropic API keys (BYOK), shared across website and MuseScore plugin.
CREATE TABLE "user_llm_keys" (
    "user_id" UUID NOT NULL,
    "encrypted_key" TEXT NOT NULL,
    "key_last4" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_llm_keys_pkey" PRIMARY KEY ("user_id")
);

ALTER TABLE "user_llm_keys"
    ADD CONSTRAINT "user_llm_keys_user_id_fkey"
    FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Deny direct Data API access; all reads/writes go through the server's Prisma client.
ALTER TABLE "user_llm_keys" ENABLE ROW LEVEL SECURITY;
