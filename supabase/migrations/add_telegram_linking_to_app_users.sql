-- Add Telegram Bot linking columns to public.app_users
ALTER TABLE public.app_users
  ADD COLUMN IF NOT EXISTS telegram_chat_id TEXT,
  ADD COLUMN IF NOT EXISTS telegram_username TEXT,
  ADD COLUMN IF NOT EXISTS telegram_link_code TEXT,
  ADD COLUMN IF NOT EXISTS telegram_link_expires_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_app_users_telegram_chat_id
  ON public.app_users (telegram_chat_id)
  WHERE telegram_chat_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_app_users_telegram_link_code
  ON public.app_users (telegram_link_code)
  WHERE telegram_link_code IS NOT NULL;
