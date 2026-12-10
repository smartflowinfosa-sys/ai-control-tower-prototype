import OpenAI from 'openai';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole, normalizePermissions, type ModulePermissionKey } from '@/lib/permissions';
import { isMissingColumnSupabaseError, toEnglishDigits } from '@/lib/telegramLinking';
import {
  normalizeAutonomyLevel,
  type PendingActionRecord,
  type UnifiedAgentMessage,
  type ZahiAgentSettingsRecord,
} from '@/lib/zahiAgentTypes';

export interface AuthenticatedAgentUser {
  id: string;
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  permissions: ModulePermissionKey[];
  telegramChatId: number | null;
}

export interface ProposedAgentAction {
  action_type: string;
  summary_ar: string;
  estimated_amount_sar: number;
  quantity: number;
  payload: Record<string, unknown>;
}

const CLOSED_PO_STATUSES = new Set([
  'تم الاستلام',
  'تم الاستلام بنجاح',
  'مكتمل',
  'مستلم',
  'ملغي',
  'received',
  'delivered',
  'completed',
  'archived',
  'cancelled',
]);

export async function getAuthenticatedAgentUser(): Promise<AuthenticatedAgentUser | null> {
  const session = await getServerSession(authOptions).catch(() => null);
  if (!session?.user || (!session.user.id && !session.user.username)) {
    return null;
  }

  const supabaseAdmin = getSupabaseAdmin();
  let optional = ['permissions', 'allowed_sections', 'telegram_chat_id'];
  const base = ['id', 'username', 'role', 'name_ar', 'name_en'];
  let userRow: Record<string, unknown> | null = null;

  for (let i = 0; i < 4; i++) {
    const selectCols = [...base, ...optional].filter((v, idx, a) => a.indexOf(v) === idx);
    let q = supabaseAdmin.from('app_users').select(selectCols.join(', '));
    if (session.user.id) {
      q = q.eq('id', session.user.id);
    } else {
      q = q.ilike('username', String(session.user.username || '').trim());
    }
    const { data, error } = await q.maybeSingle();
    if (!error) {
      userRow = (data as unknown as Record<string, unknown>) || null;
      break;
    }
    if (isMissingColumnSupabaseError(error)) {
      optional = optional.filter((c) => !(error.message || '').includes(c));
      if (optional.length === 0) break;
      continue;
    }
    break;
  }

  if (!userRow) return null;

  const role = String(userRow.role || session.user.role || 'STAFF').trim();
  const isAdmin = isAdminRole(role);
  const permissions = normalizePermissions(
    userRow.permissions ?? session.user.permissions,
    userRow.allowed_sections ?? session.user.allowed_sections
  );

  const rawChatId = userRow.telegram_chat_id;
  const parsedChatId =
    rawChatId !== null && rawChatId !== undefined && String(rawChatId).trim() !== ''
      ? Number(toEnglishDigits(String(rawChatId)))
      : null;

  const displayName = String(
    userRow.name_ar || userRow.name_en || userRow.username || session.user.username || 'مستخدم'
  ).trim();

  return {
    id: String(userRow.id),
    username: String(userRow.username || ''),
    displayName,
    role,
    isAdmin,
    permissions,
    telegramChatId: parsedChatId && Number.isFinite(parsedChatId) ? parsedChatId : null,
  };
}

export async function loadZahiAgentSettings(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>
): Promise<ZahiAgentSettingsRecord> {
  const { data } = await supabaseAdmin
    .from('zahi_agent_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();

  const row = (data as Record<string, unknown> | null) || null;
  const maxAmt = Number(row?.auto_approve_max_amount);
  const maxQty = Number(row?.auto_approve_max_qty);
  return {
    id: 1,
    autonomy_level: normalizeAutonomyLevel(row?.autonomy_level),
    auto_approve_max_amount: Number.isFinite(maxAmt) && maxAmt >= 0 ? maxAmt : 1000,
    auto_approve_max_qty: Number.isFinite(maxQty) && maxQty >= 0 ? Math.round(maxQty) : 50,
    updated_by: typeof row?.updated_by === 'string' ? row.updated_by : null,
    updated_at: typeof row?.updated_at === 'string' ? row.updated_at : new Date().toISOString(),
  };
}

export async function buildRbacLiveContext(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  user: AuthenticatedAgentUser
) {
  const canInventory = user.isAdmin || user.permissions.includes('inventory');
  const canSuppliers = user.isAdmin || user.permissions.includes('suppliers');
  const restrictedSections: string[] = [];
  if (!canInventory) restrictedSections.push('inventory');
  if (!canSuppliers) restrictedSections.push('suppliers');

  const context: Record<string, unknown> = {
    user: {
      name: user.displayName,
      role: user.role,
      is_admin: user.isAdmin,
      allowed_sections: user.isAdmin ? ['all'] : user.permissions,
      restricted_sections: restrictedSections,
    },
  };

  if (canInventory) {
    const [{ data: items }, { data: logs }] = await Promise.all([
      supabaseAdmin
        .from('inventory_items')
        .select(
          'item_code, item_name_ar, item_name_en, current_stock, main_stock, production_stock, reorder_level, cost_per_unit, category_ar, units_per_carton, is_admin_only'
        )
        .order('item_code', { ascending: true }),
      supabaseAdmin
        .from('manual_adjustments_log')
        .select('id, item_code, adjustment_type, quantity, reason, notes, employee_name, created_at')
        .order('created_at', { ascending: false })
        .limit(12),
    ]);

    const rawItems = Array.isArray(items) ? items : [];
    const hiddenAdminCodes = new Set(
      rawItems
        .filter((it) => it.is_admin_only === true)
        .map((it) => String(it.item_code || '').trim().toUpperCase())
        .filter(Boolean)
    );
    const activeItems = rawItems.filter((it) => it.is_admin_only !== true);
    const recentLogs = (Array.isArray(logs) ? logs : []).filter(
      (log) =>
        user.isAdmin ||
        !hiddenAdminCodes.has(String(log.item_code || '').trim().toUpperCase())
    );
    const getAgentTotalStock = (it: Record<string, unknown>) =>
      it.main_stock != null || it.production_stock != null
        ? Number(it.main_stock ?? 0) + Number(it.production_stock ?? 0)
        : Number(it.current_stock ?? 0);

    const criticalShortages = activeItems.filter((it) => {
      const reorder = Number(it.reorder_level ?? 0);
      const stock = getAgentTotalStock(it);
      return reorder > 0 && stock <= reorder;
    });
    const approachingLow = activeItems.filter((it) => {
      const reorder = Number(it.reorder_level ?? 0);
      const stock = getAgentTotalStock(it);
      return reorder > 0 && stock > reorder && stock <= reorder * 1.2;
    });

    context.inventory = {
      total_items: activeItems.length,
      critical_shortages_count: criticalShortages.length,
      critical_shortages: criticalShortages.map((it) => ({
        item_code: it.item_code,
        item_name_ar: it.item_name_ar,
        current_stock: getAgentTotalStock(it),
        main_stock: Number(it.main_stock ?? 0),
        production_stock: Number(it.production_stock ?? 0),
        reorder_level: Number(it.reorder_level ?? 0),
        cost_per_unit: Number(it.cost_per_unit ?? 0),
      })),
      approaching_reorder: approachingLow.map((it) => ({
        item_code: it.item_code,
        item_name_ar: it.item_name_ar,
        current_stock: getAgentTotalStock(it),
        reorder_level: Number(it.reorder_level ?? 0),
      })),
      all_items_summary: activeItems.map((it) => ({
        item_code: it.item_code,
        item_name_ar: it.item_name_ar,
        current_stock: getAgentTotalStock(it),
        reorder_level: Number(it.reorder_level ?? 0),
        cost_per_unit: Number(it.cost_per_unit ?? 0),
      })),
      ...(user.isAdmin
        ? {
            staging_items_excluded_from_shortages: rawItems
              .filter((it) => it.is_admin_only === true)
              .map((it) => ({
                item_code: it.item_code,
                item_name_ar: it.item_name_ar,
                is_admin_only: true,
              })),
          }
        : {}),
      recent_manual_adjustments: recentLogs,
    };
  }

  if (canSuppliers) {
    const [{ data: suppliers }, { data: supplierItems }, { data: pos }, { data: payments }] =
      await Promise.all([
        supabaseAdmin
          .from('suppliers')
          .select('id, name_ar, name_en, delivery_time_hours, rating, phone_number'),
        supabaseAdmin
          .from('supplier_items')
          .select('supplier_id, inventory_item_code, price, is_available'),
        supabaseAdmin
          .from('purchase_orders')
          .select(
            'id, po_number, supplier_id, inventory_item_code, quantity, total_cost, status, created_at, created_by, received_quantity, payment_type, items'
          )
          .order('created_at', { ascending: false })
          .limit(60),
        supabaseAdmin
          .from('po_payments')
          .select('id, po_number, supplier_id, title, amount, due_date, status, paid_at, created_at, notes')
          .order('created_at', { ascending: false }),
      ]);

    const supplierList = Array.isArray(suppliers) ? suppliers : [];
    const supplierMap = new Map(supplierList.map((s) => [s.id, s]));

    const poList = Array.isArray(pos) ? pos : [];
    const activePoMap = new Map<string, Record<string, unknown>>();
    for (const po of poList) {
      const st = String(po.status || '').trim().toLowerCase();
      if (CLOSED_PO_STATUSES.has(st)) continue;
      const key = String(po.po_number || po.id);
      if (!activePoMap.has(key)) {
        activePoMap.set(key, {
          po_number: po.po_number,
          supplier_id: po.supplier_id,
          supplier_name: supplierMap.get(po.supplier_id)?.name_ar || 'مورد',
          inventory_item_code: po.inventory_item_code,
          quantity: Number(po.quantity ?? 0),
          total_cost: Number(po.total_cost ?? 0),
          status: po.status,
          created_at: po.created_at,
        });
      }
    }

    const paymentList = Array.isArray(payments) ? payments : [];
    const openDueBySupplier = new Map<
      string,
      { supplier_id: string; supplier_name: string; open_due_sar: number; open_installments: number; total_paid_sar: number }
    >();

    for (const sup of supplierList) {
      openDueBySupplier.set(sup.id, {
        supplier_id: sup.id,
        supplier_name: sup.name_ar || sup.name_en || 'مورد',
        open_due_sar: 0,
        open_installments: 0,
        total_paid_sar: 0,
      });
    }

    let totalOpenDueSar = 0;
    const openPaymentsList: Array<Record<string, unknown>> = [];

    for (const pay of paymentList) {
      const amt = Number(pay.amount ?? 0);
      const st = String(pay.status || '').trim().toLowerCase();
      const supId = String(pay.supplier_id || '');
      const bucket = openDueBySupplier.get(supId) || {
        supplier_id: supId,
        supplier_name: supplierMap.get(supId)?.name_ar || 'مورد',
        open_due_sar: 0,
        open_installments: 0,
        total_paid_sar: 0,
      };
      if (st === 'paid') {
        bucket.total_paid_sar = Number((bucket.total_paid_sar + amt).toFixed(2));
      } else if (amt > 0) {
        bucket.open_due_sar = Number((bucket.open_due_sar + amt).toFixed(2));
        bucket.open_installments += 1;
        totalOpenDueSar = Number((totalOpenDueSar + amt).toFixed(2));
        openPaymentsList.push({
          id: pay.id,
          po_number: pay.po_number,
          supplier_id: supId,
          supplier_name: bucket.supplier_name,
          title: pay.title,
          amount: amt,
          due_date: pay.due_date,
          status: pay.status,
        });
      }
      openDueBySupplier.set(supId, bucket);
    }

    context.suppliers_and_procurement = {
      total_suppliers: supplierList.length,
      total_open_dues_sar: totalOpenDueSar,
      suppliers_with_dues: Array.from(openDueBySupplier.values()).filter((s) => s.open_due_sar > 0),
      open_installments: openPaymentsList.slice(0, 25),
      active_purchase_orders_count: activePoMap.size,
      active_purchase_orders: Array.from(activePoMap.values()),
      suppliers_directory: supplierList.map((s) => ({
        id: s.id,
        name_ar: s.name_ar,
        delivery_time_hours: s.delivery_time_hours,
      })),
      supplier_item_prices: Array.isArray(supplierItems) ? supplierItems.slice(0, 50) : [],
    };
  }

  return context;
}

export async function fetchUnifiedConversation(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  user: AuthenticatedAgentUser,
  limit = 60
): Promise<UnifiedAgentMessage[]> {
  let query = supabaseAdmin
    .from('zahi_agent_messages')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (user.telegramChatId) {
    query = query.or(`user_id.eq.${user.id},chat_id.eq.${user.telegramChatId}`);
  } else {
    query = query.eq('user_id', user.id);
  }

  const { data: msgRowsDesc, error } = await query;
  if (error || !Array.isArray(msgRowsDesc)) {
    return [];
  }
  const msgRows = [...msgRowsDesc].reverse();

  const actionIds = Array.from(
    new Set(
      msgRows
        .map((m) => m.pending_action_id)
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    )
  );

  const actionMap = new Map<string, PendingActionRecord>();
  if (actionIds.length > 0) {
    const { data: actions } = await supabaseAdmin
      .from('telegram_pending_actions')
      .select('*')
      .in('id', actionIds);
    if (Array.isArray(actions)) {
      for (const act of actions) {
        actionMap.set(act.id, act as PendingActionRecord);
      }
    }
  }

  return msgRows.map((row) => {
    const linkedAction = row.pending_action_id ? actionMap.get(row.pending_action_id) ?? null : null;
    return {
      id: String(row.id),
      user_id: row.user_id ?? null,
      chat_id: row.chat_id ?? null,
      sender: String(row.sender || 'agent'),
      channel: String(row.channel || 'web'),
      content: toEnglishDigits(String(row.content || '')),
      attachment_url: row.attachment_url ?? null,
      pending_action_id: row.pending_action_id ?? null,
      action_status: linkedAction ? linkedAction.status : row.action_status ?? 'none',
      created_at: String(row.created_at),
      pending_action: linkedAction,
    };
  });
}

export async function saveAgentMessageRow(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  params: {
    userId: string;
    chatId: number | null;
    sender: 'user' | 'agent';
    channel?: 'web' | 'telegram';
    content: string;
    attachmentUrl?: string | null;
    pendingActionId?: string | null;
    actionStatus?: string;
  }
) {
  const senderCandidates =
    params.sender === 'user' ? ['user'] : ['agent', 'assistant', 'ai'];

  for (const candidateSender of senderCandidates) {
    const { data, error } = await supabaseAdmin
      .from('zahi_agent_messages')
      .insert({
        user_id: params.userId,
        chat_id: params.chatId,
        sender: candidateSender,
        channel: params.channel || 'web',
        content: toEnglishDigits(params.content),
        attachment_url: params.attachmentUrl ?? null,
        pending_action_id: params.pendingActionId ?? null,
        action_status: params.actionStatus || 'none',
      })
      .select('*')
      .maybeSingle();

    if (!error) return data;
    if (error.code === '23514' && candidateSender !== senderCandidates[senderCandidates.length - 1]) {
      continue;
    }
    console.warn('[saveAgentMessageRow] insert error:', error.message);
    return null;
  }
  return null;
}

export function canUserExecuteActionType(
  user: AuthenticatedAgentUser,
  actionType: string
): boolean {
  if (user.isAdmin) return true;
  const lower = actionType.toLowerCase();
  if (lower.includes('stock') || lower.includes('adjust') || lower.includes('inventory')) {
    return user.permissions.includes('inventory');
  }
  if (lower.includes('po') || lower.includes('purchase') || lower.includes('pay')) {
    return user.permissions.includes('suppliers');
  }
  return false;
}

async function executeFallbackTableAction(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  action: PendingActionRecord,
  executorName: string,
  isAdmin = false
): Promise<{ success: boolean; message: string } | null> {
  const t = String(action.action_type || '').toLowerCase();
  const payload = (action.payload || {}) as Record<string, unknown>;

  if (t.includes('adjust') || t.includes('stock')) {
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim();
    const rawDelta = Number(payload.delta ?? payload.quantity ?? 0);
    if (!itemCode || !Number.isFinite(rawDelta) || rawDelta === 0) {
      return { success: false, message: 'بيانات الصنف أو الكمية غير مكتملة لتعديل المخزون.' };
    }
    const { data: item } = await supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, current_stock, is_admin_only')
      .eq('item_code', itemCode)
      .maybeSingle();
    if (!item || (!isAdmin && item.is_admin_only === true)) {
      return { success: false, message: `الصنف (${itemCode}) غير موجود أو غير متاح لصلاحياتك.` };
    }
    const prevStock = Number(item.current_stock ?? 0);
    const nextStock = Math.max(0, prevStock + rawDelta);
    const { error: updErr } = await supabaseAdmin
      .from('inventory_items')
      .update({ current_stock: nextStock })
      .eq('item_code', itemCode);
    if (updErr) {
      return { success: false, message: updErr.message };
    }
    await supabaseAdmin.from('manual_adjustments_log').insert({
      item_code: itemCode,
      adjustment_type: rawDelta > 0 ? 'addition' : 'deduction',
      quantity: Math.abs(Math.round(rawDelta)),
      reason: String(payload.reason || 'تعديل عبر Zahi Agent'),
      notes: String(payload.summary_ar || 'اعتماد مباشر من Zahi Agent'),
      employee_name: executorName,
    });
    return {
      success: true,
      message: toEnglishDigits(
        `تم تحديث مخزون ${item.item_name_ar} (${itemCode}) من ${prevStock} إلى ${nextStock}.`
      ),
    };
  }

  if (t.includes('po') || t.includes('purchase')) {
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim();
    const qty = Math.max(1, Math.round(Number(payload.quantity ?? 0)));
    const supplierId = String(payload.supplier_id || '').trim();
    if (!itemCode || !supplierId || qty <= 0) {
      return { success: false, message: 'بيانات أمر الشراء (الصنف/المورد/الكمية) غير مكتملة.' };
    }
    const totalCost = Number(payload.total_cost ?? payload.estimated_amount_sar ?? 0);
    const poNumber = String(
      payload.po_number || `PO-${Math.floor(10000 + Math.random() * 90000)}`
    );
    const { error: poErr } = await supabaseAdmin.from('purchase_orders').insert({
      po_number: poNumber,
      supplier_id: supplierId,
      inventory_item_code: itemCode,
      quantity: qty,
      total_cost: Number.isFinite(totalCost) ? totalCost : 0,
      status: 'بانتظار التوريد',
      created_by: executorName,
      payment_type: String(payload.payment_type || 'credit'),
    });
    if (poErr) {
      return { success: false, message: poErr.message };
    }
    return {
      success: true,
      message: toEnglishDigits(
        `تم إصدار أمر الشراء ${poNumber} لعدد ${qty} وحدة من (${itemCode}) بقيمة ${totalCost} ر.س.`
      ),
    };
  }

  return null;
}

export async function executePendingActionViaRpc(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  action: PendingActionRecord,
  executor: AuthenticatedAgentUser
): Promise<{ success: boolean; message: string; status: 'executed' | 'failed' }> {
  if (!canUserExecuteActionType(executor, action.action_type)) {
    return {
      success: false,
      status: 'failed',
      message: 'معذرة، صلاحيات حسابك ما تسمح بتنفيذ هذا النوع من العمليات.',
    };
  }

  if (!executor.isAdmin) {
    const targetPayload = (action.payload || {}) as Record<string, unknown>;
    const targetCode = String(
      targetPayload.item_code || targetPayload.inventory_item_code || ''
    )
      .trim()
      .toUpperCase();
    if (targetCode) {
      const { data: invCheck } = await supabaseAdmin
        .from('inventory_items')
        .select('item_code, is_admin_only')
        .ilike('item_code', targetCode)
        .maybeSingle();
      if (invCheck?.is_admin_only === true) {
        return {
          success: false,
          status: 'failed',
          message: `معذرة، الصنف (${targetCode}) قيد التجهيز للإدارة فقط ولا يمكنك تنفيذ عمليات عليه.`,
        };
      }
    }
  }

  const rpcRes = await supabaseAdmin.rpc('zahi_agent_execute_action', {
    p_action_id: action.id,
  });

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const rpcPayload = rpcRes.data as { success?: boolean; message?: string };
    if (rpcPayload.success === true) {
      await supabaseAdmin
        .from('telegram_pending_actions')
        .update({ status: 'executed' })
        .eq('id', action.id)
        .eq('status', 'pending');

      await supabaseAdmin
        .from('zahi_agent_messages')
        .update({ action_status: 'executed' })
        .eq('pending_action_id', action.id);

      return {
        success: true,
        status: 'executed',
        message: toEnglishDigits(rpcPayload.message || 'تم اعتماد وتنفيذ العملية بنجاح.'),
      };
    }

    const msg = String(rpcPayload.message || '');
    const isUnsupported = /غير مدعوم|غير معروف|unsupported|unknown/i.test(msg);
    if (!isUnsupported) {
      return {
        success: false,
        status: 'failed',
        message: toEnglishDigits(msg || 'تعذر تنفيذ العملية من محرك قاعدة البيانات.'),
      };
    }
  }

  // Fallback for web-initiated structured action types if RPC didn't match a CASE branch
  const fallbackResult = await executeFallbackTableAction(
    supabaseAdmin,
    action,
    executor.displayName,
    executor.isAdmin
  );
  if (fallbackResult && fallbackResult.success) {
    await supabaseAdmin
      .from('telegram_pending_actions')
      .update({ status: 'executed' })
      .eq('id', action.id);

    await supabaseAdmin
      .from('zahi_agent_messages')
      .update({ action_status: 'executed' })
      .eq('pending_action_id', action.id);

    return {
      success: true,
      status: 'executed',
      message: fallbackResult.message,
    };
  }

  return {
    success: false,
    status: 'failed',
    message: toEnglishDigits(
      fallbackResult?.message ||
        rpcRes.error?.message ||
        'تعذر تنفيذ العملية المطلوبة تلقائياً.'
    ),
  };
}

function parseJsonResponseSafely(rawText: string): {
  reply: string;
  proposed_action: ProposedAgentAction | null;
} | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed && typeof parsed.reply === 'string') {
        let proposed: ProposedAgentAction | null = null;
        if (parsed.proposed_action && typeof parsed.proposed_action === 'object') {
          const pa = parsed.proposed_action;
          proposed = {
            action_type: String(pa.action_type || '').trim(),
            summary_ar: String(pa.summary_ar || '').trim(),
            estimated_amount_sar: Number(pa.estimated_amount_sar || 0),
            quantity: Number(pa.quantity || 0),
            payload:
              pa.payload && typeof pa.payload === 'object'
                ? (pa.payload as Record<string, unknown>)
                : {},
          };
        }
        return {
          reply: toEnglishDigits(parsed.reply.trim()),
          proposed_action: proposed?.action_type ? proposed : null,
        };
      }
    } catch {
      // fall through as plain text
    }
  }

  return {
    reply: toEnglishDigits(trimmed),
    proposed_action: null,
  };
}

function buildDeterministicLiveReply(
  prompt: string,
  context: Record<string, unknown>,
  user: AuthenticatedAgentUser
): { reply: string; proposed_action: ProposedAgentAction | null } {
  const q = prompt.trim().toLowerCase();
  const inv = context.inventory as
    | {
        critical_shortages_count: number;
        critical_shortages: Array<{
          item_code: string;
          item_name_ar: string;
          current_stock: number;
          reorder_level: number;
        }>;
      }
    | undefined;
  const sup = context.suppliers_and_procurement as
    | {
        total_open_dues_sar: number;
        suppliers_with_dues: Array<{
          supplier_name: string;
          open_due_sar: number;
          open_installments: number;
        }>;
        active_purchase_orders_count: number;
        active_purchase_orders: Array<{
          po_number: string;
          supplier_name: string;
          inventory_item_code: string;
          quantity: number;
          total_cost: number;
          status: string;
        }>;
      }
    | undefined;

  if (q.includes('نواقص') || q.includes('مخزون') || q.includes('shortage') || q.includes('inventory')) {
    if (!inv) {
      return {
        reply: 'حياك الله، بس حسابك حالياً ما فيه صلاحية الاطلاع على إدارة المخزون.',
        proposed_action: null,
      };
    }
    if (inv.critical_shortages_count === 0) {
      return {
        reply: 'أمور المخزون طيبة طال عمرك، حالياً عندنا 0 نواقص حرجة وكل الأصناف فوق حد إعادة الطلب.',
        proposed_action: null,
      };
    }
    const lines = inv.critical_shortages
      .slice(0, 10)
      .map(
        (i) =>
          `- **${i.item_name_ar} (${i.item_code})**: المتبقي **${i.current_stock}** والحد الأدنى **${i.reorder_level}**`
      )
      .join('\n');
    return {
      reply: toEnglishDigits(
        `عندنا حالياً **${inv.critical_shortages_count}** أصناف واصلة لحد إعادة الطلب:\n${lines}\n\nتبي أجهز لك أمر شراء توريد لأي صنف منهم؟`
      ),
      proposed_action: null,
    };
  }

  if (q.includes('مستحقات') || q.includes('مورد') || q.includes('دفعات') || q.includes('dues')) {
    if (!sup) {
      return {
        reply: 'المعذرة، صلاحيات حسابك حالياً ما تشمل قسم الموردين والمشتريات.',
        proposed_action: null,
      };
    }
    if (sup.total_open_dues_sar <= 0) {
      return {
        reply: 'كل أمور الموردين مسددة طال عمرك، إجمالي المستحقات المفتوحة حالياً **0 ر.س**.',
        proposed_action: null,
      };
    }
    const lines = sup.suppliers_with_dues
      .map(
        (s) =>
          `- **${s.supplier_name}**: متبقي **${s.open_due_sar.toLocaleString('en-US')} ر.س** (${s.open_installments} دفعات مفتوحة)`
      )
      .join('\n');
    return {
      reply: toEnglishDigits(
        `إجمالي مستحقات الموردين المفتوحة حالياً **${sup.total_open_dues_sar.toLocaleString('en-US')} ر.س**:\n${lines}`
      ),
      proposed_action: null,
    };
  }

  if (q.includes('أمر شراء') || q.includes('أوامر الشراء') || q.includes('شراء') || q.includes('po') || q.includes('orders')) {
    if (!sup) {
      return {
        reply: 'المعذرة، حسابك حالياً ما يملك صلاحية عرض أوامر الشراء والموردين.',
        proposed_action: null,
      };
    }
    if (sup.active_purchase_orders_count === 0) {
      return {
        reply: 'حالياً عندنا **0 أوامر شراء نشطة**، كل الطلبات السابقة تم استلامها وإغلاقها.',
        proposed_action: null,
      };
    }
    const lines = sup.active_purchase_orders
      .slice(0, 10)
      .map(
        (p) =>
          `- **${p.po_number}** (${p.supplier_name}): ${p.inventory_item_code} × ${p.quantity} — الحالة: ${p.status}`
      )
      .join('\n');
    return {
      reply: toEnglishDigits(
        `عندنا **${sup.active_purchase_orders_count}** أوامر شراء نشطة حالياً:\n${lines}`
      ),
      proposed_action: null,
    };
  }

  return {
    reply: `حياك الله ${user.displayName}! معك **Zahi Agent**. تقدر تسألني عن النواقص بالمخزون، مستحقات الموردين، أوامر الشراء، أو ترفع صورة/PDF فاتورة وأحللها لك فوراً.`,
    proposed_action: null,
  };
}

export async function generateZahiAgentResponse(params: {
  prompt: string;
  user: AuthenticatedAgentUser;
  liveContext: Record<string, unknown>;
  settings: ZahiAgentSettingsRecord;
  recentMessages: UnifiedAgentMessage[];
  attachment?: { base64: string; mimeType: string; name?: string } | null;
}): Promise<{ reply: string; proposed_action: ProposedAgentAction | null; provider: string }> {
  const { prompt, user, liveContext, settings, recentMessages, attachment } = params;

  const historySummary = recentMessages
    .slice(-8)
    .map((m) => `${m.sender === 'user' ? 'المستخدم' : 'Zahi Agent'} (${m.channel}): ${m.content}`)
    .join('\n');

  const systemPrompt = `أنت **Zahi Agent**، المساعد التشغيلي الذكي لبرج مراقبة مطاعم زاهي (Zahi Control Tower).
المتحدث معك الآن: ${user.displayName} (الدور: ${user.role}).
إعداد التحكم الحالي: autonomy_level="${settings.autonomy_level}", auto_approve_max_amount=${settings.auto_approve_max_amount} ر.س, auto_approve_max_qty=${settings.auto_approve_max_qty} وحدة.

القواعد الصارمة:
1. تحدث دائماً بلهجة **سعودية بيضاء مهنية ومختصرة** (واضحة، عملية، بدون تطويل ممل، وبأرقام إنجليزية صرفة 0-9 دائماً).
2. اعتمد 100% على البيانات الحية المرفقة من Supabase أدناه، ولا تخترع أو تخمن أي أرقام أو أسماء أصناف أو موردين غير موجودين فيها.
3. التزم بصلاحيات المستخدم (RBAC): إذا سأل عن قسم غير مصرح له ضمن restricted_sections، اعتذر بلطف باللهجة السعودية وأخبره أن صلاحية حسابه ما تغطي هذا القسم.
4. أخرج دائماً JSON صالحاً بهذا الشكل فقط:
{
  "reply": "ردك المختصر والمهني باللهجة السعودية البيضاء وأرقام 0-9",
  "proposed_action": null | {
    "action_type": "adjust_stock" | "create_purchase_order",
    "summary_ar": "وصف مختصر للإجراء",
    "estimated_amount_sar": 0,
    "quantity": 0,
    "payload": { "item_code": "...", "quantity": 0, "delta": 0, "supplier_id": "...", "total_cost": 0, "summary_ar": "..." }
  }
}
- ضع proposed_action فقط إذا طلب المستخدم صراحة تنفيذ تعديل مخزون أو إصدار أمر شراء وكانت الصلاحية متوفرة والبيانات موجودة في الـ Context.
- إذا أرفق المستخدم صورة أو ملف PDF، اقرأ محتواه بدقة واستخلص الأصناف، الكميات، والمبالغ.

البيانات الحية من Supabase:
${JSON.stringify(liveContext)}

آخر رسائل المحادثة:
${historySummary || 'لا توجد رسائل سابقة'}`;

  const effectivePrompt =
    prompt.trim() ||
    (attachment ? `قم بتحليل هذا الملف المرفق (${attachment.name || 'مستند'}) بدقة.` : '');

  // Priority 1: Gemini 2.5 Flash
  if (process.env.GEMINI_API_KEY) {
    try {
      const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(
        process.env.GEMINI_API_KEY
      )}`;
      const parts: Array<Record<string, unknown>> = [];
      if (attachment?.base64) {
        const cleanBase64 = attachment.base64.replace(/^data:[^;]+;base64,/, '');
        parts.push({
          inlineData: {
            mimeType: attachment.mimeType || 'image/jpeg',
            data: cleanBase64,
          },
        });
      }
      parts.push({ text: effectivePrompt });

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 16000);
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents: [{ role: 'user', parts }],
          generationConfig: {
            temperature: 0.2,
            responseMimeType: 'application/json',
          },
        }),
      });
      clearTimeout(timeout);

      if (res.ok) {
        const json = await res.json().catch(() => null);
        const text = json?.candidates?.[0]?.content?.parts
          ?.map((p: { text?: string }) => p?.text || '')
          .join('')
          .trim();
        if (text) {
          const parsed = parseJsonResponseSafely(text);
          if (parsed) {
            return { ...parsed, provider: 'gemini-2.5-flash' };
          }
        }
      }
    } catch (err) {
      console.warn('[ZahiAgent] Gemini 2.5 Flash failed:', err instanceof Error ? err.message : err);
    }
  }

  // Priority 2: OpenRouter fallback
  if (process.env.OPENROUTER_API_KEY) {
    try {
      const openrouter = new OpenAI({
        baseURL: 'https://openrouter.ai/api/v1',
        apiKey: process.env.OPENROUTER_API_KEY,
        timeout: 10000,
      });
      const candidateModels = [
        'google/gemini-2.5-flash',
        'meta-llama/llama-3.3-70b-instruct:free',
        'meta-llama/llama-3-8b-instruct:free',
      ];
      for (const model of candidateModels) {
        try {
          const completion = await openrouter.chat.completions.create({
            model,
            messages: [
              { role: 'system', content: systemPrompt },
              { role: 'user', content: effectivePrompt },
            ],
            temperature: 0.2,
          });
          const text = completion.choices?.[0]?.message?.content?.trim();
          if (text) {
            const parsed = parseJsonResponseSafely(text);
            if (parsed) {
              return { ...parsed, provider: model };
            }
          }
        } catch {
          // try next OpenRouter model
        }
      }
    } catch {
      // fall through
    }
  }

  // Priority 3: DeepSeek fallback
  if (process.env.DEEPSEEK_API_KEY) {
    try {
      const deepseek = new OpenAI({
        baseURL: 'https://api.deepseek.com',
        apiKey: process.env.DEEPSEEK_API_KEY,
        timeout: 10000,
      });
      const completion = await deepseek.chat.completions.create({
        model: 'deepseek-chat',
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: effectivePrompt },
        ],
        temperature: 0.2,
      });
      const text = completion.choices?.[0]?.message?.content?.trim();
      if (text) {
        const parsed = parseJsonResponseSafely(text);
        if (parsed) {
          return { ...parsed, provider: 'deepseek-chat' };
        }
      }
    } catch {
      // fall through
    }
  }

  // Priority 4: 100% Live Supabase deterministic engine
  const deterministic = buildDeterministicLiveReply(effectivePrompt, liveContext, user);
  return { ...deterministic, provider: 'Zahi Live Engine' };
}
