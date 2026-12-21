import { toEnglishDigits } from '@/lib/telegramLinking';

/**
 * Global Read-Only Mode guard for Zahi Agent.
 * Defaults to `true` (Read-Only Analysis Mode) unless `ZAHI_AGENT_READ_ONLY="false"` is explicitly set.
 */
export function isZahiAgentReadOnly(): boolean {
  return process.env.ZAHI_AGENT_READ_ONLY !== 'false';
}

export const IS_ZAHI_AGENT_READ_ONLY = isZahiAgentReadOnly();

export const ZAHI_AGENT_READ_ONLY_LABEL_AR = 'وضع القراءة والتحليل فقط (Read-Only)';

export const ZAHI_AGENT_READ_ONLY_MESSAGE =
  '🔒 الوكيل الذكي يعمل حالياً في وضع القراءة والتحليل فقط (Read-Only) — تنفيذ الإجراءات والتعديلات معطّل مؤقتاً.';

export type AutonomyLevel = 'copilot' | 'semi_auto' | 'full_auto';

export interface AgentImageAttachment {
  mimeType: string;
  base64Data: string;
  name?: string;
  url?: string;
}

export interface ZahiAgentSettingsRecord {
  id: number;
  autonomy_level: AutonomyLevel;
  auto_approve_max_amount: number;
  auto_approve_max_qty: number;
  updated_by: string | null;
  updated_at: string;
}

export interface PendingActionRecord {
  id: string;
  chat_id: number;
  executor_name: string;
  executor_role: string;
  action_type: string;
  payload: Record<string, unknown> | null;
  status: string;
  created_at: string;
}

export interface UnifiedAgentMessage {
  id: string;
  user_id?: string | null;
  chat_id?: number | null;
  sender: string;
  channel: string;
  content: string;
  attachment_url?: string | null;
  pending_action_id?: string | null;
  action_status?: string | null;
  created_at: string;
  pending_action?: PendingActionRecord | null;
}

export function normalizeAutonomyLevel(raw: unknown): AutonomyLevel {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'copilot' || val === 'semi_auto' || val === 'full_auto') {
    return val;
  }
  return 'semi_auto';
}

export function formatEnglishDateTimeCompact(iso: string | null | undefined): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Riyadh',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(ts));
  const get = (t: string) => toEnglishDigits(parts.find((p) => p.type === t)?.value || '');
  const dd = get('day').padStart(2, '0');
  const mm = get('month').padStart(2, '0');
  const hh = get('hour').padStart(2, '0');
  const min = get('minute').padStart(2, '0');
  return `${dd}/${mm} ${hh}:${min}`;
}

export function describePendingAction(action: PendingActionRecord | null | undefined): string {
  if (!action) return '';
  const payload = (action.payload && typeof action.payload === 'object' ? action.payload : {}) as Record<string, unknown>;
  const customSummary = typeof payload.summary_ar === 'string' ? payload.summary_ar.trim() : '';
  if (customSummary) return toEnglishDigits(customSummary);

  const actionType = String(action.action_type || '').toLowerCase();
  const itemCode = String(payload.item_code || payload.inventory_item_code || payload.item_name_ar || '').trim();
  const qty = payload.quantity ?? payload.delta;
  const amount = payload.amount ?? payload.total_cost ?? payload.estimated_amount_sar;
  const supplier = String(payload.supplier_name || '').trim();
  const poNum = String(payload.po_number || '').trim();

  if (actionType.includes('create_user') || actionType.includes('add_user') || actionType === 'user_create') {
    const uname = String(payload.username || '').trim();
    const displayName = String(payload.name_ar || uname).trim();
    const userRole = String(payload.role || 'STAFF').trim();
    return toEnglishDigits(
      `إنشاء مستخدم جديد${displayName ? `: ${displayName}` : ''}${uname ? ` (@${uname})` : ''} — الدور: ${userRole}`
    );
  }
  if (actionType.includes('transfer')) {
    const cartonsStr = payload.quantity_cartons ?? qty;
    return `نقل مخزون داخلي${itemCode ? ` (${itemCode})` : ''}${cartonsStr ? ` — ${toEnglishDigits(String(cartonsStr))} كرتون` : ''}`;
  }
  if (actionType.includes('adjust') || actionType.includes('stock')) {
    const qtyStr = qty !== undefined ? toEnglishDigits(String(qty)) : '';
    return `تعديل مخزون${itemCode ? ` (${itemCode})` : ''}${qtyStr ? ` بمقدار ${qtyStr}` : ''}`;
  }
  if (actionType.includes('task')) {
    const assignee = String(payload.assigned_to_name || payload.assigned_to_username || '').trim();
    const title = String(payload.title || '').trim();
    return `إسناد مهمة${title ? `: ${title}` : ''}${assignee ? ` إلى ${assignee}` : ''}`;
  }
  if (actionType.includes('visibility') || actionType.includes('admin_only')) {
    return `تغيير حالة ظهور الصنف${itemCode ? ` (${itemCode})` : ''}`;
  }
  if (actionType.includes('po') || actionType.includes('purchase') || actionType.includes('order')) {
    const qtyStr = qty !== undefined ? toEnglishDigits(String(qty)) : '';
    return `أمر شراء${itemCode ? ` ${itemCode}` : ''}${qtyStr ? ` × ${qtyStr}` : ''}${supplier ? ` — ${supplier}` : ''}`;
  }
  if (actionType.includes('pay')) {
    const amtStr = amount !== undefined ? toEnglishDigits(String(amount)) : '';
    return `توثيق دفعة${poNum ? ` (${poNum})` : ''}${amtStr ? ` بقيمة ${amtStr} ر.س` : ''}`;
  }
  return toEnglishDigits(action.action_type || 'عملية تشغيلية');
}

export function getActionStatusBadgeMeta(status: string | null | undefined): {
  label: string;
  classes: string;
} {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'executed' || s === 'approved' || s === 'completed' || s === 'done') {
    return {
      label: 'منفذ',
      classes: 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200',
    };
  }
  if (s === 'cancelled' || s === 'canceled' || s === 'rejected') {
    return {
      label: 'ملغي',
      classes: 'bg-rose-500/15 border-rose-400/35 text-rose-200',
    };
  }
  if (s === 'failed' || s === 'error') {
    return {
      label: 'تعذر التنفيذ',
      classes: 'bg-rose-500/15 border-rose-400/35 text-rose-200',
    };
  }
  return {
    label: 'بانتظار الاعتماد',
    classes: 'bg-amber-500/15 border-amber-400/35 text-amber-200',
  };
}

export function sanitizePendingActionForClient(
  action: PendingActionRecord | null | undefined
): PendingActionRecord | null {
  if (!action) return null;
  if (!action.payload || typeof action.payload !== 'object') return action;
  if (!('password' in action.payload) && !('password_hash' in action.payload)) {
    return action;
  }
  const safePayload = { ...action.payload };
  delete safePayload.password;
  delete safePayload.password_hash;
  return {
    ...action,
    payload: safePayload,
  };
}
