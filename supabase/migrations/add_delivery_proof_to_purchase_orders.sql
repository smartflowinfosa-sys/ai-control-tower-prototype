-- Add Driver Delivery Proof columns to public.purchase_orders
ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS delivery_token TEXT,
  ADD COLUMN IF NOT EXISTS arrival_photo_url TEXT,
  ADD COLUMN IF NOT EXISTS arrival_gps TEXT,
  ADD COLUMN IF NOT EXISTS arrived_at TIMESTAMPTZ;

CREATE INDEX IF NOT EXISTS idx_purchase_orders_delivery_token
  ON public.purchase_orders (delivery_token);

-- Backfill unique delivery_token per po_number for existing rows missing a token
WITH tokens AS (
  SELECT
    po_number,
    substr(md5(po_number || '-' || gen_random_uuid()::text), 1, 16) AS gen_token
  FROM (SELECT DISTINCT po_number FROM public.purchase_orders WHERE delivery_token IS NULL) sub
)
UPDATE public.purchase_orders po
SET delivery_token = t.gen_token
FROM tokens t
WHERE po.po_number = t.po_number
  AND po.delivery_token IS NULL;

-- Create public Supabase Storage bucket for driver delivery proof photos
INSERT INTO storage.buckets (id, name, public)
VALUES ('delivery-proofs', 'delivery-proofs', true)
ON CONFLICT (id) DO NOTHING;
