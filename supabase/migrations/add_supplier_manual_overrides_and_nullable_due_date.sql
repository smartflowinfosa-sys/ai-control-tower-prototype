-- Addmanual override columns to public.suppliers and flexible payment columns to public.po_payments
ALTER TABLE public.suppliers
  ADD COLUMN IF NOT EXISTS manual_balance_due NUMERIC DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS manual_remaining_units NUMERIC DEFAULT NULL;

ALTER TABLE public.po_payments
  ALTER COLUMN due_date DROP NOT NULL,
  ALTER COLUMN po_number DROP NOT NULL,
  ADD COLUMN IF NOT EXISTS reference_type TEXT DEFAULT 'po',
  ADD COLUMN IF NOT EXISTS payment_method TEXT DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS attachment_url TEXT DEFAULT NULL;
