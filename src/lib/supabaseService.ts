import { supabase } from './supabase';
import { getSessionPurchaseOrders, updateSessionPurchaseOrder } from './mockInventoryData';
import { compareItemCodes, getStockPolicy, CARTON_SIZES } from '@/constants/inventoryCodes';
import { isUuidString, sanitizeCreatorName } from '@/lib/poAuth';
import { extractDriverPhotoUrl } from '@/lib/deliveryWebhook';

export interface SupabaseInventoryItem {
  item_code: string;
  item_name_ar: string;
  item_name_en?: string;
  category_ar?: string;
  category_en?: string;
  current_stock: number;
  /** Main warehouse stock in units (`main_stock` column in `inventory_items`) */
  main_stock?: number;
  /** Production area stock in units (`production_stock` column in `inventory_items`) */
  production_stock?: number;
  /** Carton capacity in units (`units_per_carton` column in `inventory_items`) */
  units_per_carton?: number;
  reorder_level: number;
  /** Daily consumed quantity deducted from stock (`consumed_quantity` column in `inventory_items`) */
  consumed_quantity?: number;
  /** Minimum stock level / reorder point (INTEGER column `min_stock_level`) */
  min_stock_level?: number | null;
  /** Supplier lead time in days (INTEGER column `lead_time_days`) */
  lead_time_days?: number | null;
  /** Last restock date in ISO string format (e.g., '2026-10-21T10:00:00.000Z') */
  last_restock_date?: string | null;
  cost_per_unit?: number;
  supplier_id?: string | null;
  created_at?: string;
  supplier_items?: Array<{
    supplier_id: string;
    price?: number;
    is_available?: boolean;
    suppliers?:
      | { id: string; name_ar?: string; name_en?: string; delivery_time_hours?: number }
      | Array<{ id: string; name_ar?: string; name_en?: string; delivery_time_hours?: number }>
      | null;
  }>;
}

export interface InventoryItem {
  id?: string;
  item_code?: string;
  name?: string;
  item_name_ar?: string;
  item_name_en?: string;
  category?: string;
  category_ar?: string;
  category_en?: string;
  current_stock?: number;
  reorder_level?: number;
  currentStock?: number;
  minThreshold?: number;
  maxCapacity?: number;
  unit?: string;
  unitCost?: number;
  supplier_id?: string | null;
  created_at?: string;
}

export interface SupabaseMenuItem {
  meal_code: string;
  meal_name_ar: string;
  meal_name_en?: string | null;
  category?: string | null;
  category_ar?: string | null;
  category_en?: string | null;
  created_at?: string;
}

export interface MenuItem extends Partial<SupabaseMenuItem> {
  id?: string;
  meal_name_ar: string;
  meal_name_en?: string;
  category_ar?: string;
  category_en?: string;
  price?: number;
  is_active?: boolean;
}

export interface SupabaseBomPackaging {
  id: string;
  meal_code: string;
  inventory_item_code: string;
  quantity_used: number;
}

export interface BomPackagingDetail extends SupabaseBomPackaging {
  inventory_item?: SupabaseInventoryItem;
}

export interface MealWithPackaging extends SupabaseMenuItem {
  packaging: BomPackagingDetail[];
}

export interface SupabaseSupplier {
  id: string;
  name_ar: string;
  name_en?: string;
  delivery_time_hours: number;
  rating: number;
  location_ar?: string;
  location_en?: string;
  created_at?: string;
  cr_number?: string | null;
  tax_number?: string | null;
  // Agreement & terms fields (`public.suppliers`):
  agreement_payment_terms?: string | null;
  agreement_delivery_terms?: string | null;
  agreement_notes?: string | null;
  agreement_updated_at?: string | null;
  agreement_updated_by?: string | null;
  // Manual KPI override fields (`public.suppliers`):
  manual_balance_due?: number | null;
  manual_remaining_units?: number | null;
  // Normalized & UI compatibility fields:
  name?: string;
  category?: string;
  city?: string;
  phone_number?: string;
  phone?: string;
  email?: string;
  leadTime?: string;
  reliability?: string;
  pricingTier?: string;
  activeOrdersCount?: number;
  tags?: string[];
  metrics?: {
    deliverySpeed: number;
    qualityScore: number;
    priceStability: number;
  };
}

/**
 * Strict default ordering of suppliers:
 * 1. الصندوق المناسب
 * 2. أمجد كميت
 * 3. مزايا
 * 4. عالم الوسام
 */
export const DEFAULT_SUPPLIER_ORDER = [
  'الصندوق المناسب',
  'أمجد كميت',
  'مزايا',
  'عالم الوسام',
];

export function sortSuppliersByDefault(list: SupabaseSupplier[]): SupabaseSupplier[] {
  return [...list].sort((a, b) => {
    const nameA = a.name_ar || a.name || '';
    const nameB = b.name_ar || b.name || '';
    const indexA = DEFAULT_SUPPLIER_ORDER.indexOf(nameA);
    const indexB = DEFAULT_SUPPLIER_ORDER.indexOf(nameB);
    const weightA = indexA !== -1 ? indexA : 999;
    const weightB = indexB !== -1 ? indexB : 999;
    return weightA - weightB;
  });
}

/**
 * Fetch all inventory items from the Supabase database with joined supplier mappings in a single query
 */
export async function fetchInventoryItems(): Promise<SupabaseInventoryItem[]> {
  const [invRes, supItemsRes, supsRes] = await Promise.all([
    supabase.from('inventory_items').select('*').order('item_code', { ascending: true }),
    supabase.from('supplier_items').select('supplier_id, inventory_item_code, price, is_available'),
    supabase.from('suppliers').select('id, name_ar, name_en, delivery_time_hours'),
  ]);

  if (invRes.error) {
    console.error('Error in fetchInventoryItems from Supabase:', invRes.error);
    throw new Error(invRes.error.message);
  }
  if (supItemsRes.error) {
    console.error('Error fetching supplier_items in fetchInventoryItems:', supItemsRes.error);
  }
  if (supsRes.error) {
    console.error('Error fetching suppliers in fetchInventoryItems:', supsRes.error);
  }

  const supMap = new Map<string, { id: string; name_ar: string; name_en: string; delivery_time_hours: number }>();
  for (const s of (supsRes.data || []) as Array<{ id: string; name_ar?: string; name_en?: string; delivery_time_hours?: number }>) {
    if (s.id) {
      supMap.set(String(s.id), {
        id: String(s.id),
        name_ar: s.name_ar || '',
        name_en: s.name_en || '',
        delivery_time_hours: Number(s.delivery_time_hours ?? 48),
      });
    }
  }

  const relsByCode = new Map<string, SupabaseInventoryItem['supplier_items']>();
  for (const si of (supItemsRes.data || []) as Array<{ supplier_id: string; inventory_item_code: string; price?: number; is_available?: boolean }>) {
    const code = String(si.inventory_item_code || '').trim().toUpperCase();
    if (!code) continue;
    const sup = supMap.get(String(si.supplier_id));
    const list = relsByCode.get(code) || [];
    list.push({
      supplier_id: si.supplier_id,
      price: Number(si.price ?? 0),
      is_available: Boolean(si.is_available ?? true),
      suppliers: sup,
    });
    relsByCode.set(code, list);
  }

  const data = (invRes.data || []).map((row: any) => {
    const codeUpper = String(row.item_code || '').trim().toUpperCase();
    return {
      ...row,
      supplier_items: relsByCode.get(codeUpper) || [],
    };
  });

  // Strictly preserve live current_stock, reorder_level, and consumed_quantity from Supabase.
  // Only map lead_time_days from joined supplier delivery_time_hours or LEAD_TIME_DAYS policy.
  const items = ((data as unknown as SupabaseInventoryItem[]) || []).map(row => {
    const policy = getStockPolicy(row.item_code);
    const firstRel = Array.isArray(row.supplier_items) ? row.supplier_items[0] : undefined;
    const firstSup = firstRel
      ? Array.isArray(firstRel.suppliers)
        ? firstRel.suppliers[0]
        : firstRel.suppliers
      : undefined;
    const derivedSupplierLeadDays =
      firstSup?.delivery_time_hours != null
        ? Math.max(1, Math.ceil(Number(firstSup.delivery_time_hours) / 24))
        : null;

    const codeUpper = String(row.item_code || '').trim().toUpperCase();
    return {
      ...row,
      current_stock: Number(row.current_stock ?? 0),
      main_stock: row.main_stock !== undefined && row.main_stock !== null
        ? Number(row.main_stock)
        : Number(row.current_stock ?? 0),
      production_stock: Number(row.production_stock ?? 0),
      units_per_carton:
        row.units_per_carton !== undefined && row.units_per_carton !== null && Number(row.units_per_carton) > 0
          ? Number(row.units_per_carton)
          : (CARTON_SIZES[codeUpper] || 1),
      reorder_level: Number(row.reorder_level ?? 0),
      consumed_quantity: Number(row.consumed_quantity ?? 0),
      lead_time_days: row.lead_time_days ?? policy.lead_time_days ?? derivedSupplierLeadDays,
    };
  });
  // Frontend Data Transformation: PostgreSQL standard .order('item_code') sorts lexicographically
  // as P1, P10, P2, P3. Here we apply strict numerical/alphanumeric transformation so P1..P11
  // are sorted strictly ascending (P1, P2 ... P9, P10, P11).
  return items.sort((a, b) => compareItemCodes(a.item_code, b.item_code));
}

export interface SupabaseConsumptionHistoryRow {
  id?: string | number;
  item_code: string;
  target_date: string;
  balance_before: number;
  quantity_consumed: number;
  balance_after: number;
  created_at?: string;
}

/**
 * Hard Cutoff / Go-Live Date:
 * Warehouse stocktake was performed on Nov 6, 2026.
 * All consumption and history must strictly begin on Nov 7, 2026 (2026-11-07).
 */
export const INVENTORY_CUTOFF_DATE = '2026-11-07';

/**
 * Fetch historical consumption logs for a specific item from `inventory_consumption_history`
 * filtered by optional startDate and endDate (YYYY-MM-DD).
 */
export async function fetchItemConsumptionHistory(
  itemCode: string,
  startDate?: string,
  endDate?: string
): Promise<SupabaseConsumptionHistoryRow[]> {
  const code = (itemCode || '').trim().toUpperCase();
  if (!code) return [];

  // When running in the browser, call the server route which uses getSupabaseAdmin() to safely bypass RLS
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams({ item_code: code });
    if (startDate && startDate.trim()) params.append('start_date', startDate.trim());
    if (endDate && endDate.trim()) params.append('end_date', endDate.trim());

    const res = await fetch(`/api/inventory/consumption-history?${params.toString()}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || `HTTP error ${res.status}`);
    }

    const json = await res.json();
    return ((json.data as SupabaseConsumptionHistoryRow[]) || []).map(row => ({
      id: row.id,
      item_code: String(row.item_code || code).toUpperCase(),
      target_date: String(row.target_date || ''),
      balance_before: Number(row.balance_before ?? 0),
      quantity_consumed: Number(row.quantity_consumed ?? 0),
      balance_after: Number(row.balance_after ?? 0),
      created_at: row.created_at,
    }));
  }

  // Server-side fallback: enforce INVENTORY_CUTOFF_DATE
  const effectiveStart = (!startDate || startDate.trim() < INVENTORY_CUTOFF_DATE)
    ? INVENTORY_CUTOFF_DATE
    : startDate.trim();

  let query = supabase
    .from('inventory_consumption_history')
    .select('id, item_code, target_date, balance_before, quantity_consumed, balance_after, created_at')
    .eq('item_code', code)
    .gte('target_date', effectiveStart)
    .order('target_date', { ascending: false });

  if (endDate && endDate.trim()) {
    query = query.lte('target_date', endDate.trim());
  }

  const { data, error } = await query;

  if (error) {
    console.error(`Error fetching consumption history for ${code}:`, error.message);
    throw new Error(error.message);
  }

  return ((data as unknown as SupabaseConsumptionHistoryRow[]) || []).map(row => ({
    id: row.id,
    item_code: String(row.item_code || code).toUpperCase(),
    target_date: String(row.target_date || ''),
    balance_before: Number(row.balance_before ?? 0),
    quantity_consumed: Number(row.quantity_consumed ?? 0),
    balance_after: Number(row.balance_after ?? 0),
    created_at: row.created_at,
  }));
}

/**
 * Fetch detailed consumption history rows for all items within a date range
 * from `inventory_consumption_history`.
 */
export async function fetchConsumptionHistoryByDateRange(
  startDate?: string,
  endDate?: string
): Promise<SupabaseConsumptionHistoryRow[]> {
  const start = (startDate || '').trim();
  const end = (endDate || '').trim();

  if (typeof window !== 'undefined') {
    const params = new URLSearchParams();
    if (start) params.append('start_date', start);
    if (end) params.append('end_date', end);

    const res = await fetch(`/api/inventory/consumption-history?${params.toString()}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      console.warn('Failed to fetch consumption history by date range:', res.status);
      return [];
    }

    const json = await res.json();
    return ((json.data as SupabaseConsumptionHistoryRow[]) || []).map(row => ({
      id: row.id,
      item_code: String(row.item_code || '').toUpperCase(),
      target_date: String(row.target_date || ''),
      balance_before: Number(row.balance_before ?? 0),
      quantity_consumed: Number(row.quantity_consumed ?? 0),
      balance_after: Number(row.balance_after ?? 0),
      created_at: row.created_at,
    }));
  }

  // Server-side fallback: enforce INVENTORY_CUTOFF_DATE
  const effectiveStart = (!start || start < INVENTORY_CUTOFF_DATE)
    ? INVENTORY_CUTOFF_DATE
    : start;

  let query = supabase
    .from('inventory_consumption_history')
    .select('id, item_code, target_date, balance_before, quantity_consumed, balance_after, created_at')
    .gte('target_date', effectiveStart)
    .order('target_date', { ascending: true })
    .order('item_code', { ascending: true });

  if (end) {
    query = query.lte('target_date', end);
  }

  const { data, error } = await query;
  if (error) {
    console.warn('Error fetching consumption history by date range:', error.message);
    return [];
  }

  return ((data as unknown as SupabaseConsumptionHistoryRow[]) || []).map(row => ({
    id: row.id,
    item_code: String(row.item_code || '').toUpperCase(),
    target_date: String(row.target_date || ''),
    balance_before: Number(row.balance_before ?? 0),
    quantity_consumed: Number(row.quantity_consumed ?? 0),
    balance_after: Number(row.balance_after ?? 0),
    created_at: row.created_at,
  }));
}

/**
 * Fetch aggregated consumption for all inventory items for a given date range
 * from `inventory_consumption_history`.
 * Returns a map of { [item_code: string]: total_quantity_consumed }.
 */
export async function fetchAllItemsConsumption(
  startDate?: string,
  endDate?: string
): Promise<Record<string, number>> {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams();
    if (startDate && startDate.trim()) params.append('start_date', startDate.trim());
    if (endDate && endDate.trim()) params.append('end_date', endDate.trim());

    const res = await fetch(`/api/inventory/consumption-history?${params.toString()}`, {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      console.warn('Failed to fetch all items consumption:', res.status);
      return {};
    }

    const json = await res.json();
    return (json.consumptionByItem as Record<string, number>) || {};
  }

  // Server-side fallback: enforce INVENTORY_CUTOFF_DATE
  const effectiveStart = (!startDate || startDate.trim() < INVENTORY_CUTOFF_DATE)
    ? INVENTORY_CUTOFF_DATE
    : startDate.trim();

  let query = supabase
    .from('inventory_consumption_history')
    .select('item_code, target_date, quantity_consumed')
    .gte('target_date', effectiveStart);

  if (endDate && endDate.trim()) {
    query = query.lte('target_date', endDate.trim());
  }

  const { data, error } = await query;
  if (error) {
    console.warn('Error fetching all items consumption:', error.message);
    return {};
  }

  const map: Record<string, number> = {};
  for (const row of (data || [])) {
    const code = String(row.item_code || '').trim().toUpperCase();
    if (code) {
      map[code] = (map[code] || 0) + (Number(row.quantity_consumed) || 0);
    }
  }
  return map;
}

function normalizeSupplier(row: any, overrides?: Partial<SupabaseSupplier>): SupabaseSupplier {
  const phoneVal = overrides?.phone_number || overrides?.phone || row?.phone_number || row?.phone || '+966 12 654 3210';
  return {
    ...row,
    ...overrides,
    cr_number: overrides?.cr_number !== undefined ? overrides.cr_number : (row?.cr_number || null),
    tax_number: overrides?.tax_number !== undefined ? overrides.tax_number : (row?.tax_number || null),
    manual_balance_due:
      overrides?.manual_balance_due !== undefined
        ? overrides.manual_balance_due
        : row?.manual_balance_due !== undefined && row?.manual_balance_due !== null
        ? Number(row.manual_balance_due)
        : null,
    manual_remaining_units:
      overrides?.manual_remaining_units !== undefined
        ? overrides.manual_remaining_units
        : row?.manual_remaining_units !== undefined && row?.manual_remaining_units !== null
        ? Number(row.manual_remaining_units)
        : null,
    name: row?.name_ar || row?.name_en || overrides?.name || '',
    city: row?.location_ar || row?.location_en || overrides?.city || 'جدة',
    leadTime: row?.delivery_time_hours ? `${row.delivery_time_hours} ساعة` : (overrides?.leadTime || '24 ساعة'),
    category: overrides?.category || row?.category || 'تغليف ومستلزمات تشغيل',
    phone: phoneVal,
    phone_number: phoneVal,
    email: overrides?.email || row?.email || 'orders@supplier.sa',
    reliability: overrides?.reliability || row?.reliability || '98%',
    pricingTier: overrides?.pricingTier || row?.pricingTier || 'أسعار جملة معتمدة',
    activeOrdersCount: overrides?.activeOrdersCount ?? row?.activeOrdersCount ?? 1,
    tags: overrides?.tags || row?.tags || ['تغليف وعلب', 'مورد معتمد'],
    metrics: overrides?.metrics || row?.metrics || {
      deliverySpeed: Math.round(Math.min(99, Math.max(80, 100 - ((row?.delivery_time_hours || 24) - 20) * 0.5))),
      qualityScore: Math.round((row?.rating || 4.5) * 20),
      priceStability: 95,
    },
  };
}

/**
 * Fetch all real suppliers from the Supabase database in strict default order
 */
export async function fetchSuppliers(): Promise<SupabaseSupplier[]> {
  let { data, error } = await supabase
    .from('suppliers')
    .select('*')
    .order('created_at', { ascending: true });

  if (error) {
    const fallback = await supabase
      .from('suppliers')
      .select('id, name_ar, name_en, delivery_time_hours, rating, location_ar, location_en, cr_number, tax_number, phone_number, created_at')
      .order('created_at', { ascending: true });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    console.error('Error in fetchSuppliers from Supabase:', error.message);
    throw new Error(error.message);
  }

  const normalized = ((data as SupabaseSupplier[]) || []).map(row => normalizeSupplier(row));
  return sortSuppliersByDefault(normalized);
}

/**
 * Insert a new supplier into Supabase
 */
export async function addSupplier(supplierData: {
  name_ar: string;
  name_en?: string;
  delivery_time_hours: number;
  rating: number;
  location_ar?: string;
  location_en?: string;
  phone_number?: string;
  phone?: string;
  category?: string;
  pricingTier?: string;
  cr_number?: string | null;
  tax_number?: string | null;
}): Promise<SupabaseSupplier> {
  const phoneVal = supplierData.phone_number || supplierData.phone || null;
  const insertPayload = {
    name_ar: supplierData.name_ar,
    name_en: supplierData.name_en || supplierData.name_ar,
    delivery_time_hours: supplierData.delivery_time_hours,
    rating: supplierData.rating,
    location_ar: supplierData.location_ar || 'جدة',
    location_en: supplierData.location_en || 'Jeddah',
    phone_number: phoneVal,
    cr_number: supplierData.cr_number || null,
    tax_number: supplierData.tax_number || null,
  };

  const { data, error } = await supabase
    .from('suppliers')
    .insert([insertPayload])
    .select()
    .single();

  if (error) {
    console.error('Error in addSupplier to Supabase:', error.message);
    throw new Error(error.message);
  }

  return normalizeSupplier(data, supplierData);
}

/**
 * Update an existing supplier in Supabase
 */
export async function updateSupplier(
  id: string,
  supplierData: Partial<SupabaseSupplier>
): Promise<SupabaseSupplier> {
  const updatePayload: Record<string, any> = {};
  if (supplierData.name_ar !== undefined) updatePayload.name_ar = supplierData.name_ar;
  if (supplierData.name_en !== undefined) updatePayload.name_en = supplierData.name_en;
  if (supplierData.delivery_time_hours !== undefined) updatePayload.delivery_time_hours = supplierData.delivery_time_hours;
  if (supplierData.rating !== undefined) updatePayload.rating = supplierData.rating;
  if (supplierData.location_ar !== undefined) updatePayload.location_ar = supplierData.location_ar;
  if (supplierData.location_en !== undefined) updatePayload.location_en = supplierData.location_en;
  if (supplierData.phone_number !== undefined || supplierData.phone !== undefined) {
    updatePayload.phone_number = supplierData.phone_number || supplierData.phone;
  }
  if (supplierData.cr_number !== undefined) updatePayload.cr_number = supplierData.cr_number;
  if (supplierData.tax_number !== undefined) updatePayload.tax_number = supplierData.tax_number;

  const { data, error } = await supabase
    .from('suppliers')
    .update(updatePayload)
    .eq('id', id)
    .select()
    .single();

  if (error) {
    console.error(`Error in updateSupplier ${id} in Supabase:`, error.message);
    throw new Error(error.message);
  }

  return normalizeSupplier(data, supplierData);
}

/**
 * Upload an invoice copy to Supabase Storage (`invoices`, `delivery-proofs`, or `procurement-docs` bucket under `po-invoices/`).
 * Returns the public URL of the uploaded file.
 * Sanitizes all file names and paths to safe ASCII characters to prevent Supabase 400 'Invalid key' errors.
 */
export async function uploadInvoice(file: File, poNumber: string): Promise<string> {
  const processedFile = file.type.startsWith('image/')
    ? await compressImageInBrowser(file, 1400, 0.78)
    : file;
  const cleanPo = String(poNumber || 'po').replace(/[^a-zA-Z0-9_-]/g, '');
  const rawExt =
    processedFile.name && processedFile.name.includes('.')
      ? processedFile.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || 'pdf'
      : processedFile.type.startsWith('image/')
      ? 'jpg'
      : 'pdf';
  const safeRandom = Math.random().toString(36).substring(7);
  const filePath = `po-invoices/invoice-${cleanPo ? cleanPo + '-' : ''}${Date.now()}-${safeRandom}.${rawExt}`;

  const safeFile =
    processedFile.name && /^[a-zA-Z0-9._-]+$/.test(processedFile.name)
      ? processedFile
      : new File([processedFile], `invoice-${Date.now()}-${safeRandom}.${rawExt}`, {
          type: processedFile.type || 'application/pdf',
        });

  const candidateBuckets = ['invoices', 'delivery-proofs', 'procurement-docs'];
  let lastError: string | null = null;

  for (const bucketName of candidateBuckets) {
    try {
      const { data, error } = await supabase.storage
        .from(bucketName)
        .upload(filePath, safeFile, {
          contentType: safeFile.type || 'application/pdf',
          upsert: true,
        });

      if (!error) {
        const targetPath = data?.path || filePath;
        const { data: publicUrlData } = supabase.storage
          .from(bucketName)
          .getPublicUrl(targetPath);
        return publicUrlData.publicUrl;
      }
      lastError = error.message;
    } catch (err: unknown) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  // Fallback to data URL for small files if no storage bucket is reachable
  if (typeof window !== 'undefined' && safeFile.size <= 450 * 1024) {
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('تعذر قراءة ملف الفاتورة'));
      reader.readAsDataURL(safeFile);
    });
  }

  throw new Error(`فشل رفع الفاتورة إلى التخزين: ${lastError || 'خطأ في التخزين'}`);
}

/**
 * Mark a Purchase Order as received/completed in `public.purchase_orders`.
 * STRICT DATA INTEGRITY RULE:
 * This function ONLY updates `public.purchase_orders` and NEVER modifies `public.inventory_items`
 * (`main_stock`, `production_stock`, `current_stock`) or `public.inventory_adjustments`.
 */
export async function receivePurchaseOrder(
  poNumber: string,
  receivedQty: number,
  invoiceUrl: string,
  signature?: string,
  itemCode?: string
): Promise<{ success: boolean; newStock: number; itemCode: string }> {
  // Support both (poNumber, receivedQty, invoiceUrl, signature, itemCode) and legacy (poNumber, receivedQty, invoiceUrl, itemCode, signature)
  let actualSignature = signature;
  let targetItemCode = itemCode;

  if (
    signature &&
    (signature.startsWith('ITEM-') || signature.startsWith('RAW-') || signature.startsWith('PKG-') || signature.startsWith('inv-') || signature.startsWith('P')) &&
    itemCode &&
    !itemCode.startsWith('ITEM-') &&
    !itemCode.startsWith('RAW-') &&
    !itemCode.startsWith('PKG-') &&
    !itemCode.startsWith('inv-') &&
    !itemCode.startsWith('P')
  ) {
    targetItemCode = signature;
    actualSignature = itemCode;
  }

  // Audit log for traceability
  console.info(`[RECEIVING AUDIT] PO: ${poNumber} | Qty: ${receivedQty} | Signed by: ${actualSignature || 'N/A'} | Invoice: ${invoiceUrl}`);

  // 1. Resolve corresponding item code and supplier_id
  const sessionPO = getSessionPurchaseOrders().find(p => p.id === poNumber);
  if (!targetItemCode && sessionPO?.itemId) {
    targetItemCode = sessionPO.itemId;
  }

  let supplierId = sessionPO?.supplier_id || sessionPO?.supplierId;

  // If supplier_id not set on sessionPO, look up supplier by name from suppliers table
  if (!supplierId && sessionPO?.supplierName) {
    try {
      const { data: matchedSup } = await supabase
        .from('suppliers')
        .select('id')
        .or(`name_ar.eq.${sessionPO.supplierName},name_en.eq.${sessionPO.supplierName}`)
        .maybeSingle();
      if (matchedSup?.id) {
        supplierId = matchedSup.id;
      }
    } catch {
      // ignore
    }

    if (!supplierId) {
      const sName = sessionPO.supplierName.trim();
      if (sName.includes('الصندوق')) supplierId = '11111111-1111-1111-1111-111111111111';
      else if (sName.includes('مزايا')) supplierId = '22222222-2222-2222-2222-222222222222';
      else if (sName.includes('كميت')) supplierId = '33333333-3333-3333-3333-333333333333';
      else if (sName.includes('الوسام')) supplierId = '44444444-4444-4444-4444-444444444444';
    }
  }

  // Try checking purchase_orders table if it exists in Supabase
  try {
    const { data: poRow } = await supabase
      .from('purchase_orders')
      .select('item_id, item_code, supplier_id')
      .eq('id', poNumber)
      .maybeSingle();
    if (!targetItemCode && (poRow?.item_code || poRow?.item_id)) {
      targetItemCode = poRow.item_code || poRow.item_id;
    }
    if (!supplierId && poRow?.supplier_id) {
      supplierId = poRow.supplier_id;
    }
  } catch {
    // purchase_orders table query optional
  }

  // 2. Update purchase_orders table: set status to "تم الاستلام", and store invoiceUrl, signature, and supplier_id
  try {
    const poPayload: Record<string, any> = {
      status: 'تم الاستلام',
      invoice_url: invoiceUrl,
      receiver_signature: actualSignature || null,
    };

    const { error: poErr } = await supabase
      .from('purchase_orders')
      .update(poPayload)
      .eq('po_number', poNumber);

    if (poErr) {
      console.warn('purchase_orders table update notice:', poErr.message);
    }
  } catch (err) {
    console.warn('purchase_orders table update exception:', err);
  }

  // Synchronize in-memory session purchase orders with explicit status and supplier_id
  updateSessionPurchaseOrder(poNumber, {
    status: 'تم الاستلام',
    receivedQuantity: Number(receivedQty),
    invoiceUrl,
    receiverSignature: actualSignature,
    receivedAt: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    ...(supplierId ? { supplier_id: supplierId, supplierId } : {}),
  });

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('purchase_order_received', {
        detail: {
          id: poNumber,
          poNumber,
          supplier_id: supplierId,
          supplierId,
          invoiceUrl,
          receivedQuantity: Number(receivedQty),
        },
      })
    );
  }

  // STRICT DATA INTEGRITY RULE:
  // Do NOT update public.inventory_items or insert into public.inventory_adjustments from PO receipt.
  // Stock additions are performed manually from the Inventory module after physical inspection.
  return {
    success: true,
    newStock: Number(receivedQty) || 0,
    itemCode: targetItemCode || '',
  };
}

export interface BatchReceivedItemInput {
  itemCode: string;
  quantityCartons: number;
}

export async function batchReceiveInventory(
  receivedItems: BatchReceivedItemInput[],
  poNumber?: string,
  invoiceUrl?: string,
  signature?: string
): Promise<{ success: boolean; updatedItems: { itemCode: string; addedUnits: number; newStock: number }[] }> {
  const updatedItems: { itemCode: string; addedUnits: number; newStock: number }[] = [];
  const nowIso = new Date().toISOString();

  for (const item of receivedItems) {
    const code = item.itemCode.toUpperCase();
    const cartons = Number(item.quantityCartons) || 0;
    if (cartons <= 0) continue;
    const cSize = CARTON_SIZES[code] || 1;
    const addedUnits = cartons * cSize;

    let finalStock = addedUnits;
    try {
      const { data: cur } = await supabase
        .from('inventory_items')
        .select('item_code, current_stock')
        .eq('item_code', code)
        .maybeSingle();

      if (cur) {
        finalStock = (Number(cur.current_stock) || 0) + addedUnits;
        const { error: err1 } = await supabase
          .from('inventory_items')
          .update({
            current_stock: finalStock,
            last_restock_date: nowIso,
          })
          .eq('item_code', code);
        if (err1) {
          await supabase
            .from('inventory_items')
            .update({ current_stock: finalStock })
            .eq('item_code', code);
        }
      }
    } catch (e) {
      console.warn(`Error updating stock for ${code}:`, e);
    }
    updatedItems.push({ itemCode: code, addedUnits, newStock: finalStock });
  }

  // Update PO if provided
  if (poNumber) {
    try {
      await supabase
        .from('purchase_orders')
        .update({
          status: 'تم الاستلام',
          receiver_signature: signature || null,
          invoice_url: invoiceUrl || null,
        })
        .eq('po_number', poNumber);
    } catch (poErr) {
      console.warn('purchase_orders table update exception:', poErr);
    }

    updateSessionPurchaseOrder(poNumber, {
      status: 'تم الاستلام',
      invoiceUrl: invoiceUrl || undefined,
      receiverSignature: signature,
      receivedAt: new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' }),
    });

    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('purchase_order_received', {
          detail: {
            id: poNumber,
            poNumber,
            invoiceUrl,
          },
        })
      );
    }
  }

  return { success: true, updatedItems };
}

/**
 * Purchase Orders Model & Dynamic Fetching from Supabase
 */
export interface SupabasePurchaseOrderItem {
  itemId: string;
  itemName: string;
  quantity: number;
  cartons?: number;
  unitPrice?: number;
  subtotal?: number;
}

export interface SupabasePurchaseOrder {
  id: string; // mapped from po_number
  po_number: string;
  itemId: string; // mapped from inventory_item_code
  itemName: string;
  items?: SupabasePurchaseOrderItem[];
  supplierName: string;
  supplier_id: string;
  supplierId: string;
  quantity: number;
  totalCost: number;
  status: string;
  createdAt: string;
  createdBy: string;
  createdById?: string;
  invoiceUrl?: string;
  invoice_url?: string;
  receiverSignature?: string;
  receiver_signature?: string;
  receivedQuantity?: number;
  received_quantity?: number;
  damagedQuantity?: number;
  damaged_quantity?: number;
  receivedAt?: string;
  received_at?: string;
  notes?: string | null;
  payment_type?: 'full_payment' | 'deposit_and_balance' | 'full_credit' | string | null;
  delivery_token?: string | null;
  deliveryToken?: string | null;
  arrival_photo_url?: string | null;
  arrivalPhotoUrl?: string | null;
  arrival_gps?: string | null;
  arrivalGps?: string | null;
  arrived_at?: string | null;
  arrivedAt?: string | null;
}

export function generateDeliveryToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`.slice(0, 16);
}

export function generateUniquePoNumber(existingIds?: Iterable<string>): string {
  const existingSet = new Set(
    existingIds ? Array.from(existingIds, (id) => String(id || '').trim().toUpperCase()) : []
  );
  for (let attempt = 0; attempt < 10; attempt++) {
    const candidate = `PO-${String(Date.now()).slice(-4)}${Math.floor(10 + Math.random() * 90)}`;
    if (!existingSet.has(candidate.toUpperCase())) {
      return candidate;
    }
  }
  return `PO-${Date.now().toString().slice(-6)}`;
}

/**
 * Fetch all purchase orders from Supabase with joins to suppliers, inventory_items,
 * and resolved creator full names (`profiles.full_name` / `user_metadata.full_name` / `app_users`).
 */
export async function fetchPurchaseOrders(): Promise<SupabasePurchaseOrder[]> {
  if (typeof window !== 'undefined') {
    try {
      const res = await fetch('/api/purchase-orders', { cache: 'no-store' });
      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json.purchaseOrders)) {
          return json.purchaseOrders;
        }
      }
    } catch (apiErr) {
      console.warn('Fallback to direct Supabase PO fetch:', apiErr);
    }
  }

  const { data, error } = await supabase
    .from('purchase_orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Failed to fetch purchase orders from Supabase:', error);
    throw new Error(`خطأ في جلب أوامر الشراء من Supabase: ${error.message}`);
  }

  const [supRes, invRes] = await Promise.all([
    supabase.from('suppliers').select('id, name_ar, name_en'),
    supabase.from('inventory_items').select('item_code, item_name_ar, category_ar'),
  ]);
  if (supRes.error) {
    console.error('Failed to fetch suppliers in fetchPurchaseOrders:', supRes.error);
  }
  if (invRes.error) {
    console.error('Failed to fetch inventory_items in fetchPurchaseOrders:', invRes.error);
  }

  const supplierMap = new Map<string, { id: string; name_ar?: string; name_en?: string }>();
  for (const s of (supRes.data || []) as Array<{ id: string; name_ar?: string; name_en?: string }>) {
    if (s.id) supplierMap.set(String(s.id), s);
  }
  const inventoryMap = new Map<string, { item_code: string; item_name_ar?: string; category_ar?: string }>();
  for (const i of (invRes.data || []) as Array<{ item_code: string; item_name_ar?: string; category_ar?: string }>) {
    const k = String(i.item_code || '').trim().toUpperCase();
    if (k) inventoryMap.set(k, i);
  }

  const rows = data || [];
  const uuidList = Array.from(
    new Set(
      rows
        .map((r: any) => String(r.created_by || '').trim())
        .filter(v => isUuidString(v))
    )
  );

  const profileNames = new Map<string, string>();
  if (uuidList.length > 0) {
    try {
      const { data: profData, error: profErr } = await supabase
        .from('profiles')
        .select('id, full_name')
        .in('id', uuidList);
      if (!profErr && Array.isArray(profData)) {
        for (const p of profData as Array<{ id: string; full_name?: string | null }>) {
          const clean = sanitizeCreatorName(p.full_name);
          if (p.id && clean) profileNames.set(p.id, clean);
        }
      }
    } catch {
      // Optional `profiles` table lookup
    }

    try {
      const { data: authData } = await supabase.auth.getUser();
      const authUser = authData?.user;
      if (authUser?.id && !profileNames.has(authUser.id)) {
        const metaFullName = sanitizeCreatorName(
          (authUser.user_metadata?.full_name as string | undefined) ||
          (authUser.user_metadata?.name as string | undefined)
        );
        if (metaFullName) {
          profileNames.set(authUser.id, metaFullName);
        }
      }
    } catch {
      // Optional auth metadata lookup
    }
  }

  const groupedMap = new Map<string, SupabasePurchaseOrder>();
  const legacyTokens = new Set(['', 'human', 'ai_agent', 'ai agent', 'system user', 'مستخدم النظام', 'موظف المشتريات']);

  for (const row of rows as any[]) {
    const sup = row.supplier_id ? supplierMap.get(String(row.supplier_id)) : undefined;
    const code = String(row.inventory_item_code || '').trim().toUpperCase();
    const inv = code ? inventoryMap.get(code) : undefined;
    const supName = sup?.name_ar || sup?.name_en || 'المورد المعتمد';
    const jsonItemsList = Array.isArray(row.items) ? row.items : [];
    const itemName =
      inv?.item_name_ar ||
      (jsonItemsList[0]?.item_name ? String(jsonItemsList[0].item_name) : '') ||
      code ||
      'صنف توريد';
    const qty = Number(row.quantity) || 0;
    const cost = Number(row.total_cost) || 0;
    const poNum = String(row.po_number || '').trim();
    if (!poNum) continue;

    const rawCreatedBy = String(row.created_by || '').trim();
    let normalizedCreatedBy = '';
    let createdById: string | undefined = undefined;

    if (isUuidString(rawCreatedBy)) {
      createdById = rawCreatedBy;
      normalizedCreatedBy = profileNames.get(rawCreatedBy) || rawCreatedBy;
    } else {
      const cleaned = sanitizeCreatorName(rawCreatedBy);
      if (cleaned && !legacyTokens.has(cleaned.toLowerCase()) && !legacyTokens.has(rawCreatedBy.toLowerCase())) {
        normalizedCreatedBy = cleaned;
      }
    }

    const existing = groupedMap.get(poNum);
    if (!existing) {
      groupedMap.set(poNum, {
        id: poNum,
        po_number: poNum,
        itemId: code,
        itemName,
        items: code ? [{ itemId: code, itemName, quantity: qty }] : [],
        supplierName: supName,
        supplier_id: row.supplier_id,
        supplierId: row.supplier_id,
        quantity: qty,
        totalCost: cost,
        status: row.status || 'PENDING_APPROVAL',
        createdAt: row.created_at ? new Date(row.created_at).toLocaleDateString('en-US') : '',
        createdBy: normalizedCreatedBy,
        createdById,
        invoiceUrl: row.invoice_url || undefined,
        invoice_url: row.invoice_url || undefined,
        receiverSignature: row.receiver_signature || undefined,
        receiver_signature: row.receiver_signature || undefined,
        delivery_token: row.delivery_token || undefined,
        deliveryToken: row.delivery_token || undefined,
        arrival_photo_url: extractDriverPhotoUrl(row) || row.arrival_photo_url || undefined,
        arrivalPhotoUrl: extractDriverPhotoUrl(row) || row.arrival_photo_url || undefined,
        arrival_gps: row.arrival_gps || undefined,
        arrivalGps: row.arrival_gps || undefined,
        arrived_at: row.arrived_at || undefined,
        arrivedAt: row.arrived_at || undefined,
        ...(typeof row.is_archived === 'boolean' ? { is_archived: row.is_archived } : {}),
      });
    } else {
      existing.quantity += qty;
      existing.totalCost = Number((existing.totalCost + cost).toFixed(2));
      if (code) {
        const currentItems = existing.items || [];
        const matchIdx = currentItems.findIndex(it => it.itemId === code);
        if (matchIdx >= 0) {
          currentItems[matchIdx].quantity += qty;
        } else {
          currentItems.push({ itemId: code, itemName, quantity: qty });
        }
        existing.items = currentItems;
        if (currentItems.length > 1) {
          existing.itemName = `${currentItems[0].itemName} (+${currentItems.length - 1})`;
        }
      }
      if (!existing.createdBy && normalizedCreatedBy) {
        existing.createdBy = normalizedCreatedBy;
      }
      if (!existing.createdById && createdById) {
        existing.createdById = createdById;
      }
    }
  }

  return Array.from(groupedMap.values());
}

export interface ConsolidatedPOItemInput {
  item_code: string;
  item_name: string;
  quantity: number;
  cartons?: number;
  unit_price: number;
  subtotal: number;
  carton_price?: number;
  units_per_carton?: number;
  agreed_units?: number;
  received_units?: number;
  vat_enabled?: boolean;
  vat_amount?: number;
  subtotal_before_vat?: number;
}

/**
 * Create a consolidated multi-item Purchase Order sharing ONE `po_number` and ONE `delivery_token`.
 */
export async function createConsolidatedPurchaseOrder(poData: {
  po_number?: string;
  supplier_id?: string;
  items: ConsolidatedPOItemInput[];
  status?: string;
  created_by: string;
  notes?: string | null;
  delivery_token?: string | null;
  invoice_url?: string | null;
}): Promise<SupabasePurchaseOrder> {
  const creatorUserId = (poData.created_by || '').trim();
  if (!creatorUserId) {
    throw new Error('لا يمكن إنشاء أمر شراء بدون جلسة مستخدم موثقة (Missing user.id)');
  }
  if (!Array.isArray(poData.items) || poData.items.length === 0) {
    throw new Error('يرجى إضافة صنف واحد على الأقل إلى أمر الشراء');
  }

  // Clean each line's inventory code: extract "P6" from "سليف مطبوع (P6)"
  // Store all extra metadata inside the items JSONB array
  const cleanedItems = poData.items.map((it) => {
    const raw = String(it.item_code || '').trim();
    const paren = raw.match(/\(([^()]+)\)\s*$/);
    const cleanCode = (paren ? paren[1] : raw).trim().toUpperCase();
    return {
      item_code: cleanCode,
      item_name: it.item_name || raw,
      quantity: it.quantity,
      cartons: it.cartons,
      unit_price: it.unit_price,
      subtotal: it.subtotal,
      ...(it.carton_price != null ? { carton_price: it.carton_price } : {}),
      ...(it.units_per_carton != null ? { units_per_carton: it.units_per_carton } : {}),
      agreed_units: it.agreed_units ?? it.quantity,
      received_units: it.received_units ?? 0,
      ...(it.vat_enabled ? { vat_enabled: true } : {}),
      ...(it.vat_amount != null ? { vat_amount: it.vat_amount } : {}),
      ...(it.subtotal_before_vat != null ? { subtotal_before_vat: it.subtotal_before_vat } : {}),
    };
  });

  const poNumber = poData.po_number || generateUniquePoNumber();
  const resolvedToken = (poData.delivery_token || '').trim() || generateDeliveryToken();

  // Strictly whitelist only valid top-level columns for public.purchase_orders
  const whitelistedPayload = {
    po_number: poNumber,
    supplier_id: poData.supplier_id || null,
    status: poData.status || 'PENDING_APPROVAL',
    created_by: creatorUserId,
    notes: poData.notes || null,
    delivery_token: resolvedToken,
    invoice_url: poData.invoice_url || null,
    items: cleanedItems,
  };

  const res = await fetch('/api/purchase-orders', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(whitelistedPayload),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || !json?.purchaseOrder) {
    throw new Error(json?.error || 'تعذر حفظ أمر الشراء الموحّد في قاعدة البيانات');
  }
  return json.purchaseOrder as SupabasePurchaseOrder;
}

/**
 * Create and insert a new Purchase Order into Supabase `purchase_orders` table.
 * Links `created_by` strictly to the authenticated Supabase user ID (`user.id`).
 */
export async function createPurchaseOrder(poData: {
  po_number?: string;
  supplier_id?: string;
  inventory_item_code: string;
  quantity: number;
  total_cost: number;
  status?: string;
  created_by: string;
  notes?: string | null;
  payment_type?: string | null;
  delivery_token?: string | null;
}): Promise<SupabasePurchaseOrder> {
  const creatorUserId = (poData.created_by || '').trim();
  if (!creatorUserId) {
    throw new Error('لا يمكن إنشاء أمر شراء بدون جلسة مستخدم موثقة (Missing user.id)');
  }

  const resolvedToken = (poData.delivery_token || '').trim() || generateDeliveryToken();

  if (typeof window !== 'undefined') {
    const res = await fetch('/api/purchase-orders', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...poData, delivery_token: resolvedToken }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(json?.error || 'تعذر حفظ أمر الشراء في قاعدة البيانات');
    }
    if (json?.purchaseOrder) {
      return json.purchaseOrder as SupabasePurchaseOrder;
    }
  }

  const poNumber = poData.po_number || `PO-${Math.floor(1000 + Math.random() * 9000)}`;
  const selectColumns = `
      po_number,
      supplier_id,
      inventory_item_code,
      quantity,
      total_cost,
      status,
      created_at,
      created_by,
      invoice_url,
      receiver_signature
    `;

  const basePayload = {
    po_number: poNumber,
    supplier_id: poData.supplier_id || null,
    inventory_item_code: poData.inventory_item_code,
    quantity: poData.quantity,
    total_cost: poData.total_cost,
    status: poData.status || 'PENDING_APPROVAL',
    created_by: creatorUserId,
  };

  const { data, error } = await supabase
    .from('purchase_orders')
    .insert([basePayload])
    .select(selectColumns)
    .single();

  if (error || !data) {
    console.error('Failed to insert purchase order into Supabase:', error);
    throw new Error(`تعذر حفظ أمر الشراء في Supabase: ${error?.message || 'Unknown error'}`);
  }

  const rowData = data as any;
  const code = String(rowData.inventory_item_code || '').trim().toUpperCase();
  const [supLookup, invLookup] = await Promise.all([
    rowData.supplier_id
      ? supabase.from('suppliers').select('id, name_ar, name_en').eq('id', rowData.supplier_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    code
      ? supabase.from('inventory_items').select('item_code, item_name_ar').eq('item_code', code).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  const sup = supLookup.data as { id?: string; name_ar?: string; name_en?: string } | null;
  const inv = invLookup.data as { item_code?: string; item_name_ar?: string } | null;
  const itemName = inv?.item_name_ar || code || 'صنف توريد';
  const qty = Number(rowData.quantity) || 0;

  return {
    id: rowData.po_number,
    po_number: rowData.po_number,
    itemId: code,
    itemName,
    items: code ? [{ itemId: code, itemName, quantity: qty }] : [],
    supplierName: sup?.name_ar || sup?.name_en || 'المورد المعتمد',
    supplier_id: rowData.supplier_id,
    supplierId: rowData.supplier_id,
    quantity: qty,
    totalCost: Number(rowData.total_cost) || 0,
    status: rowData.status,
    createdAt: rowData.created_at ? new Date(rowData.created_at).toLocaleDateString('en-US') : '',
    createdBy: '',
    createdById: creatorUserId,
  };
}

/**
 * Update the status of an existing Purchase Order in Supabase and local session store.
 */
export async function updatePurchaseOrderStatus(
  poNumber: string,
  nextStatus: string,
  receivedAt?: string
): Promise<void> {
  const isCompletedStatus =
    nextStatus === 'completed' ||
    nextStatus === 'مكتمل' ||
    nextStatus === 'تم الاستلام' ||
    nextStatus === 'DELIVERED';
  const resolvedReceivedAt =
    receivedAt || (isCompletedStatus ? new Date().toISOString() : undefined);

  updateSessionPurchaseOrder(poNumber, {
    status: nextStatus,
    ...(resolvedReceivedAt ? { receivedAt: resolvedReceivedAt } : {}),
  });
  try {
    if (typeof window !== 'undefined') {
      const res = await fetch('/api/purchase-orders', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          po_number: poNumber,
          status: nextStatus,
          ...(resolvedReceivedAt ? { received_at: resolvedReceivedAt } : {}),
        }),
      });
      if (!res.ok) {
        const errJson = await res.json().catch(() => null);
        throw new Error(errJson?.error || 'تعذر تحديث حالة أمر الشراء');
      }
      return;
    }
    const { error } = await supabase
      .from('purchase_orders')
      .update({ status: nextStatus })
      .eq('po_number', poNumber);
    if (error) {
      console.warn('Supabase PO status update notice:', error.message);
    }
    if (resolvedReceivedAt) {
      await supabase
        .from('purchase_orders')
        .update({ received_at: resolvedReceivedAt } as Record<string, unknown>)
        .eq('po_number', poNumber)
        .then(() => undefined, () => undefined);
    }
  } catch (err) {
    console.warn('Supabase PO status update exception:', err);
    throw err;
  }
}

export interface UpdatePurchaseOrderInput {
  po_number: string;
  quantity?: number;
  received_quantity?: number;
  damaged_quantity?: number;
  total_cost?: number;
  supplier_id?: string | null;
  supplierName?: string;
  status?: string;
  received_at?: string;
  notes?: string | null;
  payment_type?: string | null;
  invoice_url?: string | null;
}

/**
 * Update an existing Purchase Order's details (quantity, received_quantity, damaged_quantity, total_cost, supplier_id, status, invoice_url) in Supabase.
 */
export async function updatePurchaseOrderDetails(
  input: UpdatePurchaseOrderInput
): Promise<void> {
  updateSessionPurchaseOrder(input.po_number, {
    ...(input.quantity !== undefined ? { quantity: input.quantity } : {}),
    ...(input.received_quantity !== undefined ? { receivedQuantity: input.received_quantity, received_quantity: input.received_quantity } : {}),
    ...(input.damaged_quantity !== undefined ? { damagedQuantity: input.damaged_quantity, damaged_quantity: input.damaged_quantity } : {}),
    ...(input.total_cost !== undefined ? { totalCost: input.total_cost } : {}),
    ...(input.supplier_id !== undefined ? { supplier_id: input.supplier_id || undefined, supplierId: input.supplier_id || undefined } : {}),
    ...(input.supplierName !== undefined ? { supplierName: input.supplierName } : {}),
    ...(input.status !== undefined ? { status: input.status as any } : {}),
    ...(input.received_at !== undefined ? { receivedAt: input.received_at, received_at: input.received_at } : {}),
    ...(input.invoice_url !== undefined ? { invoiceUrl: input.invoice_url || undefined, invoice_url: input.invoice_url || undefined } as any : {}),
  });

  // Also persist invoice_url directly via supabase client for all rows sharing po_number
  if (input.invoice_url !== undefined) {
    await supabase
      .from('purchase_orders')
      .update({ invoice_url: input.invoice_url || null })
      .eq('po_number', input.po_number)
      .then(() => undefined, () => undefined);
  }

  if (typeof window !== 'undefined') {
    const res = await fetch('/api/purchase-orders', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || 'تعذر تحديث أمر الشراء في قاعدة البيانات');
    }
    return;
  }

  const updatePayload: Record<string, unknown> = {};
  if (input.quantity !== undefined) updatePayload.quantity = input.quantity;
  if (input.received_quantity !== undefined) updatePayload.received_quantity = input.received_quantity;
  if (input.damaged_quantity !== undefined) updatePayload.damaged_quantity = input.damaged_quantity;
  if (input.total_cost !== undefined) updatePayload.total_cost = input.total_cost;
  if (input.supplier_id !== undefined) updatePayload.supplier_id = input.supplier_id;
  if (input.status !== undefined) updatePayload.status = input.status;
  if (input.received_at !== undefined) updatePayload.received_at = input.received_at;
  if (input.invoice_url !== undefined) updatePayload.invoice_url = input.invoice_url;

  const { error } = await supabase
    .from('purchase_orders')
    .update(updatePayload)
    .eq('po_number', input.po_number);

  if (error) {
    throw new Error(`تعذر تحديث أمر الشراء: ${error.message}`);
  }
}

/**
 * Permanently delete a Purchase Order (all rows sharing `po_number`) from `public.purchase_orders` in Supabase.
 */
export async function deletePurchaseOrder(poNumber: string): Promise<void> {
  const cleanPoNumber = String(poNumber || '').trim();
  if (!cleanPoNumber) {
    throw new Error('رقم أمر الشراء مطلوب للحذف');
  }

  // 1. Delete via direct Supabase client query first
  await supabase
    .from('po_payments')
    .delete()
    .eq('po_number', cleanPoNumber)
    .then(() => undefined, () => undefined);

  const { error: directErr } = await supabase
    .from('purchase_orders')
    .delete()
    .eq('po_number', cleanPoNumber);

  // 2. If running in browser, also call server DELETE API route (uses service role + revalidates Next.js cache)
  if (typeof window !== 'undefined') {
    const res = await fetch(`/api/purchase-orders?po_number=${encodeURIComponent(cleanPoNumber)}`, {
      method: 'DELETE',
    });
    if (!res.ok && directErr) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || directErr.message || 'تعذر حذف أمر الشراء من قاعدة البيانات');
    }
    return;
  }

  if (directErr) {
    throw new Error(`تعذر حذف أمر الشراء: ${directErr.message}`);
  }
}

/**
 * Update Supplier Agreement & Terms (`agreement_payment_terms`, `agreement_delivery_terms`, `agreement_notes`)
 */
export async function updateSupplierAgreementTerms(input: {
  supplier_id: string;
  agreement_payment_terms: string;
  agreement_delivery_terms: string;
  agreement_notes: string;
  agreement_updated_by: string;
}): Promise<{
  agreement_payment_terms: string;
  agreement_delivery_terms: string;
  agreement_notes: string;
  agreement_updated_at: string;
  agreement_updated_by: string;
}> {
  const nowIso = new Date().toISOString();
  const payload = {
    ...input,
    agreement_updated_at: nowIso,
  };

  if (typeof window !== 'undefined') {
    const res = await fetch('/api/suppliers/agreement', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) {
      throw new Error(json?.error || 'تعذر حفظ بنود الاتفاق في قاعدة البيانات');
    }
    return {
      agreement_payment_terms: input.agreement_payment_terms,
      agreement_delivery_terms: input.agreement_delivery_terms,
      agreement_notes: input.agreement_notes,
      agreement_updated_at: json?.supplier?.agreement_updated_at || nowIso,
      agreement_updated_by: input.agreement_updated_by,
    };
  }

  await supabase
    .from('suppliers')
    .update({
      agreement_payment_terms: input.agreement_payment_terms || null,
      agreement_delivery_terms: input.agreement_delivery_terms || null,
      agreement_notes: input.agreement_notes || null,
      agreement_updated_at: nowIso,
      agreement_updated_by: input.agreement_updated_by,
    })
    .eq('id', input.supplier_id);

  return {
    agreement_payment_terms: input.agreement_payment_terms,
    agreement_delivery_terms: input.agreement_delivery_terms,
    agreement_notes: input.agreement_notes,
    agreement_updated_at: nowIso,
    agreement_updated_by: input.agreement_updated_by,
  };
}

export async function updateSupplierManualOverrides(
  supplierId: string,
  updates: {
    manual_balance_due?: number | null;
    manual_remaining_units?: number | null;
  }
): Promise<void> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/suppliers/agreement', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        supplier_id: supplierId,
        ...updates,
      }),
    });
    if (!res.ok) {
      const json = await res.json().catch(() => null);
      throw new Error(json?.error || 'تعذر حفظ القيمة المعدلة للمورد');
    }
    return;
  }

  await supabase.from('suppliers').update(updates).eq('id', supplierId);
}

/**
 * Purchase Order Scheduled Payments (`public.po_payments`)
 */
export interface SupabasePOPayment {
  id: string;
  po_number: string | null;
  supplier_id?: string | null;
  title: string;
  amount: number;
  due_date: string | null;
  status: 'scheduled' | 'pending' | 'paid' | 'مدفوعة' | 'مجدولة';
  paid_at?: string | null;
  receipt_url?: string | null;
  reminder_ticket_created: boolean;
  notes?: string | null;
  reference_type?: 'opening_balance' | 'direct_claim' | 'po' | string | null;
  payment_method?: string | null;
  attachment_url?: string | null;
  created_at?: string;
  suppliers?: {
    id?: string;
    name_ar?: string;
    name_en?: string;
  } | null;
}

export async function fetchPOPayments(filters?: {
  po_number?: string;
  supplier_id?: string;
}): Promise<SupabasePOPayment[]> {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams();
    if (filters?.po_number) params.set('po_number', filters.po_number);
    if (filters?.supplier_id) params.set('supplier_id', filters.supplier_id);
    const qs = params.toString();
    const res = await fetch(`/api/po-payments${qs ? `?${qs}` : ''}`, { cache: 'no-store' });
    if (!res.ok) return [];
    const json = await res.json().catch(() => ({}));
    return Array.isArray(json?.payments) ? (json.payments as SupabasePOPayment[]) : [];
  }

  let query = supabase.from('po_payments').select('*').order('due_date', { ascending: true });
  if (filters?.po_number) query = query.eq('po_number', filters.po_number);
  if (filters?.supplier_id) query = query.eq('supplier_id', filters.supplier_id);
  const { data } = await query;
  return (data as SupabasePOPayment[]) || [];
}

export async function createPOPayment(input: {
  po_number?: string | null;
  supplier_id?: string | null;
  title: string;
  amount: number;
  due_date?: string | null;
  status?: 'scheduled' | 'pending' | 'paid';
  paid_at?: string | null;
  receipt_url?: string | null;
  notes?: string;
  reference_type?: 'opening_balance' | 'direct_claim' | 'po' | string | null;
  payment_method?: string | null;
  attachment_url?: string | null;
  skipAutoReconcile?: boolean;
}): Promise<SupabasePOPayment> {
  const res = await fetch('/api/po-payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'create',
      ...input,
      due_date: input.due_date || null,
      po_number: input.po_number === undefined ? 'دفعة عامة' : input.po_number,
    }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error || 'تعذر إضافة الدفعة المجدولة');
  }
  return json.payment as SupabasePOPayment;
}

export async function updatePOPayment(
  id: string,
  updates: Partial<{
    po_number: string | null;
    title: string;
    amount: number;
    due_date: string | null;
    status: 'scheduled' | 'pending' | 'paid';
    paid_at: string | null;
    receipt_url: string | null;
    reminder_ticket_created: boolean;
    notes: string | null;
    reference_type: string | null;
    payment_method: string | null;
    attachment_url: string | null;
  }>
): Promise<SupabasePOPayment> {
  const res = await fetch('/api/po-payments', {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, ...updates }),
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) {
    throw new Error(json?.error || 'تعذر تحديث بيانات الدفعة');
  }
  return json.payment as SupabasePOPayment;
}

export async function deletePOPayment(id: string): Promise<void> {
  const res = await fetch(`/api/po-payments?id=${encodeURIComponent(id)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    const json = await res.json().catch(() => null);
    throw new Error(json?.error || 'تعذر حذف الدفعة المجدولة');
  }
}

/**
 * Client-Side Image Compression (Free Tier Optimization):
 * If the uploaded file is an image (`image/*`), compresses it in the browser using an HTML5 `<canvas>`
 * (max width `1200px`, JPEG quality `0.7`, reducing size to ~120KB) before uploading to Supabase Storage.
 */
export async function compressImageInBrowser(
  file: File,
  maxWidth = 1200,
  quality = 0.7
): Promise<File> {
  if (typeof window === 'undefined' || !file.type.startsWith('image/')) {
    return file;
  }

  return new Promise<File>((resolve) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      let targetWidth = img.width;
      let targetHeight = img.height;

      if (targetWidth > maxWidth) {
        const ratio = maxWidth / targetWidth;
        targetWidth = maxWidth;
        targetHeight = Math.round(targetHeight * ratio);
      }

      const canvas = document.createElement('canvas');
      canvas.width = targetWidth;
      canvas.height = targetHeight;

      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(file);
        return;
      }

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, targetWidth, targetHeight);
      ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(file);
            return;
          }
          const baseName = file.name.replace(/\.[^/.]+$/, '').replace(/[^a-zA-Z0-9_-]/g, '') || 'receipt';
          const compressedFile = new File([blob], `${baseName}-compressed.jpg`, {
            type: 'image/jpeg',
            lastModified: Date.now(),
          });
          resolve(compressedFile);
        },
        'image/jpeg',
        quality
      );
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(file);
    };

    img.src = objectUrl;
  });
}

/**
 * Upload a payment receipt (compressed image or PDF) to the `procurement-docs` bucket
 * (falling back to `invoices` if `procurement-docs` hasn't been created yet).
 */
export async function uploadProcurementReceipt(
  rawFile: File,
  poNumber: string
): Promise<{ publicUrl: string; compressedSizeKB: number }> {
  const processedFile = await compressImageInBrowser(rawFile, 1200, 0.7);
  const compressedSizeKB = Math.max(1, Math.round(processedFile.size / 1024));

  const cleanPo = String(poNumber || 'po').replace(/[^a-zA-Z0-9_-]/g, '');
  const isImage = processedFile.type.startsWith('image/');
  const ext = isImage ? 'jpg' : 'pdf';
  const safeRandom = Math.random().toString(36).substring(7);
  const filePath = `receipt-${cleanPo}-${Date.now()}-${safeRandom}.${ext}`;

  // Try uploading to 'procurement-docs' bucket first
  let bucketName = 'procurement-docs';
  let { data, error } = await supabase.storage
    .from(bucketName)
    .upload(filePath, processedFile, {
      contentType: processedFile.type || (isImage ? 'image/jpeg' : 'application/pdf'),
      upsert: false,
    });

  // Fallback to 'invoices' bucket if 'procurement-docs' bucket does not exist yet
  if (error) {
    bucketName = 'invoices';
    const retry = await supabase.storage
      .from(bucketName)
      .upload(filePath, processedFile, {
        contentType: processedFile.type || (isImage ? 'image/jpeg' : 'application/pdf'),
        upsert: false,
      });
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    // Graceful Data URL fallback if neither storage bucket is configured yet so user flow isn't blocked
    if (typeof window !== 'undefined' && processedFile.size <= 350 * 1024) {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('تعذر قراءة ملف الإيصال'));
        reader.readAsDataURL(processedFile);
      });
      return { publicUrl: dataUrl, compressedSizeKB };
    }
    throw new Error(`تعذر رفع إيصال السداد إلى التخزين: ${error.message}`);
  }

  const targetPath = data?.path || filePath;
  const { data: publicUrlData } = supabase.storage.from(bucketName).getPublicUrl(targetPath);
  return {
    publicUrl: publicUrlData.publicUrl,
    compressedSizeKB,
  };
}

/**
 * Automated Finance & Manager Reminder Workflow (`مسار تذكير المالية والمدير`):
 * Queries `public.po_payments` joined with `suppliers(name_ar)` where `status = 'scheduled'`,
 * `due_date <= (today + 3 days)`, and `reminder_ticket_created = false`.
 * Inserts high-priority reminder tickets into `public.tickets` and marks `reminder_ticket_created = true`.
 */
export async function checkAndTriggerDuePaymentReminders(
  supplierNameMap?: Record<string, string>
): Promise<{
  triggeredCount: number;
  ticketsCreated: Array<{
    payment_id: string;
    po_number: string;
    supplier_name: string;
    amount: number;
    due_date: string;
    description: string;
  }>;
}> {
  const res = await fetch('/api/po-payments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'check_reminders',
      supplier_name_map: supplierNameMap || {},
    }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(json?.error || 'تعذر فحص تذكيرات الدفعات المستحقة');
  }
  return {
    triggeredCount: Number(json?.triggeredCount || 0),
    ticketsCreated: Array.isArray(json?.ticketsCreated) ? json.ticketsCreated : [],
  };
}

/**
 * Supplier Items Junction Model
 */
export interface SupabaseSupplierItem {
  id: string;
  supplier_id: string;
  inventory_item_code: string;
  price: number;
  is_available: boolean;
  suppliers?: {
    id: string;
    name_ar?: string;
    name_en?: string;
    delivery_time_hours?: number;
    rating?: number;
    location_ar?: string;
  };
  inventory_items?: {
    item_code: string;
    item_name_ar?: string;
    item_name_en?: string;
    cost_per_unit?: number;
  };
}

/**
 * Fetch all supplier-item relationships from `supplier_items` in Supabase
 */
export async function fetchAllSupplierItems(): Promise<SupabaseSupplierItem[]> {
  const [siRes, supRes, invRes] = await Promise.all([
    supabase
      .from('supplier_items')
      .select('id, supplier_id, inventory_item_code, price, is_available'),
    supabase
      .from('suppliers')
      .select('id, name_ar, name_en, delivery_time_hours, rating, location_ar'),
    supabase
      .from('inventory_items')
      .select('item_code, item_name_ar, item_name_en, cost_per_unit'),
  ]);

  if (siRes.error) {
    console.error('Failed to fetch supplier_items from Supabase:', siRes.error);
    return [];
  }
  if (supRes.error) {
    console.error('Failed to fetch suppliers in fetchAllSupplierItems:', supRes.error);
  }
  if (invRes.error) {
    console.error('Failed to fetch inventory_items in fetchAllSupplierItems:', invRes.error);
  }

  const supMap = new Map<string, SupabaseSupplierItem['suppliers']>();
  for (const s of (supRes.data || []) as Array<NonNullable<SupabaseSupplierItem['suppliers']>>) {
    if (s.id) supMap.set(String(s.id), s);
  }

  const invMap = new Map<string, SupabaseSupplierItem['inventory_items']>();
  for (const i of (invRes.data || []) as Array<NonNullable<SupabaseSupplierItem['inventory_items']>>) {
    const k = String(i.item_code || '').trim().toUpperCase();
    if (k) invMap.set(k, i);
  }

  return ((siRes.data || []) as any[]).map((row) => {
    const code = String(row.inventory_item_code || '').trim().toUpperCase();
    return {
      id: row.id,
      supplier_id: row.supplier_id,
      inventory_item_code: row.inventory_item_code,
      price: Number(row.price ?? 0),
      is_available: Boolean(row.is_available ?? true),
      suppliers: row.supplier_id ? supMap.get(String(row.supplier_id)) : undefined,
      inventory_items: code ? invMap.get(code) : undefined,
    } as SupabaseSupplierItem;
  });
}

/**
 * Query supplier_items joined with suppliers table dynamically by inventory_item_code (e.g. P1)
 * Real Database Mapping without hardcoded arrays.
 */
export async function fetchSuppliersForItem(itemCode: string): Promise<Array<{ id: string; name: string }>> {
  const code = (itemCode || '').trim().toUpperCase();
  if (!code) return [];

  const { data, error } = await supabase
    .from('supplier_items')
    .select('supplier_id, inventory_item_code')
    .eq('inventory_item_code', code);

  if (error) {
    console.error('Failed to fetch suppliers for item from Supabase:', error);
    return [];
  }

  const supplierIds = Array.from(
    new Set((data || []).map((r: any) => String(r.supplier_id || '').trim()).filter(Boolean))
  );
  if (supplierIds.length === 0) return [];

  const { data: supsData, error: supsError } = await supabase
    .from('suppliers')
    .select('id, name_ar, name_en')
    .in('id', supplierIds);

  if (supsError) {
    console.error('Failed to fetch supplier details in fetchSuppliersForItem:', supsError);
    return [];
  }

  const result: Array<{ id: string; name: string }> = [];
  const seen = new Set<string>();

  for (const sup of (supsData || []) as Array<{ id: string; name_ar?: string; name_en?: string }>) {
    const name = (sup.name_ar || sup.name_en || '').trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      result.push({ id: sup.id, name });
    }
  }

  return result;
}

export interface SupplierItemRecord {
  id?: string;
  supplier_id: string;
  item_code: string;
  unit_price?: number;
  item_name_ar?: string;
  item_name_en?: string;
  category_ar?: string;
  current_stock?: number;
  created_at?: string;
}

/**
 * Fetch certified items strictly for a supplier from `supplier_items` junction table joined with `inventory_items`
 */
export async function fetchSupplierItems(supplierId: string): Promise<SupplierItemRecord[]> {
  const [siRes, invRes] = await Promise.all([
    supabase
      .from('supplier_items')
      .select('id, supplier_id, inventory_item_code, price, is_available')
      .eq('supplier_id', supplierId),
    supabase
      .from('inventory_items')
      .select('item_code, item_name_ar, item_name_en, category_ar, category_en, current_stock, cost_per_unit'),
  ]);

  if (siRes.error) {
    console.error('Failed to fetch supplier items from Supabase:', siRes.error);
    throw new Error(`خطأ في جلب أصناف المورد من Supabase: ${siRes.error.message}`);
  }
  if (invRes.error) {
    console.error('Failed to fetch inventory_items in fetchSupplierItems:', invRes.error);
  }

  const invMap = new Map<string, any>();
  for (const inv of (invRes.data || []) as any[]) {
    const k = String(inv.item_code || '').trim().toUpperCase();
    if (k) invMap.set(k, inv);
  }

  return (siRes.data || []).map((row: any) => {
    const code = String(row.inventory_item_code || '').trim().toUpperCase();
    const inv = code ? invMap.get(code) : undefined;
    return {
      id: row.id,
      supplier_id: row.supplier_id,
      item_code: row.inventory_item_code,
      unit_price: row.price ?? inv?.cost_per_unit ?? 0.5,
      item_name_ar: inv?.item_name_ar || row.inventory_item_code,
      item_name_en: inv?.item_name_en || '',
      category_ar: inv?.category_ar || '',
      current_stock: inv?.current_stock ?? 0,
    };
  }).sort((a: any, b: any) => compareItemCodes(a.item_code, b.item_code));
}

/**
 * Add a new certified supply item to `supplier_items` junction table in Supabase
 */
export async function addSupplierItem(
  supplierId: string,
  itemCode: string,
  unitPrice?: number
): Promise<SupplierItemRecord> {
  const parsedPrice =
    unitPrice !== undefined && unitPrice !== null && Number.isFinite(Number(unitPrice))
      ? Number(parseFloat(String(unitPrice)).toFixed(4))
      : 0.5;

  const { data, error } = await supabase
    .from('supplier_items')
    .insert([{
      supplier_id: supplierId,
      inventory_item_code: itemCode,
      price: parsedPrice,
      is_available: true,
    }])
    .select('id, supplier_id, inventory_item_code, price, is_available')
    .single();

  if (error) {
    console.error('Failed to insert supplier item into Supabase:', error);
    throw new Error(`تعذر حفظ الصنف للمورد في قاعدة البيانات: ${error.message}`);
  }

  const { data: invData, error: invError } = await supabase
    .from('inventory_items')
    .select('item_code, item_name_ar, item_name_en, category_ar, current_stock, cost_per_unit')
    .eq('item_code', data.inventory_item_code)
    .maybeSingle();

  if (invError) {
    console.error('Failed to lookup inventory_item in addSupplierItem:', invError);
  }

  const inv = invData as any;
  const newItem: SupplierItemRecord = {
    id: data.id,
    supplier_id: data.supplier_id,
    item_code: data.inventory_item_code,
    unit_price: data.price,
    item_name_ar: inv?.item_name_ar || data.inventory_item_code,
    item_name_en: inv?.item_name_en || '',
    category_ar: inv?.category_ar || '',
    current_stock: inv?.current_stock ?? 0,
  };

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('supplier_items_updated', { detail: newItem }));
  }

  return newItem;
}

/**
 * Update agreed supply price for a certified supplier item in `public.supplier_items`
 */
export async function updateSupplierItemPrice(
  supplierId: string,
  itemCode: string,
  newPrice: number,
  rowId?: string
): Promise<number> {
  const parsedPrice = Number(parseFloat(String(newPrice)).toFixed(4));

  if (typeof window !== 'undefined') {
    const res = await fetch('/api/suppliers/items', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id: rowId,
        supplier_id: supplierId,
        item_code: itemCode,
        price: parsedPrice,
      }),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || 'تعذر تحديث سعر الصنف في قاعدة البيانات');
    }
    return parsedPrice;
  }

  let query = supabase.from('supplier_items').update({ price: parsedPrice });
  if (rowId) {
    query = query.eq('id', rowId);
  } else {
    query = query.eq('supplier_id', supplierId).eq('inventory_item_code', itemCode);
  }
  const { error } = await query;
  if (error) {
    throw new Error(`تعذر تحديث السعر: ${error.message}`);
  }
  return parsedPrice;
}

/**
 * Delete / unlink a certified item from a supplier in `public.supplier_items`
 */
export async function deleteSupplierItem(
  supplierId: string,
  itemCode: string,
  rowId?: string
): Promise<void> {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams();
    if (rowId) params.set('id', rowId);
    params.set('supplier_id', supplierId);
    params.set('item_code', itemCode);

    const res = await fetch(`/api/suppliers/items?${params.toString()}`, {
      method: 'DELETE',
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.error || 'تعذر حذف الصنف من قائمة المورد');
    }
    return;
  }

  let query = supabase.from('supplier_items').delete();
  if (rowId) {
    query = query.eq('id', rowId);
  } else {
    query = query.eq('supplier_id', supplierId).eq('inventory_item_code', itemCode);
  }
  const { error } = await query;
  if (error) {
    throw new Error(`تعذر حذف الصنف من قائمة المورد: ${error.message}`);
  }
}

/**
 * Fetch all real menu items from Supabase (109+ items)
 */
export async function fetchMenuItems(): Promise<SupabaseMenuItem[]> {
  try {
    const { data, error } = await supabase
      .from('menu_items')
      .select('*')
      .order('meal_code', { ascending: true });

    if (error) {
      console.error('Error fetching menu_items from Supabase:', error);
      return [];
    }

    return (data || []) as SupabaseMenuItem[];
  } catch (err) {
    console.error('Unexpected error in fetchMenuItems:', err);
    return [];
  }
}

let cachedBomPackaging: SupabaseBomPackaging[] | null = null;

/**
 * Fetch all BOM packaging relationships from Supabase (313+ relationships)
 */
export async function fetchBomPackaging(): Promise<SupabaseBomPackaging[]> {
  if (cachedBomPackaging && cachedBomPackaging.length > 0) {
    return cachedBomPackaging;
  }
  try {
    const { data, error } = await supabase
      .from('bom_packaging')
      .select('*');

    if (error) {
      console.error('Error fetching bom_packaging from Supabase:', error);
      return [];
    }

    cachedBomPackaging = (data || []) as SupabaseBomPackaging[];
    return cachedBomPackaging;
  } catch (err) {
    console.error('Unexpected error in fetchBomPackaging:', err);
    return [];
  }
}

/**
 * Fetch meals with joined BOM packaging items and current inventory stock
 */
export async function fetchMealsWithPackaging(): Promise<MealWithPackaging[]> {
  try {
    const [menuResult, bomResult, invResult] = await Promise.all([
      supabase.from('menu_items').select('*').order('meal_code', { ascending: true }),
      supabase.from('bom_packaging').select('*'),
      supabase.from('inventory_items').select('*'),
    ]);

    const menu = (menuResult.data || []) as SupabaseMenuItem[];
    const bom = (bomResult.data || []) as SupabaseBomPackaging[];
    const inv = (invResult.data || []) as SupabaseInventoryItem[];

    const invMap = new Map<string, SupabaseInventoryItem>();
    inv.forEach(i => invMap.set(i.item_code.toUpperCase(), i));

    const bomMap = new Map<string, BomPackagingDetail[]>();
    bom.forEach(b => {
      const code = b.meal_code;
      if (!bomMap.has(code)) bomMap.set(code, []);
      bomMap.get(code)!.push({
        ...b,
        inventory_item: invMap.get(b.inventory_item_code.toUpperCase()),
      });
    });

    return menu.map(m => ({
      ...m,
      packaging: bomMap.get(m.meal_code) || [],
    }));
  } catch (err) {
    console.error('Unexpected error in fetchMealsWithPackaging:', err);
    return [];
  }
}

/**
 * Calculate packaging demand for a scheduled production batch plan
 * Returns a map of inventory item code to total required units
 */
export async function calculatePackagingDemand(
  batches: Array<{ meal_code?: string; target_quantity: number }>,
  existingInventoryItems?: SupabaseInventoryItem[]
): Promise<Array<{
  item_code: string;
  item_name_ar: string;
  required_units: number;
  current_stock: number;
  is_shortage: boolean;
  shortage_units: number;
}>> {
  try {
    const [bom, inv] = await Promise.all([
      fetchBomPackaging(),
      existingInventoryItems && existingInventoryItems.length > 0
        ? Promise.resolve(existingInventoryItems)
        : fetchInventoryItems(),
    ]);

    const invMap = new Map<string, SupabaseInventoryItem>();
    inv.forEach(i => invMap.set(i.item_code.toUpperCase(), i));

    const bomByMeal = new Map<string, SupabaseBomPackaging[]>();
    bom.forEach(b => {
      if (!bomByMeal.has(b.meal_code)) bomByMeal.set(b.meal_code, []);
      bomByMeal.get(b.meal_code)!.push(b);
    });

    const demandMap = new Map<string, number>();
    batches.forEach(batch => {
      if (!batch.meal_code) return;
      const materials = bomByMeal.get(batch.meal_code) || [];
      materials.forEach(mat => {
        const code = mat.inventory_item_code.toUpperCase();
        const needed = (Number(mat.quantity_used) || 1) * (Number(batch.target_quantity) || 0);
        demandMap.set(code, (demandMap.get(code) || 0) + needed);
      });
    });

    const result: Array<{
      item_code: string;
      item_name_ar: string;
      required_units: number;
      current_stock: number;
      is_shortage: boolean;
      shortage_units: number;
    }> = [];

    demandMap.forEach((required_units, item_code) => {
      const invItem = invMap.get(item_code);
      const current_stock = Number(invItem?.current_stock) || 0;
      const is_shortage = current_stock < required_units;
      const shortage_units = is_shortage ? required_units - current_stock : 0;
      result.push({
        item_code,
        item_name_ar: invItem?.item_name_ar || item_code,
        required_units,
        current_stock,
        is_shortage,
        shortage_units,
      });
    });

    return result.sort((a, b) => compareItemCodes(a.item_code, b.item_code));
  } catch (err) {
    console.error('Error calculating packaging demand:', err);
    return [];
  }
}

export interface AppUserSummary {
  id: string;
  username: string;
  role?: string;
  name_ar?: string | null;
  name_en?: string | null;
  job_title?: string | null;
}

/**
 * Dynamically fetch the list of system users from the `app_users` table
 * (specifically the `username` column).
 * Calls GET /api/users in the browser to safely bypass RLS via getSupabaseAdmin().
 */
export async function fetchAppUsers(): Promise<AppUserSummary[]> {
  if (typeof window !== 'undefined') {
    const res = await fetch('/api/users', {
      method: 'GET',
      headers: { 'Content-Type': 'application/json' },
      cache: 'no-store',
    });

    if (!res.ok) {
      const errJson = await res.json().catch(() => null);
      throw new Error(errJson?.message || errJson?.error || `HTTP error ${res.status}`);
    }

    const json = await res.json();
    return ((json.users as AppUserSummary[]) || [])
      .filter((u) => Boolean(u && u.username))
      .map((u) => ({
        id: String(u.id || u.username),
        username: String(u.username || '').trim(),
        role: u.role ? String(u.role) : undefined,
        name_ar: u.name_ar ?? null,
        name_en: u.name_en ?? null,
        job_title: u.job_title ?? null,
      }));
  }

  // Server-side fallback
  const { data, error } = await supabase
    .from('app_users')
    .select('id, username, role, name_ar, name_en, job_title')
    .order('username', { ascending: true });

  if (error) {
    console.warn('Error fetching app_users:', error.message);
    return [];
  }

  return ((data as AppUserSummary[]) || [])
    .filter((u) => Boolean(u && u.username))
    .map((u) => ({
      id: String(u.id || u.username),
      username: String(u.username || '').trim(),
      role: u.role ? String(u.role) : undefined,
      name_ar: u.name_ar ?? null,
      name_en: u.name_en ?? null,
      job_title: u.job_title ?? null,
    }));
}


export {
  getTodaySchedule,
  type OperationSchedule,
} from './supabase';
