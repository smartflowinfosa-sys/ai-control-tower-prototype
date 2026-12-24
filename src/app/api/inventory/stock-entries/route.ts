import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { revalidatePath, revalidateTag } from 'next/cache';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole } from '@/lib/permissions';
import { compareItemCodes, CARTON_SIZES } from '@/constants/inventoryCodes';
import { toEnglishDigits } from '@/lib/telegramLinking';
import { logSessionAuditAction } from '@/lib/auditLog';

const DEFAULT_OPENING_DATE = '2026-12-24';

/**
 * Adds `days` to a YYYY-MM-DD date string using UTC arithmetic to avoid timezone shifts.
 * Used because `inventory_consumption_history.target_date` is the T+2 meal delivery date
 * (2 days after kitchen preparation/deduction).
 */
function addDaysToYmd(ymd: string, days: number): string {
  const clean = String(ymd || '').trim().split('T')[0];
  const parts = clean.split('-').map((p) => parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return clean;
  }
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + days));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export interface InventoryStockEntryRow {
  id: string;
  item_code: string;
  item_name_ar?: string;
  entry_type: 'opening_balance' | 'incoming' | string;
  entry_date: string;
  cartons_count: number;
  units_per_carton: number;
  loose_units: number;
  total_units: number;
  supplier_name: string | null;
  reference_no: string | null;
  notes: string | null;
  created_by: string;
  created_at: string;
}

export interface StockReconciliationItem {
  item_code: string;
  item_name_ar: string;
  units_per_carton: number;
  opening_date: string;
  opening_units: number;
  incoming_units: number;
  total_entered_units: number;
  total_consumed_units: number;
  expected_remaining_units: number;
  current_stock: number;
  main_stock: number;
  production_stock: number;
}

interface AdminSessionCheck {
  ok: boolean;
  status?: number;
  error?: string;
  session?: { user?: Record<string, unknown> };
  displayName?: string;
}

async function verifyAdminSession(): Promise<AdminSessionCheck> {
  const session = (await getServerSession(authOptions).catch(() => null)) as {
    user?: Record<string, unknown>;
  } | null;

  if (!session?.user) {
    return {
      ok: false,
      status: 401,
      error: 'يجب تسجيل الدخول أولاً للوصول إلى سجل إدخالات المخزون.',
    };
  }

  const role = String(session.user.role || '').trim().toUpperCase();
  if (!isAdminRole(role)) {
    return {
      ok: false,
      status: 403,
      error: 'غير مصرح لك بالوصول — هذه الميزة متاحة للإدارة فقط (عبداللطيف ونوران).',
    };
  }

  const username = String(session.user.username || session.user.name || '').trim();
  const rawNameAr = String(session.user.name_ar || '').trim();
  const rawNameEn = String(session.user.name_en || '').trim();

  const displayName = rawNameAr || rawNameEn || username || 'Admin';

  return {
    ok: true,
    session,
    displayName,
  };
}

/**
 * GET /api/inventory/stock-entries
 * Strict Admin-Only (ADMIN / SUPERADMIN).
 * Returns permanent chronological `entries` and per-item cumulative `reconciliation` (P1–P13).
 */
export async function GET() {
  try {
    const auth = await verifyAdminSession();
    if (!auth.ok) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status || 403 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    const [entriesRes, itemsRes, usersRes] = await Promise.all([
      supabaseAdmin
        .from('inventory_stock_entries')
        .select(
          'id, item_code, entry_type, entry_date, cartons_count, units_per_carton, loose_units, total_units, supplier_name, reference_no, notes, created_by, created_at'
        )
        .order('entry_date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabaseAdmin
        .from('inventory_items')
        .select(
          'item_code, item_name_ar, units_per_carton, current_stock, main_stock, production_stock'
        ),
      supabaseAdmin
        .from('app_users')
        .select('username, name_ar, name_en')
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
    ]);

    if (entriesRes.error) {
      console.error('[GET /api/inventory/stock-entries] entries error:', entriesRes.error.message);
      return NextResponse.json(
        { success: false, error: `تعذر جلب سجل إدخالات المخزون: ${entriesRes.error.message}` },
        { status: 500 }
      );
    }

    if (itemsRes.error) {
      console.error('[GET /api/inventory/stock-entries] items error:', itemsRes.error.message);
      return NextResponse.json(
        { success: false, error: `تعذر جلب قائمة الأصناف: ${itemsRes.error.message}` },
        { status: 500 }
      );
    }

    // Build canonical system display-name lookup from app_users so legacy labels (e.g. 'عبداللطيف')
    // match the exact system display name shown in the navbar/profile.
    const displayNameByAlias = new Map<string, string>();
    for (const u of (usersRes.data || []) as Array<{
      username?: string | null;
      name_ar?: string | null;
      name_en?: string | null;
    }>) {
      const uname = String(u.username || '').trim();
      const unameLower = uname.toLowerCase();
      const canonical =
        String(u.name_ar || '').trim() ||
        String(u.name_en || '').trim() ||
        uname;
      if (!canonical) continue;
      if (unameLower) {
        displayNameByAlias.set(unameLower, canonical);
      }
      if (unameLower === 'abdullatif') {
        displayNameByAlias.set('عبداللطيف', canonical);
        displayNameByAlias.set('عبد اللطيف', canonical);
      } else if (unameLower === 'noran') {
        displayNameByAlias.set('نوران', canonical);
      }
    }

    const normalizeCreatedBy = (raw: unknown): string => {
      const clean = String(raw || '').trim();
      if (!clean) return '';
      return (
        displayNameByAlias.get(clean.toLowerCase()) ||
        displayNameByAlias.get(clean) ||
        clean
      );
    };

    const sortedItems = [...(itemsRes.data || [])].sort((a, b) =>
      compareItemCodes(String(a.item_code || ''), String(b.item_code || ''))
    );

    const itemNameMap = new Map<string, string>();
    for (const it of sortedItems) {
      const code = String(it.item_code || '').trim().toUpperCase();
      if (code) itemNameMap.set(code, String(it.item_name_ar || code));
    }

    const entries: InventoryStockEntryRow[] = (entriesRes.data || []).map((row) => {
      const code = String(row.item_code || '').trim().toUpperCase();
      return {
        id: String(row.id || ''),
        item_code: code,
        item_name_ar: itemNameMap.get(code) || code,
        entry_type: String(row.entry_type || 'incoming'),
        entry_date: String(row.entry_date || ''),
        cartons_count: Number(row.cartons_count ?? 0),
        units_per_carton: Number(row.units_per_carton ?? 1),
        loose_units: Number(row.loose_units ?? 0),
        total_units: Number(row.total_units ?? 0),
        supplier_name: row.supplier_name ? String(row.supplier_name) : null,
        reference_no: row.reference_no ? String(row.reference_no) : null,
        notes: row.notes ? String(row.notes) : null,
        created_by: normalizeCreatedBy(row.created_by),
        created_at: String(row.created_at || ''),
      };
    });

    // Aggregate opening_date, opening_units, and incoming_units per item_code
    const openingDateByItem = new Map<string, string>();
    const openingUnitsByItem = new Map<string, number>();
    const incomingUnitsByItem = new Map<string, number>();
    const entryCartonSizeByItem = new Map<string, number>();

    for (const entry of entries) {
      const code = entry.item_code;
      if (!code) continue;

      if (entry.units_per_carton > 0 && !entryCartonSizeByItem.has(code)) {
        entryCartonSizeByItem.set(code, entry.units_per_carton);
      }

      if (entry.entry_type === 'opening_balance') {
        openingUnitsByItem.set(
          code,
          (openingUnitsByItem.get(code) || 0) + Number(entry.total_units || 0)
        );
        if (entry.entry_date) {
          const prev = openingDateByItem.get(code);
          if (!prev || entry.entry_date < prev) {
            openingDateByItem.set(code, entry.entry_date);
          }
        }
      } else if (entry.entry_type === 'incoming') {
        incomingUnitsByItem.set(
          code,
          (incomingUnitsByItem.get(code) || 0) + Number(entry.total_units || 0)
        );
      }
    }

    // Determine earliest effective consumption start date (opening_date + 2 days for T+2 delivery dates)
    let minOpeningDate = DEFAULT_OPENING_DATE;
    for (const d of openingDateByItem.values()) {
      if (d && d < minOpeningDate) {
        minOpeningDate = d;
      }
    }
    const minConsumptionStartDate = addDaysToYmd(minOpeningDate, 2);

    const { data: consumptionRows, error: consErr } = await supabaseAdmin
      .from('inventory_consumption_history')
      .select('item_code, target_date, quantity_consumed')
      .gte('target_date', minConsumptionStartDate);

    if (consErr) {
      console.error(
        '[GET /api/inventory/stock-entries] consumption_history error:',
        consErr.message
      );
      return NextResponse.json(
        { success: false, error: `تعذر جلب سجل الاستهلاك التراكمي: ${consErr.message}` },
        { status: 500 }
      );
    }

    const consumedByItem = new Map<string, number>();
    for (const row of consumptionRows || []) {
      const code = String(row.item_code || '').trim().toUpperCase();
      const targetDate = String(row.target_date || '').trim();
      if (!code || !targetDate) continue;

      const itemOpeningDate = openingDateByItem.get(code) || DEFAULT_OPENING_DATE;
      const effectiveConsumptionStartDate = addDaysToYmd(itemOpeningDate, 2);
      if (targetDate < effectiveConsumptionStartDate) continue;

      const qty = Number(row.quantity_consumed ?? 0);
      if (!Number.isFinite(qty) || qty <= 0) continue;

      consumedByItem.set(code, (consumedByItem.get(code) || 0) + qty);
    }

    const reconciliation: StockReconciliationItem[] = sortedItems.map((it) => {
      const code = String(it.item_code || '').trim().toUpperCase();
      const rawPerCarton = Number(it.units_per_carton);
      const units_per_carton =
        Number.isFinite(rawPerCarton) && rawPerCarton > 0
          ? Math.round(rawPerCarton)
          : entryCartonSizeByItem.get(code) || CARTON_SIZES[code] || 1;

      const opening_date = openingDateByItem.get(code) || DEFAULT_OPENING_DATE;
      const opening_units = Math.round(openingUnitsByItem.get(code) || 0);
      const incoming_units = Math.round(incomingUnitsByItem.get(code) || 0);
      const total_entered_units = opening_units + incoming_units;
      const total_consumed_units = Math.round(consumedByItem.get(code) || 0);
      const expected_remaining_units = total_entered_units - total_consumed_units;

      return {
        item_code: code,
        item_name_ar: String(it.item_name_ar || code),
        units_per_carton,
        opening_date,
        opening_units,
        incoming_units,
        total_entered_units,
        total_consumed_units,
        expected_remaining_units,
        current_stock: Math.round(Number(it.current_stock ?? 0)),
        main_stock: Math.round(Number(it.main_stock ?? 0)),
        production_stock: Math.round(Number(it.production_stock ?? 0)),
      };
    });

    return NextResponse.json({
      success: true,
      entries,
      reconciliation,
    });
  } catch (err: unknown) {
    console.error('[GET /api/inventory/stock-entries] Unexpected error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء جلب البيانات.',
      },
      { status: 500 }
    );
  }
}

/**
 * POST /api/inventory/stock-entries
 * Strict Admin-Only (ADMIN / SUPERADMIN).
 * Validates incoming stock entry, derives `created_by` from session, calls RPC `record_inventory_stock_entry`.
 */
export async function POST(req: NextRequest) {
  try {
    const auth = await verifyAdminSession();
    if (!auth.ok || !auth.session) {
      return NextResponse.json(
        { success: false, error: auth.error },
        { status: auth.status || 403 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      item_code?: unknown;
      entry_date?: unknown;
      cartons_count?: unknown;
      loose_units?: unknown;
      supplier_name?: unknown;
      reference_no?: unknown;
      notes?: unknown;
    } | null;

    if (!body || typeof body !== 'object') {
      return NextResponse.json(
        { success: false, error: 'بيانات الطلب غير صالحة.' },
        { status: 400 }
      );
    }

    const itemCode = String(body.item_code || '').trim().toUpperCase();
    if (!itemCode) {
      return NextResponse.json(
        { success: false, error: 'يرجى اختيار الصنف المطلوب.' },
        { status: 400 }
      );
    }

    const entryDateRaw = toEnglishDigits(String(body.entry_date || '')).split('T')[0].trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entryDateRaw)) {
      return NextResponse.json(
        { success: false, error: 'يرجى تحديد تاريخ إدخال صحيح (YYYY-MM-DD).' },
        { status: 400 }
      );
    }

    const cartonsNum = Number(toEnglishDigits(String(body.cartons_count ?? '0')).trim() || '0');
    const looseNum = Number(toEnglishDigits(String(body.loose_units ?? '0')).trim() || '0');

    if (!Number.isFinite(cartonsNum) || cartonsNum < 0) {
      return NextResponse.json(
        { success: false, error: 'عدد الكراتين يجب أن يكون رقماً صحيحاً غير سالب.' },
        { status: 400 }
      );
    }

    if (!Number.isFinite(looseNum) || !Number.isInteger(looseNum) || looseNum < 0) {
      return NextResponse.json(
        { success: false, error: 'عدد الحبات الإضافية يجب أن يكون رقماً صحيحاً غير سالب.' },
        { status: 400 }
      );
    }

    if (cartonsNum === 0 && looseNum === 0) {
      return NextResponse.json(
        {
          success: false,
          error: 'يجب إدخال عدد كراتين أو حبات إضافية أكبر من الصفر لاعتماد الإدخال.',
        },
        { status: 400 }
      );
    }

    const supplierName =
      typeof body.supplier_name === 'string' && body.supplier_name.trim()
        ? body.supplier_name.trim()
        : null;
    const referenceNo =
      typeof body.reference_no === 'string' && body.reference_no.trim()
        ? body.reference_no.trim()
        : null;
    const notes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;
    const createdBy = auth.displayName || 'Admin';

    const supabaseAdmin = getSupabaseAdmin();

    // Verify item exists in inventory_items
    const { data: existingItem, error: itemErr } = await supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, units_per_carton')
      .eq('item_code', itemCode)
      .maybeSingle();

    if (itemErr) {
      return NextResponse.json(
        { success: false, error: `تعذر التحقق من الصنف: ${itemErr.message}` },
        { status: 500 }
      );
    }

    if (!existingItem) {
      return NextResponse.json(
        { success: false, error: `الصنف (${itemCode}) غير موجود في جدول المخزون.` },
        { status: 404 }
      );
    }

    // Call Supabase RPC `record_inventory_stock_entry`
    const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
      'record_inventory_stock_entry',
      {
        p_item_code: itemCode,
        p_entry_type: 'incoming',
        p_entry_date: entryDateRaw,
        p_cartons_count: cartonsNum,
        p_loose_units: looseNum,
        p_supplier_name: supplierName,
        p_reference_no: referenceNo,
        p_notes: notes,
        p_created_by: createdBy,
      }
    );

    if (rpcError) {
      console.error('[POST /api/inventory/stock-entries] RPC error:', rpcError);
      return NextResponse.json(
        {
          success: false,
          error: `تعذر تسجيل إدخال المخزون عبر قاعدة البيانات: ${rpcError.message}`,
        },
        { status: 500 }
      );
    }

    // Fetch latest updated stock values & created entry record
    const [updatedItemRes, latestEntryRes] = await Promise.all([
      supabaseAdmin
        .from('inventory_items')
        .select('item_code, item_name_ar, units_per_carton, main_stock, production_stock, current_stock')
        .eq('item_code', itemCode)
        .maybeSingle(),
      supabaseAdmin
        .from('inventory_stock_entries')
        .select(
          'id, item_code, entry_type, entry_date, cartons_count, units_per_carton, loose_units, total_units, supplier_name, reference_no, notes, created_by, created_at'
        )
        .eq('item_code', itemCode)
        .eq('entry_type', 'incoming')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

    const updatedItem = updatedItemRes.data;
    const mainStock = Math.round(Number(updatedItem?.main_stock ?? 0));
    const currentStock = Math.round(Number(updatedItem?.current_stock ?? 0));
    const productionStock = Math.round(Number(updatedItem?.production_stock ?? 0));

    const entryRow = latestEntryRes.data
      ? {
          ...latestEntryRes.data,
          item_name_ar: String(existingItem.item_name_ar || itemCode),
        }
      : rpcData;

    const totalAddedUnits =
      latestEntryRes.data?.total_units ??
      Math.round(cartonsNum * Number(existingItem.units_per_carton || 1) + looseNum);

    await logSessionAuditAction(auth.session, {
      module: 'inventory',
      action_type: 'create',
      entity_ref: itemCode,
      summary_ar: `إدخال مخزون وارد فعلي للصنف (${itemCode} - ${existingItem.item_name_ar}): +${totalAddedUnits.toLocaleString('en-US')} وحدة`,
      details: {
        item_code: itemCode,
        entry_type: 'incoming',
        entry_date: entryDateRaw,
        cartons_count: cartonsNum,
        loose_units: looseNum,
        total_units: totalAddedUnits,
        supplier_name: supplierName,
        reference_no: referenceNo,
        notes,
        new_main_stock: mainStock,
        new_current_stock: currentStock,
      },
    });

    try {
      revalidateTag('inventory-items', 'max');
      revalidatePath('/');
      revalidatePath('/inventory');
      revalidatePath('/operations/inventory');
      revalidatePath('/suppliers');
    } catch (revalErr) {
      console.warn('[POST /api/inventory/stock-entries] revalidate warning:', revalErr);
    }

    return NextResponse.json({
      success: true,
      entry: entryRow,
      main_stock: mainStock,
      current_stock: currentStock,
      production_stock: productionStock,
      rpc_result: rpcData,
      message: `تم اعتماد إدخال ${totalAddedUnits.toLocaleString('en-US')} وحدة للصنف ${itemCode} وتحديث المستودع الرئيسي بنجاح.`,
    });
  } catch (err: unknown) {
    console.error('[POST /api/inventory/stock-entries] Unexpected error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء اعتماد الإدخال.',
      },
      { status: 500 }
    );
  }
}
