import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';
import { toEnglishDigits } from '@/lib/telegramLinking';
import { describePendingAction, type PendingActionRecord } from '@/lib/zahiAgentTypes';

export interface UnifiedAuditLogItem {
  id: string;
  user_id?: string | null;
  username: string;
  employee_name: string | null;
  module: string;
  action_type: string;
  entity_ref: string | null;
  summary_ar: string;
  details: Record<string, unknown> | null;
  source: string;
  created_at: string;
  is_historical?: boolean;
}

function normalizeIdentityToken(value: unknown): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

function addAlias(set: Set<string>, value: unknown): void {
  const norm = normalizeIdentityToken(value);
  if (norm && norm.length >= 2) {
    set.add(norm);
  }
}

function matchesAnyAlias(set: Set<string>, ...candidates: unknown[]): boolean {
  for (const c of candidates) {
    const norm = normalizeIdentityToken(c);
    if (norm && set.has(norm)) return true;
  }
  return false;
}

function parseTimestampMs(iso: unknown): number {
  const ts = Date.parse(String(iso || ''));
  return Number.isFinite(ts) ? ts : 0;
}

function normalizeEntityRef(ref: unknown): string {
  return String(ref ?? '').trim().toLowerCase();
}

export async function GET(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بالوصول بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const callerRole = String((session.user as { role?: unknown }).role || '').trim();
    if (!isAdminRole(callerRole)) {
      return NextResponse.json(
        {
          success: false,
          error: 'صلاحية الأدمن أو السوبر أدمن مطلوبة لعرض سجل إجراءات الموظفين',
        },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(req.url);
    const userIdParam = (searchParams.get('userId') || '').trim();
    const usernameParam = (searchParams.get('username') || '').trim();
    const nameArParam = (searchParams.get('nameAr') || '').trim();
    const moduleFilter = (searchParams.get('module') || '').trim().toLowerCase();
    const fromParam = toEnglishDigits(searchParams.get('from') || '').trim();
    const toParam = toEnglishDigits(searchParams.get('to') || '').trim();

    if (!userIdParam && !usernameParam && !nameArParam) {
      return NextResponse.json(
        { success: false, error: 'يجب تحديد المستخدم (userId أو username) لعرض السجل' },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();

    // 1. Load target user row to gather all aliases and live presence metadata
    let targetUserRow: Record<string, unknown> | null = null;
    if (userIdParam) {
      const { data } = await supabaseAdmin
        .from('app_users')
        .select('*')
        .eq('id', userIdParam)
        .maybeSingle();
      if (data) targetUserRow = data as Record<string, unknown>;
    } else if (usernameParam) {
      const escaped = usernameParam.replace(/[%_\\]/g, '\\$&');
      const { data } = await supabaseAdmin
        .from('app_users')
        .select('*')
        .ilike('username', escaped)
        .maybeSingle();
      if (data) targetUserRow = data as Record<string, unknown>;
    }

    const aliasSet = new Set<string>();
    addAlias(aliasSet, userIdParam);
    addAlias(aliasSet, usernameParam);
    addAlias(aliasSet, nameArParam);

    let targetChatId: string | null = null;
    let canonicalUsername = usernameParam;
    let canonicalName = nameArParam || usernameParam;
    let canonicalUserId = userIdParam || null;
    let targetRole = 'STAFF';
    let targetPermissions: string[] = [];
    let lastLoginAt: string | null = null;
    let lastSeenAt: string | null = null;

    if (targetUserRow) {
      canonicalUserId = String(targetUserRow.id || userIdParam || '') || null;
      canonicalUsername = String(targetUserRow.username || usernameParam || '');
      canonicalName = String(
        targetUserRow.name_ar || targetUserRow.name_en || targetUserRow.username || nameArParam || ''
      );
      targetRole = String(targetUserRow.role || 'STAFF');
      targetPermissions = normalizePermissions(
        targetUserRow.permissions,
        targetUserRow.allowed_sections
      );
      targetChatId =
        targetUserRow.telegram_chat_id != null
          ? String(targetUserRow.telegram_chat_id).trim() || null
          : null;
      lastLoginAt =
        typeof targetUserRow.last_login_at === 'string' ? targetUserRow.last_login_at : null;
      lastSeenAt =
        typeof targetUserRow.last_seen_at === 'string' ? targetUserRow.last_seen_at : null;

      addAlias(aliasSet, targetUserRow.id);
      addAlias(aliasSet, targetUserRow.username);
      addAlias(aliasSet, targetUserRow.name_ar);
      addAlias(aliasSet, targetUserRow.name_en);
      addAlias(aliasSet, targetUserRow.email);
      addAlias(aliasSet, targetUserRow.telegram_username);
    }

    // 2. Query system_audit_logs + historical operational tables in parallel
    const [auditRes, adjustmentsRes, transfersRes, poRes, telegramRes, ticketsRes] =
      await Promise.all([
        supabaseAdmin
          .from('system_audit_logs')
          .select(
            'id, user_id, username, employee_name, module, action_type, entity_ref, summary_ar, details, source, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(500)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'system_audit_logs query failed' } })
          ),
        supabaseAdmin
          .from('manual_adjustments_log')
          .select(
            'id, item_code, adjustment_type, quantity, reason, notes, reference_id, employee_name, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(500)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'manual_adjustments_log query failed' } })
          ),
        supabaseAdmin
          .from('internal_transfers_log')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(400)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'internal_transfers_log query failed' } })
          ),
        supabaseAdmin
          .from('purchase_orders')
          .select(
            'id, po_number, supplier_id, inventory_item_code, quantity, total_cost, status, created_by, created_at'
          )
          .order('created_at', { ascending: false })
          .limit(500)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'purchase_orders query failed' } })
          ),
        supabaseAdmin
          .from('telegram_pending_actions')
          .select(
            'id, chat_id, executor_name, executor_role, action_type, payload, status, created_at, executed_at'
          )
          .eq('status', 'executed')
          .order('created_at', { ascending: false })
          .limit(300)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'telegram_pending_actions query failed' } })
          ),
        supabaseAdmin
          .from('tickets')
          .select('id, ticket_number, subscription_id, issue_type, priority, status, created_by, created_at')
          .order('created_at', { ascending: false })
          .limit(300)
          .then(
            (r) => r,
            () => ({ data: null, error: { message: 'tickets query failed' } })
          ),
      ]);

    const primaryLogs: UnifiedAuditLogItem[] = [];

    if (!auditRes.error && Array.isArray(auditRes.data)) {
      for (const row of auditRes.data as Array<Record<string, unknown>>) {
        const matches =
          (canonicalUserId && row.user_id && String(row.user_id) === canonicalUserId) ||
          matchesAnyAlias(aliasSet, row.username, row.employee_name, row.user_id);
        if (!matches) continue;

        primaryLogs.push({
          id: `sys-${String(row.id || '')}`,
          user_id: row.user_id ? String(row.user_id) : null,
          username: String(row.username || canonicalUsername || ''),
          employee_name: row.employee_name ? String(row.employee_name) : canonicalName || null,
          module: String(row.module || 'auth').toLowerCase(),
          action_type: String(row.action_type || 'update').toLowerCase(),
          entity_ref: row.entity_ref ? toEnglishDigits(String(row.entity_ref)) : null,
          summary_ar: toEnglishDigits(String(row.summary_ar || '')),
          details:
            row.details && typeof row.details === 'object'
              ? (row.details as Record<string, unknown>)
              : null,
          source: String(row.source || 'web'),
          created_at: String(row.created_at || new Date().toISOString()),
          is_historical: false,
        });
      }
    }

    const historicalCandidates: UnifiedAuditLogItem[] = [];

    // 3A. manual_adjustments_log -> module: 'inventory'
    if (!adjustmentsRes.error && Array.isArray(adjustmentsRes.data)) {
      for (const row of adjustmentsRes.data as Array<Record<string, unknown>>) {
        if (!matchesAnyAlias(aliasSet, row.employee_name)) continue;

        const adjType = String(row.adjustment_type || '').toLowerCase();
        const typeLabel =
          adjType === 'add'
            ? 'إضافة مخزون'
            : adjType === 'deduct'
            ? 'خصم مخزون'
            : adjType === 'redirect'
            ? 'توجيه وجبة (دون إرجاع)'
            : 'تعديل مخزون';
        const code = String(row.item_code || '').trim().toUpperCase();
        const qty = Number(row.quantity || 0);
        const reason = String(row.reason || '').trim();

        historicalCandidates.push({
          id: `hist-adj-${String(row.id || '')}`,
          user_id: canonicalUserId,
          username: canonicalUsername,
          employee_name: String(row.employee_name || canonicalName || ''),
          module: 'inventory',
          action_type: 'adjust',
          entity_ref: code || null,
          summary_ar: toEnglishDigits(
            `${typeLabel}: ${code} (${qty} وحدة)${reason ? ` — ${reason}` : ''}`
          ),
          details: {
            item_code: code || null,
            adjustment_type: adjType || null,
            qty,
            reason: reason || null,
            notes: row.notes ? String(row.notes) : null,
            reference_id: row.reference_id ? toEnglishDigits(String(row.reference_id)) : null,
            historical: true,
          },
          source: 'web',
          created_at: String(row.created_at || ''),
          is_historical: true,
        });
      }
    }

    // 3B. internal_transfers_log -> module: 'transfers'
    if (!transfersRes.error && Array.isArray(transfersRes.data)) {
      for (const row of transfersRes.data as Array<Record<string, unknown>>) {
        const actorMatch = matchesAnyAlias(
          aliasSet,
          row.transferred_by,
          row.performed_by,
          row.created_by,
          row.employee_name,
          row.user_name,
          row.user_id
        );
        if (!actorMatch) continue;

        const code = String(row.item_code || '').trim().toUpperCase();
        const cartons = Number(
          row.cartons_quantity ?? row.quantity_cartons ?? row.cartons ?? 0
        );
        const pieces = Number(
          row.pieces_quantity ?? row.quantity_units ?? row.units ?? row.quantity ?? 0
        );
        const actorLabel = String(
          row.transferred_by ||
            row.performed_by ||
            row.employee_name ||
            row.user_name ||
            row.created_by ||
            canonicalName ||
            ''
        );

        historicalCandidates.push({
          id: `hist-trf-${String(row.id || '')}`,
          user_id: canonicalUserId,
          username: canonicalUsername,
          employee_name: actorLabel || null,
          module: 'transfers',
          action_type: 'transfer',
          entity_ref: code || null,
          summary_ar: toEnglishDigits(
            `تحويل داخلي للصنف ${code}: ${cartons} كرتون (${pieces} وحدة)`
          ),
          details: {
            item_code: code || null,
            cartons,
            pieces,
            main_stock_before: row.main_stock_before ?? null,
            main_stock_after: row.main_stock_after ?? null,
            production_stock_before: row.production_stock_before ?? null,
            production_stock_after: row.production_stock_after ?? null,
            notes: row.notes ? String(row.notes) : null,
            historical: true,
          },
          source: 'web',
          created_at: String(row.created_at || ''),
          is_historical: true,
        });
      }
    }

    // 3C. purchase_orders (grouped by po_number) -> module: 'suppliers'
    if (!poRes.error && Array.isArray(poRes.data)) {
      const poGroups = new Map<
        string,
        {
          poNumber: string;
          supplierId: string | null;
          totalQty: number;
          totalCost: number;
          itemsCount: number;
          status: string;
          createdAt: string;
          createdBy: string;
        }
      >();

      for (const row of poRes.data as Array<Record<string, unknown>>) {
        if (!matchesAnyAlias(aliasSet, row.created_by)) continue;
        const poNum = String(row.po_number || row.id || '').trim();
        if (!poNum) continue;

        const existing = poGroups.get(poNum);
        const qty = Number(row.quantity || 0);
        const cost = Number(row.total_cost || 0);
        const createdAt = String(row.created_at || '');
        if (!existing) {
          poGroups.set(poNum, {
            poNumber: poNum,
            supplierId: row.supplier_id ? String(row.supplier_id) : null,
            totalQty: qty,
            totalCost: cost,
            itemsCount: 1,
            status: String(row.status || ''),
            createdAt,
            createdBy: String(row.created_by || ''),
          });
        } else {
          existing.totalQty += qty;
          existing.totalCost = Number((existing.totalCost + cost).toFixed(2));
          existing.itemsCount += 1;
          if (parseTimestampMs(createdAt) > parseTimestampMs(existing.createdAt)) {
            existing.createdAt = createdAt;
          }
        }
      }

      for (const grp of poGroups.values()) {
        historicalCandidates.push({
          id: `hist-po-${grp.poNumber}`,
          user_id: canonicalUserId,
          username: canonicalUsername,
          employee_name: canonicalName || grp.createdBy || null,
          module: 'suppliers',
          action_type: 'create',
          entity_ref: grp.poNumber,
          summary_ar: toEnglishDigits(
            `إنشاء أمر شراء ${grp.poNumber} (${grp.itemsCount} صنف) بقيمة ${Number(
              grp.totalCost.toFixed(2)
            )} ر.س`
          ),
          details: {
            po_number: grp.poNumber,
            supplier_id: grp.supplierId,
            quantity: grp.totalQty,
            amount: Number(grp.totalCost.toFixed(2)),
            items_count: grp.itemsCount,
            status: grp.status || null,
            historical: true,
          },
          source: 'web',
          created_at: grp.createdAt,
          is_historical: true,
        });
      }
    }

    // 3D. telegram_pending_actions (status = 'executed') -> module: 'agent', source: 'telegram_agent'
    if (!telegramRes.error && Array.isArray(telegramRes.data)) {
      for (const row of telegramRes.data as Array<Record<string, unknown>>) {
        const chatMatches =
          targetChatId && row.chat_id != null && String(row.chat_id).trim() === targetChatId;
        const nameMatches = matchesAnyAlias(aliasSet, row.executor_name);
        if (!chatMatches && !nameMatches) continue;

        const payload =
          row.payload && typeof row.payload === 'object'
            ? (row.payload as Record<string, unknown>)
            : null;
        const pendingRec: PendingActionRecord = {
          id: String(row.id || ''),
          chat_id: Number(row.chat_id || 0),
          executor_name: String(row.executor_name || canonicalName || ''),
          executor_role: String(row.executor_role || ''),
          action_type: String(row.action_type || ''),
          payload,
          status: String(row.status || 'executed'),
          created_at: String(row.executed_at || row.created_at || ''),
        };

        const rawEntityRef =
          payload?.po_number ?? payload?.item_code ?? payload?.inventory_item_code ?? null;
        const entityRef =
          rawEntityRef !== null && rawEntityRef !== undefined
            ? String(rawEntityRef).trim() || null
            : null;

        historicalCandidates.push({
          id: `hist-tg-${String(row.id || '')}`,
          user_id: canonicalUserId,
          username: canonicalUsername,
          employee_name: String(row.executor_name || canonicalName || ''),
          module: 'agent',
          action_type: String(row.action_type || 'execute').toLowerCase(),
          entity_ref: entityRef ? toEnglishDigits(entityRef) : null,
          summary_ar: describePendingAction(pendingRec),
          details: {
            ...(payload || {}),
            action_type: row.action_type,
            chat_id: row.chat_id,
            historical: true,
          },
          source: 'telegram_agent',
          created_at: String(row.executed_at || row.created_at || ''),
          is_historical: true,
        });
      }
    }

    // 3E. Historical tickets created by this user -> module: 'tickets'
    if (!ticketsRes.error && Array.isArray(ticketsRes.data)) {
      for (const row of ticketsRes.data as Array<Record<string, unknown>>) {
        if (!matchesAnyAlias(aliasSet, row.created_by)) continue;
        const ref = row.ticket_number
          ? `#${toEnglishDigits(String(row.ticket_number))}`
          : String(row.subscription_id || row.id || '');
        historicalCandidates.push({
          id: `hist-tkt-${String(row.id || '')}`,
          user_id: canonicalUserId,
          username: canonicalUsername,
          employee_name: String(row.created_by || canonicalName || ''),
          module: 'tickets',
          action_type: 'create',
          entity_ref: ref,
          summary_ar: toEnglishDigits(
            `إنشاء تذكرة ${ref} (${String(row.issue_type || 'تذكرة')}) - اشتراك ${String(
              row.subscription_id || ''
            )}`
          ),
          details: {
            ticket_id: row.id ?? null,
            ticket_number: row.ticket_number ?? null,
            subscription_id: row.subscription_id ?? null,
            issue_type: row.issue_type ?? null,
            priority: row.priority ?? null,
            status: row.status ?? null,
            historical: true,
          },
          source: 'web',
          created_at: String(row.created_at || ''),
          is_historical: true,
        });
      }
    }

    // 4. Deduplicate historical records against primary system_audit_logs (within 10 seconds & same module/ref)
    const dedupedHistorical = historicalCandidates.filter((hist) => {
      const hTs = parseTimestampMs(hist.created_at);
      const hRef = normalizeEntityRef(hist.entity_ref);
      const hMod = hist.module;

      const isDuplicate = primaryLogs.some((sys) => {
        if (sys.module !== hMod) return false;
        const sRef = normalizeEntityRef(sys.entity_ref);
        if (hRef && sRef && hRef !== sRef) return false;
        const sTs = parseTimestampMs(sys.created_at);
        return Math.abs(sTs - hTs) <= 10_000;
      });
      return !isDuplicate;
    });

    // 5. Merge, filter by module and date range, sort DESC, cap at 200
    let merged = [...primaryLogs, ...dedupedHistorical].filter((item) =>
      Boolean(item.created_at)
    );

    if (moduleFilter && moduleFilter !== 'all') {
      merged = merged.filter((item) => item.module === moduleFilter);
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(fromParam)) {
      const fromStartMs = Date.parse(`${fromParam}T00:00:00+03:00`);
      if (Number.isFinite(fromStartMs)) {
        merged = merged.filter((item) => parseTimestampMs(item.created_at) >= fromStartMs);
      }
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(toParam)) {
      const toEndMs = Date.parse(`${toParam}T23:59:59.999+03:00`);
      if (Number.isFinite(toEndMs)) {
        merged = merged.filter((item) => parseTimestampMs(item.created_at) <= toEndMs);
      }
    }

    merged.sort((a, b) => parseTimestampMs(b.created_at) - parseTimestampMs(a.created_at));
    const sliced = merged.slice(0, 200);

    return NextResponse.json(
      {
        success: true,
        user: {
          id: canonicalUserId,
          username: canonicalUsername,
          name_ar: canonicalName,
          role: targetRole,
          permissions: targetPermissions,
          last_login_at: lastLoginAt,
          last_seen_at: lastSeenAt,
        },
        logs: sliced,
        total: sliced.length,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    console.error('[GET /api/users/audit-logs] Exception:', err);
    const message = err instanceof Error ? err.message : 'حدث خطأ أثناء جلب سجل العمليات';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
