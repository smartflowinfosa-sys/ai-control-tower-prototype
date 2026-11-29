import { NextResponse } from 'next/server';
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

interface PurchaseOrderRow {
  po_number: string;
  supplier_id?: string | null;
  inventory_item_code?: string | null;
  quantity?: number | null;
  status?: string | null;
  created_at?: string | null;
  delivery_token?: string | null;
  arrival_photo_url?: string | null;
  arrival_gps?: string | null;
  arrived_at?: string | null;
}

export async function GET(
  _req: Request,
  context: { params: Promise<{ token: string }> }
) {
  try {
    const { token: rawParam } = await context.params;
    let decoded = String(rawParam || '');
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep rawParam if malformed URI component
    }
    const cleanToken = decoded.trim().replace(/[,()]/g, '');

    if (!cleanToken) {
      return NextResponse.json({ error: 'رابط التسليم غير صالح' }, { status: 400 });
    }

    const supabase = getServerSupabase();

    // Query purchase_orders by po_number OR delivery_token (case-insensitive)
    let { data, error } = await supabase
      .from('purchase_orders')
      .select('*')
      .or(`po_number.ilike.${cleanToken},delivery_token.ilike.${cleanToken}`);

    if (error && /delivery_token/i.test(error.message || '')) {
      const fallback = await supabase
        .from('purchase_orders')
        .select('*')
        .ilike('po_number', cleanToken);
      data = fallback.data;
      error = fallback.error;
    }

    if (error) {
      return NextResponse.json(
        { error: `تعذر جلب بيانات الشحنة: ${error.message}` },
        { status: 500 }
      );
    }

    if (!data || data.length === 0) {
      return NextResponse.json(
        { error: 'لم يتم العثور على طلب شراء مطابق لهذا الرابط / Purchase order not found' },
        { status: 404 }
      );
    }

    const rows = data as PurchaseOrderRow[];
    const first = rows[0];

    // Fetch supplier name gracefully (never fails if FK row missing)
    let supplierName = 'المورد المعتمد';
    const supplierIds = Array.from(
      new Set(rows.map((r) => String(r.supplier_id || '').trim()).filter(Boolean))
    );
    if (supplierIds.length > 0) {
      const { data: supRows } = await supabase
        .from('suppliers')
        .select('id, name_ar, name_en')
        .in('id', supplierIds);
      if (Array.isArray(supRows) && supRows.length > 0) {
        const sup = supRows[0] as { name_ar?: string | null; name_en?: string | null };
        supplierName = sup.name_ar || sup.name_en || supplierName;
      }
    }

    // Fetch inventory item names gracefully (never fails if FK row missing)
    const itemCodes = Array.from(
      new Set(
        rows
          .map((r) => String(r.inventory_item_code || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const itemNameMap = new Map<string, string>();
    if (itemCodes.length > 0) {
      const { data: invRows } = await supabase
        .from('inventory_items')
        .select('item_code, item_name_ar')
        .in('item_code', itemCodes);
      if (Array.isArray(invRows)) {
        for (const inv of invRows as Array<{ item_code?: string; item_name_ar?: string }>) {
          if (inv.item_code && inv.item_name_ar) {
            itemNameMap.set(inv.item_code.toUpperCase(), inv.item_name_ar);
          }
        }
      }
    }

    const poNumbers = Array.from(
      new Set(rows.map((r) => String(r.po_number || '').trim()).filter(Boolean))
    );

    const itemMap = new Map<string, { itemCode: string; itemName: string; quantity: number }>();
    for (const r of rows) {
      const code = String(r.inventory_item_code || '').trim().toUpperCase();
      const itemName = (code && itemNameMap.get(code)) || code || 'صنف توريد';
      const qty = Number(r.quantity) || 0;
      const key = code || itemName;
      const existing = itemMap.get(key);
      if (existing) {
        existing.quantity += qty;
      } else {
        itemMap.set(key, { itemCode: code, itemName, quantity: qty });
      }
    }

    const arrivedRow = rows.find((r) => Boolean(r.arrived_at));

    return NextResponse.json({
      found: true,
      delivery: {
        token: cleanToken,
        po_number: poNumbers[0] || cleanToken,
        po_numbers: poNumbers,
        supplier_name: supplierName,
        items: Array.from(itemMap.values()),
        status: first.status || 'PENDING_APPROVAL',
        arrived_at: arrivedRow?.arrived_at || first.arrived_at || null,
        arrival_photo_url: arrivedRow?.arrival_photo_url || first.arrival_photo_url || null,
        arrival_gps: arrivedRow?.arrival_gps || first.arrival_gps || null,
      },
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'خطأ غير متوقع في الخادم';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
