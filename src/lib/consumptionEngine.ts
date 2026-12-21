import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { toEnglishDigits } from '@/lib/telegramLinking';
import { getRiyadhDateContext, type RiyadhDateContext } from '@/lib/zahiAgentLearning';

export type ConsumptionDataSourceLabel =
  | 'سجل الخصم المجدول'
  | 'حساب مباشر من فواتير تكرار';

export interface ItemizedConsumptionEntry {
  item_code: string;
  item_name_ar: string;
  consumed_quantity: number;
  current_stock: number;
  main_stock: number;
  production_stock: number;
  is_admin_only: boolean;
  data_source: ConsumptionDataSourceLabel;
}

export interface LiveConsumptionDateStats {
  bagsCount: number;
  cutleryCount: number;
  boqMealsCount: number;
  boqByItem: Map<string, number>;
  hasTechrarData: boolean;
}

export interface DateConsumptionBundle {
  target_date: string;
  total_units_consumed: number;
  has_records: boolean;
  packaging_orders_count: number;
  boq_total_meals: number;
  primary_source: ConsumptionDataSourceLabel | 'لا توجد بيانات';
  items: ItemizedConsumptionEntry[];
}

export function compareItemCodesNumeric(a: string, b: string): number {
  const numA = parseInt(a.replace(/\D/g, ''), 10);
  const numB = parseInt(b.replace(/\D/g, ''), 10);
  if (Number.isFinite(numA) && Number.isFinite(numB) && numA !== numB) {
    return numA - numB;
  }
  return a.localeCompare(b);
}

function roundConsumptionQty(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value * 100) / 100;
}

/**
 * Fetches and calculates live packaging/BOQ consumption across a batch of `YYYY-MM-DD` dates
 * using the exact system rules powering `/api/inventory/consumption-history`:
 * - P8 (Bags) & P12 (100x100 labels, if active): count of rows in `techrar_packaging_report`
 * - P7 (Cutlery): 1 if `package_name` includes 'غداء', else 2
 * - P1-P6, P9-P11, P13 (if active): SUM(boq.quantity * bom.quantity_used)
 */
export async function computeLiveConsumptionStatsForDates(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  dates: string[]
): Promise<Map<string, LiveConsumptionDateStats>> {
  const cleanDates = Array.from(
    new Set(dates.map((d) => toEnglishDigits(String(d || '')).trim().slice(0, 10)).filter(Boolean))
  );

  const result = new Map<string, LiveConsumptionDateStats>();
  for (const d of cleanDates) {
    result.set(d, {
      bagsCount: 0,
      cutleryCount: 0,
      boqMealsCount: 0,
      boqByItem: new Map<string, number>(),
      hasTechrarData: false,
    });
  }

  if (cleanDates.length === 0) {
    return result;
  }

  const [{ data: pkgRows, error: pkgErr }, { data: boqRows, error: boqErr }, { data: bomRows, error: bomErr }] =
    await Promise.all([
      supabase
        .from('techrar_packaging_report')
        .select('report_date, package_name')
        .in('report_date', cleanDates)
        .limit(10000),
      supabase
        .from('techrar_boq')
        .select('report_date, product_id, quantity')
        .in('report_date', cleanDates)
        .limit(10000),
      supabase
        .from('bom_packaging')
        .select('inventory_item_code, meal_code, quantity_used'),
    ]);

  if (pkgErr) {
    console.warn('[consumptionEngine] techrar_packaging_report query error:', pkgErr.message);
  }
  if (boqErr) {
    console.warn('[consumptionEngine] techrar_boq query error:', boqErr.message);
  }
  if (bomErr) {
    console.warn('[consumptionEngine] bom_packaging query error:', bomErr.message);
  }

  for (const row of pkgRows || []) {
    const d = String(row.report_date || '').trim().slice(0, 10);
    const entry = result.get(d);
    if (!entry) continue;
    entry.hasTechrarData = true;
    entry.bagsCount += 1;
    const pkgName = String(row.package_name || '').trim();
    entry.cutleryCount += pkgName.includes('غداء') ? 1 : 2;
  }

  // Group BOM definitions per meal_code for O(1) lookup per BOQ line
  const bomByMealCode = new Map<string, Array<{ itemCode: string; qtyUsed: number }>>();
  for (const bom of bomRows || []) {
    const itemCode = String(bom.inventory_item_code || '').trim().toUpperCase();
    const mealCode = String(bom.meal_code || '').trim();
    const qtyUsed = Number(bom.quantity_used || 0);
    if (!itemCode || !mealCode || !Number.isFinite(qtyUsed) || qtyUsed <= 0) continue;
    const list = bomByMealCode.get(mealCode) || [];
    list.push({ itemCode, qtyUsed });
    bomByMealCode.set(mealCode, list);
  }

  for (const boq of boqRows || []) {
    const d = String(boq.report_date || '').trim().slice(0, 10);
    const pid = String(boq.product_id || '').trim();
    const boqQty = Number(boq.quantity || 0);
    const entry = result.get(d);
    if (!entry || !pid || !Number.isFinite(boqQty) || boqQty <= 0) continue;

    entry.hasTechrarData = true;
    entry.boqMealsCount += boqQty;

    const matchedBoms = bomByMealCode.get(pid);
    if (matchedBoms) {
      for (const b of matchedBoms) {
        if (b.itemCode === 'P7' || b.itemCode === 'P8' || b.itemCode === 'P12') continue;
        entry.boqByItem.set(
          b.itemCode,
          (entry.boqByItem.get(b.itemCode) || 0) + boqQty * b.qtyUsed
        );
      }
    }
  }

  return result;
}

/**
 * Batched itemized consumption lookup for one or more dates (`P1` through `P13`),
 * reusing the exact unified logic across `inventory_consumption_history` + live Techrar BOM fallback.
 */
export async function getItemizedConsumptionForDates(
  dates: string[],
  includeAdminOnly: boolean,
  supabaseClient?: ReturnType<typeof getSupabaseAdmin>,
  prefetched?: {
    inventoryItems?: Array<Record<string, unknown>>;
  }
): Promise<Map<string, DateConsumptionBundle>> {
  const supabase = supabaseClient || getSupabaseAdmin();
  const cleanDates = Array.from(
    new Set(dates.map((d) => toEnglishDigits(String(d || '')).trim().slice(0, 10)).filter(Boolean))
  );

  const output = new Map<string, DateConsumptionBundle>();
  if (cleanDates.length === 0) {
    return output;
  }

  const invPromise = prefetched?.inventoryItems
    ? Promise.resolve({ data: prefetched.inventoryItems, error: null })
    : supabase
        .from('inventory_items')
        .select('item_code, item_name_ar, current_stock, main_stock, production_stock, is_admin_only');

  const [{ data: invRows, error: invErr }, { data: histRows, error: histErr }] = await Promise.all([
    invPromise,
    supabase
      .from('inventory_consumption_history')
      .select('item_code, target_date, quantity_consumed, id')
      .in('target_date', cleanDates)
      .order('id', { ascending: false }),
  ]);

  if (invErr) {
    console.warn('[consumptionEngine] inventory_items query error:', invErr.message);
  }
  if (histErr) {
    console.warn('[consumptionEngine] inventory_consumption_history query error:', histErr.message);
  }

  const normalizedInv = (invRows || [])
    .map((it) => {
      const code = String(it.item_code || '').trim().toUpperCase();
      const hasSplitStock = it.main_stock != null || it.production_stock != null;
      const mainStock = Number(it.main_stock ?? 0) || 0;
      const prodStock = Number(it.production_stock ?? 0) || 0;
      const currentStock = hasSplitStock
        ? mainStock + prodStock
        : Number(it.current_stock ?? 0) || 0;
      return {
        item_code: code,
        item_name_ar: String(it.item_name_ar || code).trim(),
        main_stock: mainStock,
        production_stock: prodStock,
        current_stock: currentStock,
        is_admin_only: it.is_admin_only === true,
      };
    })
    .filter((it) => Boolean(it.item_code))
    .filter((it) => includeAdminOnly || !it.is_admin_only)
    .sort((a, b) => compareItemCodesNumeric(a.item_code, b.item_code));

  const visibleCodes = normalizedInv.map((it) => it.item_code);
  const histByDateAndCode = new Map<string, Map<string, number>>();

  for (const row of histRows || []) {
    const td = String(row.target_date || '').trim().slice(0, 10);
    const code = String(row.item_code || '').trim().toUpperCase();
    if (!td || !code) continue;
    let dateMap = histByDateAndCode.get(td);
    if (!dateMap) {
      dateMap = new Map<string, number>();
      histByDateAndCode.set(td, dateMap);
    }
    if (!dateMap.has(code)) {
      dateMap.set(code, Number(row.quantity_consumed ?? 0) || 0);
    }
  }

  // Always compute live fallback stats for any date missing scheduled rows, zeroed out,
  // or missing any visible active item (e.g. newly activated P12 / P13).
  const datesNeedingLiveStats = cleanDates.filter((dateStr) => {
    const dateHist = histByDateAndCode.get(dateStr);
    if (!dateHist || dateHist.size === 0) return true;
    let total = 0;
    for (const c of visibleCodes) {
      total += dateHist.get(c) || 0;
    }
    if (total === 0) return true;
    return visibleCodes.some((c) => !dateHist.has(c));
  });

  const liveStatsByDate = await computeLiveConsumptionStatsForDates(
    supabase,
    datesNeedingLiveStats
  );

  for (const dateStr of cleanDates) {
    const dateHist = histByDateAndCode.get(dateStr) || new Map<string, number>();
    const liveStats = liveStatsByDate.get(dateStr);

    let histVisibleTotal = 0;
    for (const item of normalizedInv) {
      if (!item.is_admin_only && dateHist.has(item.item_code)) {
        histVisibleTotal += dateHist.get(item.item_code) || 0;
      }
    }

    const computeLiveForItem = (code: string, isStaging: boolean): number => {
      if (!liveStats || !liveStats.hasTechrarData || isStaging) return 0;
      if (code === 'P8' || code === 'P12') return liveStats.bagsCount;
      if (code === 'P7') return liveStats.cutleryCount;
      return roundConsumptionQty(liveStats.boqByItem.get(code) || 0);
    };

    const liveTotal = liveStats
      ? normalizedInv.reduce(
          (sum, item) => sum + computeLiveForItem(item.item_code, item.is_admin_only),
          0
        )
      : 0;

    // Prefer scheduled history ONLY when it exists and is non-zero OR when live Techrar also has 0
    const preferScheduledAsBaseline =
      dateHist.size > 0 && (histVisibleTotal > 0 || (liveTotal === 0 && !liveStats?.hasTechrarData));

    let usedScheduled = false;
    let usedLive = false;

    const items: ItemizedConsumptionEntry[] = normalizedInv.map((invItem) => {
      const hasHistRow = dateHist.has(invItem.item_code);
      const histQty = hasHistRow ? roundConsumptionQty(dateHist.get(invItem.item_code) || 0) : 0;
      const liveQty = computeLiveForItem(invItem.item_code, invItem.is_admin_only);

      let consumedQty = 0;
      let dataSource: ConsumptionDataSourceLabel = 'حساب مباشر من فواتير تكرار';

      if (preferScheduledAsBaseline && hasHistRow) {
        consumedQty = histQty;
        dataSource = 'سجل الخصم المجدول';
        usedScheduled = true;
      } else if (!preferScheduledAsBaseline && liveStats?.hasTechrarData) {
        consumedQty = liveQty;
        dataSource = 'حساب مباشر من فواتير تكرار';
        usedLive = true;
      } else if (hasHistRow) {
        consumedQty = histQty;
        dataSource = 'سجل الخصم المجدول';
        usedScheduled = true;
      } else {
        consumedQty = liveQty;
        dataSource = 'حساب مباشر من فواتير تكرار';
        if (liveStats?.hasTechrarData) usedLive = true;
      }

      return {
        item_code: invItem.item_code,
        item_name_ar: invItem.item_name_ar,
        consumed_quantity: consumedQty,
        current_stock: invItem.current_stock,
        main_stock: invItem.main_stock,
        production_stock: invItem.production_stock,
        is_admin_only: invItem.is_admin_only,
        data_source: dataSource,
      };
    });

    const totalUnits = Math.round(
      items.reduce((sum, it) => sum + Number(it.consumed_quantity || 0), 0)
    );
    const hasRecords = usedScheduled || Boolean(liveStats?.hasTechrarData);
    const primarySource: ConsumptionDataSourceLabel | 'لا توجد بيانات' = usedLive && !usedScheduled
      ? 'حساب مباشر من فواتير تكرار'
      : usedScheduled
      ? 'سجل الخصم المجدول'
      : liveStats?.hasTechrarData
      ? 'حساب مباشر من فواتير تكرار'
      : 'لا توجد بيانات';

    output.set(dateStr, {
      target_date: dateStr,
      total_units_consumed: totalUnits,
      has_records: hasRecords && totalUnits > 0,
      packaging_orders_count: liveStats?.bagsCount || 0,
      boq_total_meals: Math.round(liveStats?.boqMealsCount || 0),
      primary_source: primarySource,
      items,
    });
  }

  return output;
}

/**
 * Computes itemized packaging consumption (`P1` through `P13`) for a single date.
 */
export async function getItemizedConsumptionForDate(
  targetDate: string,
  includeAdminOnly: boolean,
  supabaseClient?: ReturnType<typeof getSupabaseAdmin>
): Promise<ItemizedConsumptionEntry[]> {
  const normalizedDate =
    toEnglishDigits(String(targetDate || '')).trim().slice(0, 10) ||
    getRiyadhDateContext().todayRiyadh;
  const map = await getItemizedConsumptionForDates(
    [normalizedDate],
    includeAdminOnly,
    supabaseClient
  );
  return map.get(normalizedDate)?.items || [];
}

/**
 * Formats pre-computed consumption tables as concise Arabic Markdown blocks
 * for direct LLM prompt injection (`بيانات استهلاك التغليف المحسوبة بدقة للتاريخ المطلوب`).
 */
export function formatItemizedConsumptionMarkdown(
  bundles: Array<{
    bundle: DateConsumptionBundle;
    label?: string;
  }>,
  riyadhCtx: RiyadhDateContext
): string {
  if (!bundles || bundles.length === 0) {
    return 'لا توجد بيانات استهلاك متاحة.';
  }

  const lines: string[] = [];
  for (const { bundle, label } of bundles) {
    const tags: string[] = [];
    if (bundle.target_date === riyadhCtx.todayRiyadh) tags.push('اليوم بالرياض');
    if (bundle.target_date === riyadhCtx.yesterdayRiyadh) tags.push('أمس بالرياض');
    if (bundle.target_date === riyadhCtx.operationalTargetDate) tags.push('تاريخ التسليم T+2');
    if (label) tags.push(label);

    const tagText = tags.length > 0 ? ` (${tags.join(' | ')})` : '';
    lines.push(
      `### التاريخ: ${bundle.target_date}${tagText} | المصدر: ${bundle.primary_source} | الإجمالي: ${bundle.total_units_consumed} وحدة`
    );

    if (bundle.total_units_consumed === 0) {
      lines.push(`لا توجد طلبات أو استهلاك مسجل ليوم ${bundle.target_date} (الكمية 0)`);
      continue;
    }

    lines.push('| الكود | الصنف | المستهلك | إجمالي الرصيد المتبقي | الرئيسي | الإنتاج | المصدر |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- |');
    for (const it of bundle.items) {
      if (it.is_admin_only && it.consumed_quantity === 0) continue;
      lines.push(
        `| ${it.item_code} | ${it.item_name_ar} | ${it.consumed_quantity} | ${it.current_stock} | ${it.main_stock} | ${it.production_stock} | ${it.data_source} |`
      );
    }
  }

  return toEnglishDigits(lines.join('\n'));
}
