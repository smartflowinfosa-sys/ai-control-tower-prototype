import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import type { SupabasePurchaseOrder } from '@/lib/supabaseService';
import { isUuidString, sanitizeCreatorName } from '@/lib/poAuth';
import { extractDriverPhotoUrl } from '@/lib/deliveryWebhook';

const LEGACY_TOKENS = new Set([
  '',
  'human',
  'ai_agent',
  'ai agent',
  'system user',
  'مستخدم النظام',
  'موظف المشتريات',
  'مدير العمليات',
]);

/**
 * Resolves an array of Supabase user IDs (`created_by`) to their clean display names
 * by checking `profiles.full_name`, `app_users`, and `auth.users` (`user_metadata.full_name`).
 */
export async function resolveCreatorNamesByIds(userIds: string[]): Promise<Map<string, string>> {
  const uniqueIds = Array.from(new Set(userIds.filter(id => isUuidString(id))));
  const result = new Map<string, string>();
  if (uniqueIds.length === 0) return result;

  const supabaseAdmin = getSupabaseAdmin();

  // 1. Query `app_users` and `profiles` concurrently via Promise.all
  const [appUsersRes, profilesRes] = await Promise.all([
    Promise.resolve(
      supabaseAdmin
        .from('app_users')
        .select('id, name_en, name_ar, username')
        .in('id', uniqueIds)
    ).catch(() => ({ data: null, error: null })),
    Promise.resolve(
      supabaseAdmin
        .from('profiles')
        .select('id, full_name')
        .in('id', uniqueIds)
    ).catch(() => ({ data: null, error: null })),
  ]);

  if (!profilesRes.error && Array.isArray(profilesRes.data)) {
    for (const row of profilesRes.data as Array<{ id: string; full_name?: string | null }>) {
      const clean = sanitizeCreatorName(row.full_name);
      if (row.id && clean) {
        result.set(row.id, clean);
      }
    }
  }

  if (!appUsersRes.error && Array.isArray(appUsersRes.data)) {
    for (const u of appUsersRes.data as Array<{
      id: string;
      name_en?: string | null;
      name_ar?: string | null;
      username?: string | null;
    }>) {
      if (!result.has(u.id)) {
        const clean = sanitizeCreatorName(u.name_en || u.name_ar || u.username);
        if (u.id && clean) {
          result.set(u.id, clean);
        }
      }
    }
  }

  // 2. Check Supabase Auth `user.user_metadata.full_name` concurrently for any remaining unresolved IDs
  const remainingForAuth = uniqueIds.filter(id => !result.has(id));
  if (remainingForAuth.length > 0) {
    await Promise.all(
      remainingForAuth.map(async uid => {
        try {
          const { data, error } = await supabaseAdmin.auth.admin.getUserById(uid);
          if (!error && data?.user) {
            const metaName =
              (data.user.user_metadata?.full_name as string | undefined) ||
              (data.user.user_metadata?.name as string | undefined) ||
              data.user.email ||
              '';
            const clean = sanitizeCreatorName(metaName);
            if (clean) {
              result.set(uid, clean);
            }
          }
        } catch {
          // Ignore individual lookup errors
        }
      })
    );
  }

  return result;
}

interface RawPurchaseOrderRow {
  po_number: string;
  supplier_id?: string;
  inventory_item_code?: string;
  quantity?: number;
  received_quantity?: number | null;
  damaged_quantity?: number | null;
  received_at?: string | null;
  notes?: string | null;
  payment_type?: string | null;
  total_cost?: number;
  status: string;
  created_at?: string;
  created_by?: string | null;
  invoice_url?: string | null;
  receiver_signature?: string | null;
  delivery_token?: string | null;
  arrival_photo_url?: string | null;
  arrival_gps?: string | null;
  arrived_at?: string | null;
  items?: Array<{
    item_code?: string;
    item_name?: string;
    quantity?: number;
    cartons?: number;
    unit_price?: number;
    subtotal?: number;
    vat_enabled?: boolean;
    vat_amount?: number;
    subtotal_before_vat?: number;
  }> | null;
  suppliers?: { id?: string; name_ar?: string; name_en?: string } | Array<{ id?: string; name_ar?: string; name_en?: string }> | null;
  inventory_items?: { item_code?: string; item_name_ar?: string; category_ar?: string } | Array<{ item_code?: string; item_name_ar?: string; category_ar?: string }> | null;
}

/**
 * Fetches all Purchase Orders from Supabase on the server and resolves `created_by` (`user.id`)
 * to clean user display names.
 */
export async function fetchPurchaseOrdersServer(): Promise<SupabasePurchaseOrder[]> {
  const supabaseAdmin = getSupabaseAdmin();

  let { data, error } = await supabaseAdmin
    .from('purchase_orders')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('[fetchPurchaseOrdersServer] Primary select(*) error:', error);
    const fallback = await supabaseAdmin
      .from('purchase_orders')
      .select(
        'po_number, supplier_id, inventory_item_code, quantity, total_cost, status, created_at, created_by, invoice_url, receiver_signature, items, notes, delivery_token, arrival_photo_url, arrival_gps, arrived_at'
      )
      .order('created_at', { ascending: false });
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    console.error('[fetchPurchaseOrdersServer] Supabase query error:', error);
    throw new Error(`خطأ في جلب أوامر الشراء من Supabase: ${error.message}`);
  }

  const rows = (data || []) as RawPurchaseOrderRow[];

  // Fetch suppliers & inventory_items separately (no PostgREST FK join required)
  const [supRes, invRes] = await Promise.all([
    supabaseAdmin.from('suppliers').select('id, name_ar, name_en'),
    supabaseAdmin.from('inventory_items').select('item_code, item_name_ar, category_ar'),
  ]);
  if (supRes.error) {
    console.error('[fetchPurchaseOrdersServer] suppliers lookup error:', supRes.error);
  }
  if (invRes.error) {
    console.error('[fetchPurchaseOrdersServer] inventory_items lookup error:', invRes.error);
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

  const creatorIds = rows
    .map(r => String(r.created_by || '').trim())
    .filter(val => isUuidString(val));

  const creatorNameMap = await resolveCreatorNamesByIds(creatorIds);
  const groupedMap = new Map<string, SupabasePurchaseOrder>();
  const jsonBuiltPOs = new Set<string>();

  for (const row of rows) {
    const sup = row.supplier_id ? supplierMap.get(String(row.supplier_id)) : undefined;
    const code = String(row.inventory_item_code || '').trim().toUpperCase();
    const inv = code ? inventoryMap.get(code) : undefined;
    const supName = sup?.name_ar || sup?.name_en || 'المورد المعتمد';
    const itemName = inv?.item_name_ar || code || 'صنف توريد';
    const qty = Number(row.quantity) || 0;
    const cost = Number(row.total_cost) || 0;
    const poNum = String(row.po_number || '').trim();
    if (!poNum) continue;

    const rawCreatedBy = String(row.created_by || '').trim();
    let resolvedCreatorName = '';
    let resolvedCreatorId: string | undefined = undefined;

    if (isUuidString(rawCreatedBy)) {
      resolvedCreatorId = rawCreatedBy;
      resolvedCreatorName = creatorNameMap.get(rawCreatedBy) || '';
    } else {
      const cleaned = sanitizeCreatorName(rawCreatedBy);
      if (cleaned && !LEGACY_TOKENS.has(cleaned.toLowerCase()) && !LEGACY_TOKENS.has(rawCreatedBy.toLowerCase())) {
        resolvedCreatorName = cleaned;
      }
    }

    const existing = groupedMap.get(poNum);
    const jsonItemMeta = Array.isArray(row.items)
      ? row.items.find((it) => String(it.item_code || '').trim().toUpperCase() === code)
      : undefined;
    const derivedUnitPrice =
      jsonItemMeta?.unit_price != null
        ? Number(jsonItemMeta.unit_price)
        : qty > 0
        ? Number((cost / qty).toFixed(4))
        : 0;
    const derivedSubtotal =
      jsonItemMeta?.subtotal != null ? Number(jsonItemMeta.subtotal) : cost;

    if (!existing) {
      const jsonItemsList = Array.isArray(row.items) ? row.items : [];
      const hasJsonItems = jsonItemsList.length > 0;
      const builtItems = hasJsonItems
        ? jsonItemsList.map((it) => ({
            itemId: String(it.item_code || '').trim().toUpperCase(),
            itemName: String(it.item_name || it.item_code || 'صنف توريد'),
            quantity: Number(it.quantity) || 0,
            cartons: it.cartons != null ? Number(it.cartons) : undefined,
            unitPrice: it.unit_price != null ? Number(it.unit_price) : undefined,
            subtotal: it.subtotal != null ? Number(it.subtotal) : undefined,
            ...(it.vat_enabled ? { vat_enabled: true } : {}),
            ...(it.vat_amount != null ? { vat_amount: Number(it.vat_amount) } : {}),
            ...(it.subtotal_before_vat != null
              ? { subtotal_before_vat: Number(it.subtotal_before_vat) }
              : {}),
          }))
        : [];
      const needsJsonRebuild = !code && builtItems.length > 0;
      if (needsJsonRebuild) jsonBuiltPOs.add(poNum);
      groupedMap.set(poNum, {
        id: poNum,
        po_number: poNum,
        itemId: code || builtItems[0]?.itemId || '',
        itemName: needsJsonRebuild
          ? builtItems.length === 1
            ? builtItems[0].itemName
            : `${builtItems[0].itemName} + ${builtItems[1].itemName} (${builtItems.length} أصناف)`
          : itemName,
        items: needsJsonRebuild ? builtItems : code
          ? [
              {
                itemId: code,
                itemName,
                quantity: qty,
                cartons: jsonItemMeta?.cartons != null ? Number(jsonItemMeta.cartons) : undefined,
                unitPrice: derivedUnitPrice,
                subtotal: derivedSubtotal,
                ...(jsonItemMeta?.vat_enabled ? { vat_enabled: true } : {}),
                ...(jsonItemMeta?.vat_amount != null ? { vat_amount: Number(jsonItemMeta.vat_amount) } : {}),
                ...(jsonItemMeta?.subtotal_before_vat != null
                  ? { subtotal_before_vat: Number(jsonItemMeta.subtotal_before_vat) }
                  : {}),
              },
            ]
          : [],
        supplierName: supName,
        supplier_id: row.supplier_id || '',
        supplierId: row.supplier_id || '',
        quantity: qty,
        totalCost: cost,
        status: row.status || 'PENDING_APPROVAL',
        createdAt: row.created_at ? new Date(row.created_at).toLocaleDateString('en-US') : '',
        createdBy: resolvedCreatorName,
        createdById: resolvedCreatorId,
        invoiceUrl: row.invoice_url || undefined,
        invoice_url: row.invoice_url || undefined,
        receiverSignature: row.receiver_signature || undefined,
        receiver_signature: row.receiver_signature || undefined,
        receivedQuantity: row.received_quantity != null ? Number(row.received_quantity) : 0,
        received_quantity: row.received_quantity != null ? Number(row.received_quantity) : 0,
        damagedQuantity: row.damaged_quantity != null ? Number(row.damaged_quantity) : 0,
        damaged_quantity: row.damaged_quantity != null ? Number(row.damaged_quantity) : 0,
        receivedAt: row.received_at || undefined,
        received_at: row.received_at || undefined,
        notes: row.notes || undefined,
        payment_type: row.payment_type || undefined,
        delivery_token: row.delivery_token || undefined,
        deliveryToken: row.delivery_token || undefined,
        arrival_photo_url: extractDriverPhotoUrl(row) || row.arrival_photo_url || undefined,
        arrivalPhotoUrl: extractDriverPhotoUrl(row) || row.arrival_photo_url || undefined,
        arrival_gps: row.arrival_gps || undefined,
        arrivalGps: row.arrival_gps || undefined,
        arrived_at: row.arrived_at || undefined,
        arrivedAt: row.arrived_at || undefined,
        ...(typeof (row as { is_archived?: boolean }).is_archived === 'boolean'
          ? { is_archived: (row as { is_archived?: boolean }).is_archived }
          : {}),
      });
    } else {
      existing.quantity += qty;
      existing.totalCost = Number((existing.totalCost + cost).toFixed(2));
      if (code && !jsonBuiltPOs.has(poNum)) {
        const currentItems = existing.items || [];
        const matchIdx = currentItems.findIndex(it => it.itemId === code);
        if (matchIdx >= 0) {
          currentItems[matchIdx].quantity += qty;
          currentItems[matchIdx].subtotal = Number(
            ((currentItems[matchIdx].subtotal || 0) + derivedSubtotal).toFixed(2)
          );
        } else {
          currentItems.push({
            itemId: code,
            itemName,
            quantity: qty,
            cartons: jsonItemMeta?.cartons != null ? Number(jsonItemMeta.cartons) : undefined,
            unitPrice: derivedUnitPrice,
            subtotal: derivedSubtotal,
          });
        }
        existing.items = currentItems;
        if (currentItems.length > 1) {
          existing.itemName = `${currentItems[0].itemName} + ${currentItems[1].itemName} (${currentItems.length} أصناف)`;
        }
      }
      if (!existing.createdBy && resolvedCreatorName) {
        existing.createdBy = resolvedCreatorName;
      }
      if (!existing.createdById && resolvedCreatorId) {
        existing.createdById = resolvedCreatorId;
      }
      if (!existing.delivery_token && row.delivery_token) {
        existing.delivery_token = row.delivery_token;
        existing.deliveryToken = row.delivery_token;
      }
      if (!existing.arrival_photo_url && row.arrival_photo_url) {
        existing.arrival_photo_url = row.arrival_photo_url;
        existing.arrivalPhotoUrl = row.arrival_photo_url;
      }
      if (!existing.arrived_at && row.arrived_at) {
        existing.arrived_at = row.arrived_at;
        existing.arrivedAt = row.arrived_at;
      }
      if (!existing.arrival_gps && row.arrival_gps) {
        existing.arrival_gps = row.arrival_gps;
        existing.arrivalGps = row.arrival_gps;
      }
    }
  }

  return Array.from(groupedMap.values());
}

/**
 * Inserts a new Purchase Order into Supabase linking `created_by` strictly to `user.id`,
 * and returns the normalized PO with the user's clean display name.
 */
export async function createPurchaseOrderServer(
  poData: {
    po_number?: string;
    supplier_id?: string;
    inventory_item_code: string;
    quantity: number;
    total_cost: number;
    status?: string;
    notes?: string | null;
    payment_type?: string | null;
    delivery_token?: string | null;
  },
  authenticatedUserId: string,
  fallbackDisplayName?: string
): Promise<SupabasePurchaseOrder> {
  const userId = String(authenticatedUserId || '').trim();
  if (!userId) {
    throw new Error('لا يمكن إنشاء أمر شراء بدون معرف مستخدم موثق (Missing user.id)');
  }

  const supabaseAdmin = getSupabaseAdmin();
  const poNumber = poData.po_number || `PO-${Math.floor(1000 + Math.random() * 9000)}`;

  // Reuse existing delivery_token if this PO number already has rows (consolidated order),
  // otherwise use provided token or generate a fresh 16-char token
  let deliveryToken = String(poData.delivery_token || '').trim();
  if (!deliveryToken) {
    const { data: existingRow } = await supabaseAdmin
      .from('purchase_orders')
      .select('delivery_token')
      .eq('po_number', poNumber)
      .not('delivery_token', 'is', null)
      .limit(1)
      .maybeSingle();
    if (existingRow?.delivery_token) {
      deliveryToken = String(existingRow.delivery_token).trim();
    }
  }
  if (!deliveryToken) {
    deliveryToken = crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }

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

  const payload = {
    po_number: poNumber,
    supplier_id: poData.supplier_id || null,
    inventory_item_code: poData.inventory_item_code,
    quantity: poData.quantity,
    total_cost: poData.total_cost,
    status: poData.status || 'PENDING_APPROVAL',
    created_by: userId,
  };

  const { data, error } = await supabaseAdmin
    .from('purchase_orders')
    .insert([payload])
    .select(selectColumns)
    .single();

  if (error || !data) {
    console.error('[createPurchaseOrderServer] Supabase insert error:', error);
    throw new Error(`تعذر حفظ أمر الشراء في Supabase: ${error?.message || 'Unknown error'}`);
  }

  // Best-effort update of optional columns (notes, payment_type, delivery_token) if present in schema
  const extraCols: Record<string, unknown> = {
    delivery_token: deliveryToken,
  };
  if (poData.notes !== undefined && poData.notes !== null && String(poData.notes).trim()) {
    extraCols.notes = String(poData.notes).trim();
  }
  if (poData.payment_type !== undefined && poData.payment_type !== null && String(poData.payment_type).trim()) {
    extraCols.payment_type = String(poData.payment_type).trim();
  }
  if (Object.keys(extraCols).length > 0) {
    await supabaseAdmin
      .from('purchase_orders')
      .update(extraCols)
      .eq('po_number', poNumber)
      .then(() => undefined, () => undefined);
  }

  const nameMap = await resolveCreatorNamesByIds([userId]);
  const cleanCreatorName =
    nameMap.get(userId) || sanitizeCreatorName(fallbackDisplayName) || '';

  const rowData = data as RawPurchaseOrderRow;
  const code = String(rowData.inventory_item_code || '').trim().toUpperCase();
  const [supLookup, invLookup] = await Promise.all([
    rowData.supplier_id
      ? supabaseAdmin.from('suppliers').select('id, name_ar, name_en').eq('id', rowData.supplier_id).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
    code
      ? supabaseAdmin.from('inventory_items').select('item_code, item_name_ar').eq('item_code', code).maybeSingle()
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
    supplier_id: rowData.supplier_id || '',
    supplierId: rowData.supplier_id || '',
    quantity: qty,
    totalCost: Number(rowData.total_cost) || 0,
    status: rowData.status,
    createdAt: rowData.created_at ? new Date(rowData.created_at).toLocaleDateString('en-US') : '',
    createdBy: cleanCreatorName,
    createdById: userId,
    notes: poData.notes ? String(poData.notes).trim() : undefined,
    payment_type: poData.payment_type ? String(poData.payment_type).trim() : undefined,
    delivery_token: deliveryToken,
    deliveryToken,
  };
}

