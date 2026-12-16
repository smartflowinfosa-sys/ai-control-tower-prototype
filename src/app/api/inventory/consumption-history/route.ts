import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { isAdminRole } from '@/lib/permissions';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { computeLiveConsumptionStatsForDates } from '@/lib/consumptionEngine';

interface HistoryRow {
  id: number;
  item_code: string;
  target_date: string;
  balance_before: number;
  quantity_consumed: number;
  balance_after: number;
  created_at?: string;
}

const MASTER_CODES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8', 'P9', 'P10', 'P11'];

/**
 * Hard Go-Live / Cutoff Date:
 * Warehouse stocktake was performed on Nov 6, 2026, establishing physical baseline stock.
 * The system MUST NOT track, calculate, or display any consumption prior to 2026-11-07.
 */
const CUTOFF_DATE = '2026-11-07';
const P12_P13_START_DATE = '2026-12-19';
const isP12OrP13 = (code?: string | null): boolean => code === 'P12' || code === 'P13';

function getDatesBetween(startDate: string, endDate: string): string[] {
  const dates: string[] = [];
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (isNaN(start.getTime()) || isNaN(end.getTime())) {
    return [startDate];
  }
  const s = start <= end ? start : end;
  const e = start <= end ? end : start;

  const curr = new Date(s);
  while (curr <= e) {
    dates.push(curr.toISOString().split('T')[0]);
    curr.setUTCDate(curr.getUTCDate() + 1);
  }
  return dates;
}

export async function GET(request: NextRequest) {
  try {
    const session = (await getServerSession(authOptions).catch(() => null)) as
      | { user?: { role?: unknown } }
      | null;
    const isAdmin = isAdminRole(String(session?.user?.role || '').trim().toUpperCase());

    const { searchParams } = request.nextUrl;
    const itemCode = searchParams.get('item_code')?.trim().toUpperCase();
    const rawStartDate = searchParams.get('start_date')?.trim();
    const rawEndDate = searchParams.get('end_date')?.trim();

    // Strict start date guard for P12 & P13 ONLY: never query or generate rows before 2026-12-19
    if (isP12OrP13(itemCode) && rawEndDate && rawEndDate < P12_P13_START_DATE) {
      return NextResponse.json({
        success: true,
        data: [],
        consumptionByItem: { [itemCode!]: 0 },
      });
    }

    // If a specific endDate is requested and it is strictly before the physical stocktake cutoff date,
    // return an empty dataset immediately because no consumption is tracked or valid before 2026-11-07.
    if (rawEndDate && rawEndDate < CUTOFF_DATE) {
      const zeroConsumption: Record<string, number> = {};
      for (const code of MASTER_CODES) {
        zeroConsumption[code] = 0;
      }
      return NextResponse.json({
        success: true,
        data: [],
        consumptionByItem: zeroConsumption,
      });
    }

    // Enforce Cutoff Date: The effective start date can NEVER be earlier than 2026-11-07
    const effectiveStartDate = (!rawStartDate || rawStartDate < CUTOFF_DATE)
      ? CUTOFF_DATE
      : rawStartDate;

    const supabase = getSupabaseAdmin();

    // 1. Fetch current stock for items from inventory_items (respecting is_admin_only)
    const { data: invItems } = await supabase
      .from('inventory_items')
      .select('item_code, current_stock, production_stock, is_admin_only');

    const hiddenAdminCodes = new Set(
      (invItems || [])
        .filter((i) => i.is_admin_only === true)
        .map((i) => String(i.item_code || '').trim().toUpperCase())
        .filter(Boolean)
    );

    if (!isAdmin && itemCode && hiddenAdminCodes.has(itemCode)) {
      return NextResponse.json({
        success: true,
        data: [],
        consumptionByItem: {},
      });
    }

    const visibleInvItems = (invItems || []).filter(
      (i) => isAdmin || i.is_admin_only !== true
    );

    const stockByItem = new Map<string, number>(
      visibleInvItems.map((i) => [
        String(i.item_code).trim().toUpperCase(),
        Number(i.current_stock ?? 0),
      ])
    );

    const productionStockByItem = new Map<string, number>(
      visibleInvItems.map((i) => [
        String(i.item_code).trim().toUpperCase(),
        Number(i.production_stock ?? 0),
      ])
    );

    const visibleMasterCodes = MASTER_CODES.filter((c) => !hiddenAdminCodes.has(c));
    const allInventoryCodes = Array.from(
      new Set([
        ...visibleMasterCodes,
        ...visibleInvItems.map((i) => String(i.item_code).trim().toUpperCase()),
      ])
    ).filter(Boolean);

    const targetItems = itemCode ? [itemCode] : allInventoryCodes;

    // 2. Fetch existing records from inventory_consumption_history (Strictly >= CUTOFF_DATE; >= P12_P13_START_DATE for P12/P13)
    const queryMinDate = isP12OrP13(itemCode) ? P12_P13_START_DATE : CUTOFF_DATE;
    let query = supabase
      .from('inventory_consumption_history')
      .select('id, item_code, target_date, balance_before, quantity_consumed, balance_after, created_at')
      .gte('target_date', queryMinDate)
      .order('target_date', { ascending: false })
      .order('id', { ascending: false });

    if (itemCode) {
      query = query.eq('item_code', itemCode);
    }
    if (rawEndDate) {
      query = query.lte('target_date', rawEndDate);
    }

    const { data: existingData, error: histError } = await query;
    if (histError) {
      console.error('[GET /api/inventory/consumption-history] Supabase error:', histError.message);
      return NextResponse.json({ success: false, error: histError.message }, { status: 500 });
    }

    const existingRows: HistoryRow[] = (existingData || [])
      .map((row) => ({
        id: Number(row.id),
        item_code: String(row.item_code || '').trim().toUpperCase(),
        target_date: String(row.target_date || ''),
        balance_before: Number(row.balance_before ?? 0),
        quantity_consumed: Number(row.quantity_consumed ?? 0),
        balance_after: Number(row.balance_after ?? 0),
        created_at: row.created_at,
      }))
      .filter((row) => isAdmin || !hiddenAdminCodes.has(row.item_code))
      .filter((row) => !isP12OrP13(row.item_code) || row.target_date >= P12_P13_START_DATE);

    const existingMap = new Map<string, HistoryRow>();
    for (const r of existingRows) {
      const key = `${r.item_code}__${r.target_date}`;
      if (!existingMap.has(key)) {
        existingMap.set(key, r);
      }
    }

    // 3. Determine the date horizon for backward chaining
    // Find the latest date among requested endDate, today, existing rows, and activity tables
    const todayStr = new Date().toISOString().split('T')[0];
    let maxDate = rawEndDate || todayStr;
    for (const r of existingRows) {
      if (r.target_date && r.target_date > maxDate) {
        maxDate = r.target_date;
      }
    }

    // Build chaining dates from CUTOFF_DATE to maxDate
    let chainDates = getDatesBetween(CUTOFF_DATE, maxDate).filter((d) => d >= CUTOFF_DATE);
    if (rawEndDate) {
      chainDates = chainDates.filter((d) => d <= rawEndDate);
    }

    // 4. Identify which dates are missing for packaging & BOM items
    const missingDates = new Set<string>();

    for (const code of targetItems) {
      const itemMinDate = isP12OrP13(code) ? P12_P13_START_DATE : CUTOFF_DATE;
      for (const date of chainDates) {
        if (date < itemMinDate) continue;
        const key = `${code}__${date}`;
        if (!existingMap.has(key)) {
          missingDates.add(date);
        }
      }
    }

    // 5. Fetch required packaging and BOQ/BOM data via unified consumptionEngine (all >= CUTOFF_DATE)
    const validMissingDates = Array.from(missingDates).filter((d) => d >= CUTOFF_DATE);
    const liveStatsByDate = await computeLiveConsumptionStatsForDates(supabase, validMissingDates);

    // 6. Build unified rows per item with backward balance chaining
    // HALTS STRICTLY at CUTOFF_DATE ('2026-11-07') for P1-P11, and P12_P13_START_DATE ('2026-12-19') for P12 & P13
    const allFinalRows: HistoryRow[] = [];

    for (const code of targetItems) {
      const p12OrP13 = isP12OrP13(code);
      const itemCutoff = p12OrP13 ? P12_P13_START_DATE : CUTOFF_DATE;
      // Sort dates descending (newest first, down to itemCutoff)
      const descDates = [...chainDates].filter((d) => d >= itemCutoff).sort().reverse();
      let anchor = p12OrP13
        ? (productionStockByItem.get(code) ?? 0)
        : (stockByItem.get(code) ?? 0);

      for (const date of descDates) {
        // Enforce hard cutoff guard
        if (date < itemCutoff) {
          break;
        }

        const key = `${code}__${date}`;
        const existing = existingMap.get(key);

        if (existing) {
          allFinalRows.push(existing);
          anchor = Number(existing.balance_before ?? anchor);
        } else {
          // Calculate dynamically on-the-fly
          const stats = liveStatsByDate.get(date);
          let dynamicConsumed = 0;
          if (p12OrP13) {
            if (stats) {
              if (code === 'P12') {
                dynamicConsumed = stats.bagsCount || 0;
              } else if (code === 'P13') {
                dynamicConsumed = Math.round(stats.boqMealsCount || 0);
              }
            }
          } else if (!hiddenAdminCodes.has(code) && stats) {
            if (code === 'P8') {
              dynamicConsumed = stats.bagsCount || 0;
            } else if (code === 'P7') {
              dynamicConsumed = stats.cutleryCount || 0;
            } else {
              dynamicConsumed = Math.round((stats.boqByItem.get(code) || 0) * 100) / 100;
            }
          }

          const balanceAfter = anchor;
          const balanceBefore = anchor + dynamicConsumed;
          anchor = balanceBefore;

          allFinalRows.push({
            id: -Math.floor(Math.random() * 1000000), // Virtual calculated row ID
            item_code: code,
            target_date: date,
            balance_before: balanceBefore,
            quantity_consumed: dynamicConsumed,
            balance_after: balanceAfter,
          });
        }
      }
    }

    // 7. Filter by requested date range, guaranteeing no date < CUTOFF_DATE (or < P12_P13_START_DATE for P12/P13) is returned
    const filteredRows = allFinalRows.filter((r) => {
      if (r.target_date < CUTOFF_DATE) return false;
      if (isP12OrP13(r.item_code) && r.target_date < P12_P13_START_DATE) return false;
      if (r.target_date < effectiveStartDate) return false;
      if (rawEndDate && r.target_date > rawEndDate) return false;
      return true;
    });

    // Sort final rows: target_date DESCENDING, then compareItemCodes
    filteredRows.sort((a, b) => {
      const cmpDate = (b.target_date || '').localeCompare(a.target_date || '');
      if (cmpDate !== 0) return cmpDate;
      const numA = parseInt(a.item_code.replace(/\D/g, ''), 10);
      const numB = parseInt(b.item_code.replace(/\D/g, ''), 10);
      if (!isNaN(numA) && !isNaN(numB) && numA !== numB) return numA - numB;
      return a.item_code.localeCompare(b.item_code);
    });

    // 8. Aggregate total quantity_consumed per item_code for the filtered range
    const consumptionByItem: Record<string, number> = {};
    for (const code of targetItems) {
      consumptionByItem[code] = 0;
    }
    for (const row of filteredRows) {
      const c = row.item_code;
      if (!isAdmin && hiddenAdminCodes.has(c)) continue;
      consumptionByItem[c] = (consumptionByItem[c] || 0) + Number(row.quantity_consumed || 0);
    }

    return NextResponse.json({
      success: true,
      data: filteredRows,
      consumptionByItem,
    });
  } catch (err: unknown) {
    if (
      typeof err === 'object' &&
      err !== null &&
      'digest' in err &&
      typeof (err as { digest?: string }).digest === 'string' &&
      (err as { digest: string }).digest.startsWith('NEXT_')
    ) {
      throw err;
    }

    const message = err instanceof Error ? err.message : 'Internal Server Error';
    console.error('[GET /api/inventory/consumption-history] Unexpected error:', err);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
