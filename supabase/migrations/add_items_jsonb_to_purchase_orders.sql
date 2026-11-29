-- Add optional JSONB `items` summary payload column for consolidated multi-item Purchase Orders
ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS items JSONB;
