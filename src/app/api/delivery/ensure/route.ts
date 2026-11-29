import { NextResponse } from 'next/server';
import { revalidateTag } from 'next/cache';
import { createClient } from '@supabase/supabase-js';

function getServerSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';
  if (!url || !key) {
    throw new Error('Missing Supabase URL or API key');
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function isUuid(val: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(val);
}

/**
 * POST /api/delivery/ensure
 * Ensures a Purchase Order (including initial/fallback POs like PO-8820, PO-9041, PO-7640)
 * is persisted in `public.purchase_orders` with a valid `delivery_token` so the public
 * `/delivery/[token]` page always resolves reliably.
 */
export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const poNumber = String(body?.po_number || '').trim();
    if (!poNumber) {
      return NextResponse.json({ error: 'رقم أمر الشراء مطلوب' }, { status: 400 });
    }

    const supabase = getServerSupabase();
    const deliveryToken = String(body?.delivery_token || '').trim() || poNumber;

    // 1. Check if PO already exists in Supabase
    const { data: existingRows } = await supabase
      .from('purchase_orders')
      .select('po_number, delivery_token')
      .ilike('po_number', poNumber)
      .limit(1);

    if (existingRows && existingRows.length > 0) {
      const existing = existingRows[0] as { po_number: string; delivery_token?: string | null };
      if (!existing.delivery_token) {
        await supabase
          .from('purchase_orders')
          .update({ delivery_token: deliveryToken })
          .eq('po_number', existing.po_number)
          .then(() => undefined, () => undefined);
      }
      return NextResponse.json({
        success: true,
        po_number: existing.po_number,
        delivery_token: existing.delivery_token || deliveryToken,
      });
    }

    // 2. Resolve valid supplier_id UUID from `public.suppliers` (never violate FK)
    let resolvedSupplierId: string | null = null;
    const rawSupId = String(body?.supplier_id || '').trim();
    const rawSupName = String(body?.supplier_name || '').trim();

    if (rawSupId && isUuid(rawSupId)) {
      const { data: supRow } = await supabase
        .from('suppliers')
        .select('id')
        .eq('id', rawSupId)
        .maybeSingle();
      if (supRow?.id) resolvedSupplierId = String(supRow.id);
    }

    if (!resolvedSupplierId && rawSupName) {
      const { data: supByName } = await supabase
        .from('suppliers')
        .select('id')
        .or(`name_ar.ilike.%${rawSupName.replace(/[,()]/g, '')}%,name_en.ilike.%${rawSupName.replace(/[,()]/g, '')}%`)
        .limit(1)
        .maybeSingle();
      if (supByName?.id) resolvedSupplierId = String(supByName.id);
    }

    // 3. Resolve valid inventory_item_code from `public.inventory_items` (never violate FK)
    let resolvedItemCode: string | null = null;
    const rawItemCode = String(body?.inventory_item_code || '').trim().toUpperCase();
    if (rawItemCode) {
      const { data: itemRow } = await supabase
        .from('inventory_items')
        .select('item_code')
        .ilike('item_code', rawItemCode)
        .maybeSingle();
      if (itemRow?.item_code) {
        resolvedItemCode = String(itemRow.item_code);
      }
    }

    const quantity = Math.max(1, Math.round(Number(body?.quantity) || 1));
    const totalCost = Number(body?.total_cost) || 0;
    const status = String(body?.status || 'PENDING_APPROVAL').trim() || 'PENDING_APPROVAL';

    const payloadWithToken: Record<string, unknown> = {
      po_number: poNumber,
      supplier_id: resolvedSupplierId,
      inventory_item_code: resolvedItemCode,
      quantity,
      total_cost: totalCost,
      status,
      delivery_token: deliveryToken,
    };

    let { error: upsertErr } = await supabase
      .from('purchase_orders')
      .upsert(payloadWithToken, { onConflict: 'po_number' });

    if (upsertErr && /delivery_token/i.test(upsertErr.message || '')) {
      // Retry without delivery_token if column migration is still pending
      const { delivery_token: _ignored, ...basePayload } = payloadWithToken;
      void _ignored;
      const retry = await supabase
        .from('purchase_orders')
        .upsert(basePayload, { onConflict: 'po_number' });
      upsertErr = retry.error;
    }

    if (upsertErr) {
      console.warn('[POST /api/delivery/ensure] Upsert warning:', upsertErr.message);
      return NextResponse.json(
        { success: false, error: upsertErr.message },
        { status: 500 }
      );
    }

    revalidateTag('purchase-orders', 'max');
    return NextResponse.json({
      success: true,
      po_number: poNumber,
      delivery_token: deliveryToken,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر حفظ أمر الشراء';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
