import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole, normalizePermissions, type ModulePermissionKey } from '@/lib/permissions';
import { isClosedOrArchivedPO } from '@/lib/poAuth';
import { logSystemAction } from '@/lib/auditLog';
import { toEnglishDigits } from '@/lib/telegramLinking';
import { sendHtmlEmail } from '@/lib/email';
import {
  describePendingAction,
  normalizeAutonomyLevel,
  type PendingActionRecord,
} from '@/lib/zahiAgentTypes';
import {
  resolveUserDepartment,
  normalizeTaskPriority,
  normalizeTaskStatus,
  getEmployeeAvatarSrc,
  getDepartmentLabelAr,
  isDepartmentTargetUsername,
  buildDepartmentTargetUsername,
  getDepartmentFromTargetUsername,
  PRIORITY_ORDER,
  type Office360DepartmentKey,
  type Office360PrimaryDepartmentKey,
  type Office360User,
  type Office360Task,
  type Office360TaskPriority,
  type Office360Kpis,
  type Office360ZahiAgentSummary,
  type Office360AgentActionItem,
  type Office360ActiveMeeting,
  type Office360MeetingParticipant,
} from '@/lib/office360';

dayjs.extend(utc);
dayjs.extend(timezone);

const SAUDI_TZ = 'Asia/Riyadh';

interface SessionActorInfo {
  authenticated: boolean;
  userId: string | null;
  username: string;
  displayName: string;
  role: string;
  isAdmin: boolean;
  permissions: ModulePermissionKey[];
  department: Office360DepartmentKey;
}

async function resolveRequesterActor(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>
): Promise<SessionActorInfo> {
  const session = (await getServerSession(authOptions).catch(() => null)) as
    | { user?: Record<string, unknown> }
    | null;

  if (!session?.user) {
    return {
      authenticated: false,
      userId: null,
      username: '',
      displayName: '',
      role: '',
      isAdmin: false,
      permissions: [],
      department: 'operations',
    };
  }

  const u = session.user;
  const sessionId = typeof u.id === 'string' && u.id.trim() ? u.id.trim() : null;
  const sessionUsername = String(u.username || u.email || u.name || '').trim();

  // Fetch fresh user row from app_users (excluding password) so role/permissions stay 100% authoritative
  let dbUser: Record<string, unknown> | null = null;
  if (sessionId) {
    const { data } = await supabaseAdmin
      .from('app_users')
      .select('id, username, name_ar, name_en, role, job_title, permissions, allowed_sections')
      .eq('id', sessionId)
      .maybeSingle();
    if (data) dbUser = data as Record<string, unknown>;
  } else if (sessionUsername) {
    const escaped = sessionUsername.replace(/[%_\\]/g, '\\$&');
    const { data } = await supabaseAdmin
      .from('app_users')
      .select('id, username, name_ar, name_en, role, job_title, permissions, allowed_sections')
      .ilike('username', escaped)
      .maybeSingle();
    if (data) dbUser = data as Record<string, unknown>;
  }

  const role = String(dbUser?.role ?? u.role ?? 'STAFF').trim();
  const isAdmin = isAdminRole(role);
  const permissions = normalizePermissions(
    dbUser?.permissions ?? u.permissions,
    dbUser?.allowed_sections ?? u.allowed_sections
  );
  const username = String(dbUser?.username ?? sessionUsername).trim();
  const displayName = String(
    dbUser?.name_ar ?? dbUser?.name_en ?? u.name_ar ?? u.name_en ?? u.name ?? username
  ).trim();
  const department = resolveUserDepartment({
    username,
    name_ar: dbUser?.name_ar ?? u.name_ar,
    name_en: dbUser?.name_en ?? u.name_en,
    role,
    job_title: dbUser?.job_title ?? u.job_title,
  });

  return {
    authenticated: true,
    userId: dbUser?.id ? String(dbUser.id) : sessionId,
    username,
    displayName,
    role,
    isAdmin,
    permissions,
    department,
  };
}

function computeSupplierDuesSummary(
  suppliersRows: Array<Record<string, unknown>>,
  poRows: Array<Record<string, unknown>>,
  paymentRows: Array<Record<string, unknown>>
): { remainingDuesSar: number; pendingInvoicesCount: number } {
  const isPaidStatus = (status: unknown): boolean => {
    const raw = String(status || '').trim();
    return raw.toLowerCase() === 'paid' || raw === 'مدفوعة';
  };

  const openPaymentIds = new Set<string>();
  let totalRemaining = 0;

  for (const sup of suppliersRows) {
    const supId = String(sup.id || '').trim();
    if (!supId) continue;

    const supplierPoNums = new Set<string>();
    for (const po of poRows) {
      if (String(po.supplier_id || '').trim() === supId) {
        const poNum = String(po.po_number || '').trim();
        if (poNum) supplierPoNums.add(poNum);
      }
    }

    for (const [idx, pay] of paymentRows.entries()) {
      const pid = String(pay.id || `pay-${supId}-${idx}`);
      if (openPaymentIds.has(pid)) continue;
      const paySupId = String(pay.supplier_id || '').trim();
      const payPoNum = String(pay.po_number || '').trim();
      const belongs =
        (paySupId && paySupId === supId) ||
        (Boolean(payPoNum) && supplierPoNums.has(payPoNum));
      if (!belongs) continue;

      if (!isPaidStatus(pay.status) && Number(pay.amount) > 0.005) {
        openPaymentIds.add(pid);
        totalRemaining += Number(pay.amount) || 0;
      }
    }
  }

  // Include any unmatched open rows in po_payments
  for (const [idx, pay] of paymentRows.entries()) {
    const pid = String(pay.id || `orphan-${idx}`);
    if (openPaymentIds.has(pid)) continue;
    if (!isPaidStatus(pay.status) && Number(pay.amount) > 0.005) {
      openPaymentIds.add(pid);
      totalRemaining += Number(pay.amount) || 0;
    }
  }

  return {
    remainingDuesSar: Number(totalRemaining.toFixed(2)),
    pendingInvoicesCount: openPaymentIds.size,
  };
}

export async function GET() {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const actor = await resolveRequesterActor(supabaseAdmin);

    if (!actor.authenticated) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بالوصول بدون تسجيل الدخول' },
        { status: 401 }
      );
    }

    const canSeeInventory =
      actor.isAdmin ||
      actor.permissions.includes('inventory') ||
      actor.department === 'warehouse' ||
      actor.department === 'kitchen';
    const canSeeSuppliers =
      actor.isAdmin ||
      actor.permissions.includes('suppliers') ||
      actor.role.toUpperCase() === 'FINANCE' ||
      actor.department === 'finance';
    const canSeeProjects =
      actor.isAdmin ||
      actor.permissions.includes('dashboard') ||
      actor.permissions.includes('suppliers') ||
      actor.department === 'projects';
    const canSeeKitchen =
      actor.isAdmin ||
      actor.permissions.includes('operations') ||
      actor.permissions.includes('inventory') ||
      actor.department === 'kitchen';

    const [
      usersRes,
      tasksRes,
      invRes,
      poRes,
      payRes,
      supRes,
      boqRes,
      agentSettingsRes,
      agentActionsRes,
      agentCountRes,
      agentMessagesRes,
      meetingsRes,
    ] = await Promise.all([
      supabaseAdmin
        .from('app_users')
        .select(
          'id, username, name_ar, name_en, role, job_title, email, permissions, allowed_sections, last_login_at, last_seen_at, personal_meet_url'
        )
        .order('username', { ascending: true }),
      supabaseAdmin
        .from('office_360_tasks')
        .select('*')
        .order('created_at', { ascending: false })
        .limit(300),
      canSeeInventory || canSeeProjects || canSeeKitchen
        ? supabaseAdmin
            .from('inventory_items')
            .select('item_code, current_stock, reorder_level, main_stock, production_stock, is_admin_only')
        : Promise.resolve({ data: null, error: null }),
      canSeeSuppliers || canSeeProjects
        ? supabaseAdmin.from('purchase_orders').select('po_number, supplier_id, status, is_archived')
        : Promise.resolve({ data: null, error: null }),
      canSeeSuppliers
        ? supabaseAdmin.from('po_payments').select('id, supplier_id, po_number, amount, status')
        : Promise.resolve({ data: null, error: null }),
      canSeeSuppliers
        ? supabaseAdmin.from('suppliers').select('id')
        : Promise.resolve({ data: null, error: null }),
      canSeeKitchen
        ? supabaseAdmin
            .from('techrar_boq')
            .select('report_date, quantity')
            .order('report_date', { ascending: false })
            .limit(400)
        : Promise.resolve({ data: null, error: null }),
      supabaseAdmin
        .from('zahi_agent_settings')
        .select('autonomy_level, auto_approve_max_amount, auto_approve_max_qty')
        .eq('id', 1)
        .maybeSingle()
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
      supabaseAdmin
        .from('telegram_pending_actions')
        .select('id, chat_id, executor_name, executor_role, action_type, payload, status, created_at, executed_at')
        .eq('status', 'executed')
        .order('created_at', { ascending: false })
        .limit(5)
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
      supabaseAdmin
        .from('telegram_pending_actions')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'executed')
        .then(
          (r) => r,
          () => ({ count: 0, error: null })
        ),
      supabaseAdmin
        .from('zahi_agent_messages')
        .select('id, sender, channel, content, action_status, created_at')
        .eq('sender', 'agent')
        .order('created_at', { ascending: false })
        .limit(5)
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
      supabaseAdmin
        .from('team_meetings')
        .select('id, title, host_id, host_name, host_email, participant_ids, participant_names, participant_emails, is_instant, scheduled_at, status, created_at, updated_at')
        .in('status', ['active', 'scheduled'])
        .order('scheduled_at', { ascending: false })
        .limit(20)
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
    ]);

    if (usersRes.error) {
      return NextResponse.json(
        { success: false, error: `تعذر جلب قائمة الموظفين: ${usersRes.error.message}` },
        { status: 500 }
      );
    }

    const users: Office360User[] = ((usersRes.data || []) as Array<Record<string, unknown>>).map(
      (u) => ({
        id: String(u.id || ''),
        username: String(u.username || ''),
        name_ar: u.name_ar ? String(u.name_ar) : null,
        name_en: u.name_en ? String(u.name_en) : null,
        role: String(u.role || 'STAFF'),
        job_title: u.job_title ? String(u.job_title) : null,
        email: typeof u.email === 'string' && u.email.trim() ? u.email.trim() : null,
        permissions: normalizePermissions(u.permissions, u.allowed_sections),
        last_login_at: typeof u.last_login_at === 'string' ? u.last_login_at : null,
        last_seen_at: typeof u.last_seen_at === 'string' ? u.last_seen_at : null,
        personal_meet_url: typeof u.personal_meet_url === 'string' ? u.personal_meet_url : null,
        department: resolveUserDepartment(u),
      })
    );

    const tasks: Office360Task[] = ((tasksRes.data || []) as Array<Record<string, unknown>>)
      .map((t) => ({
        id: String(t.id || ''),
        title: String(t.title || ''),
        description: t.description ? String(t.description) : null,
        department: String(t.department || 'operations'),
        assigned_to_username: String(t.assigned_to_username || ''),
        assigned_to_name: t.assigned_to_name ? String(t.assigned_to_name) : null,
        created_by_username: t.created_by_username ? String(t.created_by_username) : null,
        priority: normalizeTaskPriority(t.priority),
        status: normalizeTaskStatus(t.status),
        due_date: t.due_date ? String(t.due_date) : null,
        completed_at: t.completed_at ? String(t.completed_at) : null,
        created_at: String(t.created_at || ''),
      }))
      .sort((a, b) => {
        const pDiff = PRIORITY_ORDER[a.priority] - PRIORITY_ORDER[b.priority];
        if (pDiff !== 0) return pDiff;
        return Date.parse(b.created_at || '0') - Date.parse(a.created_at || '0');
      });

    // Compute permission-gated live KPIs
    let criticalInventoryCount: number | null = null;
    let warehouseReadinessPct: number | null = null;
    let productionAlertsCount: number | null = null;

    if (Array.isArray(invRes.data)) {
      const invRows = (invRes.data as Array<Record<string, unknown>>).filter(
        (row) => row.is_admin_only !== true
      );
      const tracked = invRows.filter((row) => {
        const rl = Number(row.reorder_level);
        return Number.isFinite(rl) && rl > 0;
      });
      const getRowTotal = (row: Record<string, unknown>) =>
        row.main_stock != null || row.production_stock != null
          ? Number(row.main_stock ?? 0) + Number(row.production_stock ?? 0)
          : Number(row.current_stock ?? 0);
      const critical = tracked.filter(
        (row) => getRowTotal(row) <= Number(row.reorder_level)
      );
      const safe = tracked.filter(
        (row) => getRowTotal(row) > Number(row.reorder_level)
      );
      const prodAlerts = invRows.filter((row) => Number(row.production_stock ?? 0) <= 0);

      if (canSeeInventory || canSeeProjects) {
        criticalInventoryCount = critical.length;
      }
      if (canSeeInventory) {
        warehouseReadinessPct =
          tracked.length > 0 ? Math.round((safe.length / tracked.length) * 100) : 100;
      }
      if (canSeeKitchen) {
        productionAlertsCount = prodAlerts.length;
      }
    }

    let activePosCount: number | null = null;
    if ((canSeeProjects || canSeeSuppliers) && Array.isArray(poRes.data)) {
      const activeSet = new Set<string>();
      for (const po of poRes.data as Array<Record<string, unknown>>) {
        if (
          isClosedOrArchivedPO(
            po.status as string | null | undefined,
            po.is_archived as boolean | null | undefined
          )
        ) {
          continue;
        }
        const poNum = String(po.po_number || '').trim();
        if (poNum) activeSet.add(poNum);
      }
      activePosCount = activeSet.size;
    }

    let remainingSupplierDuesSar: number | null = null;
    let pendingInvoicesCount: number | null = null;
    if (canSeeSuppliers && Array.isArray(payRes.data)) {
      const summary = computeSupplierDuesSummary(
        (supRes.data || []) as Array<Record<string, unknown>>,
        (poRes.data || []) as Array<Record<string, unknown>>,
        payRes.data as Array<Record<string, unknown>>
      );
      remainingSupplierDuesSar = summary.remainingDuesSar;
      pendingInvoicesCount = summary.pendingInvoicesCount;
    }

    let todayBoqMeals: number | null = null;
    let boqReportDate: string | null = null;
    if (canSeeKitchen && Array.isArray(boqRes.data)) {
      const boqRows = boqRes.data as Array<Record<string, unknown>>;
      const todayKsa = dayjs().tz(SAUDI_TZ).format('YYYY-MM-DD');
      const todayRows = boqRows.filter(
        (r) => String(r.report_date || '').trim() === todayKsa
      );
      if (todayRows.length > 0) {
        boqReportDate = todayKsa;
        todayBoqMeals = todayRows.reduce((s, r) => s + (Number(r.quantity) || 0), 0);
      } else if (boqRows.length > 0) {
        const latestDate = String(boqRows[0].report_date || '').trim();
        boqReportDate = latestDate || null;
        todayBoqMeals = boqRows
          .filter((r) => String(r.report_date || '').trim() === latestDate)
          .reduce((s, r) => s + (Number(r.quantity) || 0), 0);
      } else {
        todayBoqMeals = 0;
      }
    }

    const kpis: Office360Kpis = {
      activePosCount,
      criticalInventoryCount,
      remainingSupplierDuesSar,
      pendingInvoicesCount,
      warehouseReadinessPct,
      todayBoqMeals,
      boqReportDate,
      productionAlertsCount,
    };

    // Build Zahi AI Agent live summary
    const recentActions: Office360AgentActionItem[] = [];
    if (Array.isArray(agentActionsRes.data)) {
      for (const row of agentActionsRes.data as Array<Record<string, unknown>>) {
        const rec: PendingActionRecord = {
          id: String(row.id || ''),
          chat_id: Number(row.chat_id || 0),
          executor_name: String(row.executor_name || 'Zahi Agent'),
          executor_role: String(row.executor_role || ''),
          action_type: String(row.action_type || ''),
          payload:
            row.payload && typeof row.payload === 'object'
              ? (row.payload as Record<string, unknown>)
              : null,
          status: String(row.status || 'executed'),
          created_at: String(row.executed_at || row.created_at || ''),
        };
        recentActions.push({
          id: `act-${rec.id}`,
          action_type: rec.action_type,
          summary_ar: describePendingAction(rec),
          executor_name: rec.executor_name,
          status: rec.status,
          source: 'telegram_action',
          created_at: rec.created_at,
        });
      }
    }

    // Supplement with latest agent messages if fewer than 5 executed actions exist
    if (recentActions.length < 5 && Array.isArray(agentMessagesRes.data)) {
      for (const msg of agentMessagesRes.data as Array<Record<string, unknown>>) {
        if (recentActions.length >= 5) break;
        const content = String(msg.content || '').trim();
        if (!content) continue;
        recentActions.push({
          id: `msg-${String(msg.id || recentActions.length)}`,
          action_type: String(msg.channel || 'web'),
          summary_ar: toEnglishDigits(
            content.length > 120 ? `${content.slice(0, 120)}...` : content
          ),
          executor_name: 'Zahi Agent',
          status: String(msg.action_status || 'executed'),
          source: 'agent_message',
          created_at: String(msg.created_at || ''),
        });
      }
    }

    const settingsRow = agentSettingsRes.data as Record<string, unknown> | null;
    const zahiAgent: Office360ZahiAgentSummary = {
      autonomy_level: normalizeAutonomyLevel(settingsRow?.autonomy_level),
      auto_approve_max_amount: Number(settingsRow?.auto_approve_max_amount ?? 1000),
      auto_approve_max_qty: Number(settingsRow?.auto_approve_max_qty ?? 50),
      executedCount: Number((agentCountRes as { count?: number | null })?.count ?? recentActions.length),
      recentActions,
    };

    // Resolve live active meeting from `team_meetings` (managed in تواصل)
    let activeMeeting: Office360ActiveMeeting | null = null;
    if (!meetingsRes.error && Array.isArray(meetingsRes.data)) {
      const nowMs = Date.now();
      const rawMeetings = meetingsRes.data as Array<Record<string, unknown>>;

      const isUserOnlineServer = (lastSeen: string | null): boolean => {
        if (!lastSeen) return false;
        const ts = Date.parse(lastSeen);
        return Number.isFinite(ts) && nowMs - ts <= 3 * 60 * 1000;
      };

      const activeCandidate =
        rawMeetings.find((m) => {
          const st = String(m.status || '').trim().toLowerCase();
          if (st !== 'active') return false;
          const timestamps = [m.updated_at, m.scheduled_at, m.created_at]
            .map((v) => (typeof v === 'string' ? Date.parse(v) : NaN))
            .filter((n) => Number.isFinite(n));
          if (timestamps.length === 0) return true;
          const latestMs = Math.max(...timestamps);
          return nowMs - latestMs <= 3 * 60 * 60 * 1000;
        }) ||
        rawMeetings.find((m) => {
          const st = String(m.status || '').trim().toLowerCase();
          if (st !== 'scheduled' || typeof m.scheduled_at !== 'string') return false;
          const schedMs = Date.parse(m.scheduled_at);
          return Number.isFinite(schedMs) && nowMs >= schedMs - 5 * 60 * 1000 && nowMs <= schedMs + 60 * 60 * 1000;
        }) ||
        null;

      if (activeCandidate) {
        const hostIdLower = String(activeCandidate.host_id || '').trim().toLowerCase();
        const hostEmailLower = String(activeCandidate.host_email || '').trim().toLowerCase();
        const hostNameLower = String(activeCandidate.host_name || '').trim().toLowerCase();

        const pIds = new Set(
          (Array.isArray(activeCandidate.participant_ids)
            ? activeCandidate.participant_ids
            : []
          ).map((v) => String(v || '').trim().toLowerCase())
        );
        const pEmails = new Set(
          (Array.isArray(activeCandidate.participant_emails)
            ? activeCandidate.participant_emails
            : []
          ).map((v) => String(v || '').trim().toLowerCase())
        );
        const pNamesRaw = Array.isArray(activeCandidate.participant_names)
          ? activeCandidate.participant_names.map((v) => String(v || '').trim()).filter(Boolean)
          : [];
        const pNamesLower = new Set(pNamesRaw.map((v) => v.toLowerCase()));

        const matchedUsers = users.filter((u) => {
          const uid = u.id.trim().toLowerCase();
          const uname = u.username.trim().toLowerCase();
          const uemail = (u.email || '').trim().toLowerCase();
          const uar = (u.name_ar || '').trim().toLowerCase();
          const uen = (u.name_en || '').trim().toLowerCase();

          const isHost =
            (hostIdLower && (uid === hostIdLower || uname === hostIdLower)) ||
            (hostEmailLower && uemail === hostEmailLower) ||
            (hostNameLower && (uar === hostNameLower || uen === hostNameLower));

          const isParticipant =
            (uid && pIds.has(uid)) ||
            (uname && pIds.has(uname)) ||
            (uemail && pEmails.has(uemail)) ||
            (uar && pNamesLower.has(uar)) ||
            (uen && pNamesLower.has(uen)) ||
            (uname && pNamesLower.has(uname));

          return isHost || isParticipant;
        });

        // If attendee list is open (no explicit IDs matched), fall back to online team members
        const finalUsers =
          matchedUsers.length > 0 && (matchedUsers.length > 1 || pIds.size > 0 || pEmails.size > 0)
            ? matchedUsers
            : matchedUsers.length > 0
            ? Array.from(
                new Map(
                  [...matchedUsers, ...users.filter((u) => isUserOnlineServer(u.last_seen_at))].map(
                    (u) => [u.id, u]
                  )
                ).values()
              )
            : users.filter((u) => isUserOnlineServer(u.last_seen_at));

        const matchedNamesSet = new Set(
          finalUsers.flatMap((u) =>
            [u.name_ar, u.name_en, u.username]
              .map((v) => String(v || '').trim().toLowerCase())
              .filter(Boolean)
          )
        );
        const externalGuests = pNamesRaw.filter((n) => !matchedNamesSet.has(n.toLowerCase()));

        const participants: Office360MeetingParticipant[] = finalUsers.map((u) => ({
          id: u.id,
          username: u.username,
          name: u.name_ar || u.name_en || u.username,
          department: u.department,
          avatarSrc: getEmployeeAvatarSrc(u),
          isOnline: isUserOnlineServer(u.last_seen_at),
        }));

        activeMeeting = {
          id: String(activeCandidate.id || ''),
          title: String(activeCandidate.title || 'اجتماع فريق العمل'),
          host_name: String(activeCandidate.host_name || 'المضيف'),
          scheduled_at: String(activeCandidate.scheduled_at || activeCandidate.created_at || ''),
          status: String(activeCandidate.status || 'active'),
          participants,
          externalGuests,
        };
      }
    }

    return NextResponse.json(
      {
        success: true,
        currentUser: {
          id: actor.userId,
          username: actor.username,
          displayName: actor.displayName,
          role: actor.role,
          isAdmin: actor.isAdmin,
          department: actor.department,
          permissions: actor.permissions,
        },
        users,
        tasks,
        kpis,
        zahiAgent,
        activeMeeting,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    console.error('[GET /api/office-360] Error:', err);
    const message = err instanceof Error ? err.message : 'تعذر تحميل بيانات Zahi workplace';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

const PRIORITY_LABELS_AR: Record<Office360TaskPriority, string> = {
  high: 'عالي',
  medium: 'عادي',
  low: 'منخفض',
};

function escapeEmailHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function POST(req: NextRequest) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const actor = await resolveRequesterActor(supabaseAdmin);

    if (!actor.authenticated) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بإنشاء مهمة بدون تسجيل الدخول' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const title = String(body.title || '').trim();
    const description =
      typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : null;
    const assignedToUsername = String(body.assigned_to_username || '').trim();
    const priority = normalizeTaskPriority(body.priority);
    const rawDue = typeof body.due_date === 'string' ? toEnglishDigits(body.due_date).trim() : '';
    const dueDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDue) ? rawDue : null;

    if (!title) {
      return NextResponse.json(
        { success: false, error: 'يرجى إدخال عنوان المهمة.' },
        { status: 400 }
      );
    }
    if (!assignedToUsername) {
      return NextResponse.json(
        { success: false, error: 'يرجى تحديد الموظف أو القسم المسندة إليه المهمة.' },
        { status: 400 }
      );
    }

    const isDeptAssignment = isDepartmentTargetUsername(assignedToUsername);
    let canonicalAssigneeUsername = assignedToUsername;
    let canonicalAssigneeName = assignedToUsername;
    let targetDept: Office360DepartmentKey = 'operations';
    let resolvedDept: Office360DepartmentKey = 'operations';
    let targetUser: Record<string, unknown> | null = null;

    if (isDeptAssignment) {
      const parsedDept = getDepartmentFromTargetUsername(assignedToUsername);
      if (!parsedDept) {
        return NextResponse.json(
          { success: false, error: 'القسم المستهدف غير صالح.' },
          { status: 400 }
        );
      }
      canonicalAssigneeUsername = buildDepartmentTargetUsername(parsedDept);
      canonicalAssigneeName = getDepartmentLabelAr(parsedDept);
      targetDept = parsedDept;
      resolvedDept = parsedDept;

      if (!actor.isAdmin) {
        if (actor.department === 'operations' || actor.department !== parsedDept) {
          return NextResponse.json(
            {
              success: false,
              error: 'يمكنك إسناد المهام العامة ضمن قسمك فقط. الإسناد للأقسام الأخرى مخصص للإدارة.',
            },
            { status: 403 }
          );
        }
      }
    } else {
      // Look up target employee in app_users to verify identity, department, and email
      const escapedTarget = assignedToUsername.replace(/[%_\\]/g, '\\$&');
      const { data: fetchedTarget } = await supabaseAdmin
        .from('app_users')
        .select('id, username, name_ar, name_en, email, role, job_title, permissions')
        .ilike('username', escapedTarget)
        .maybeSingle();

      targetUser = (fetchedTarget as Record<string, unknown> | null) ?? null;

      canonicalAssigneeUsername = targetUser?.username
        ? String(targetUser.username)
        : assignedToUsername;
      canonicalAssigneeName =
        typeof body.assigned_to_name === 'string' && body.assigned_to_name.trim()
          ? body.assigned_to_name.trim()
          : String(targetUser?.name_ar || targetUser?.name_en || canonicalAssigneeUsername);

      targetDept = targetUser
        ? resolveUserDepartment(targetUser)
        : ((typeof body.department === 'string' && body.department.trim()
            ? body.department.trim().toLowerCase()
            : 'operations') as Office360DepartmentKey);

      resolvedDept =
        typeof body.department === 'string' &&
        ['projects', 'finance', 'warehouse', 'kitchen', 'operations'].includes(
          body.department.trim().toLowerCase()
        )
          ? (body.department.trim().toLowerCase() as Office360DepartmentKey)
          : targetDept;

      // Permission check: SUPERADMIN/ADMIN can assign to anyone; others only to their own desk/department
      if (!actor.isAdmin) {
        const isSelf =
          canonicalAssigneeUsername.toLowerCase() === actor.username.toLowerCase();
        const isSameDept =
          actor.department !== 'operations' &&
          targetDept === actor.department &&
          resolvedDept === actor.department;

        if (!isSelf && !isSameDept) {
          return NextResponse.json(
            {
              success: false,
              error:
                'يمكنك إسناد المهام ضمن مكتبك أو قسمك فقط. إسناد المهام للأقسام الأخرى مخصص للإدارة.',
            },
            { status: 403 }
          );
        }
      }
    }

    const { data: inserted, error: insertErr } = await supabaseAdmin
      .from('office_360_tasks')
      .insert({
        title,
        description,
        department: resolvedDept,
        assigned_to_username: canonicalAssigneeUsername,
        assigned_to_name: canonicalAssigneeName,
        created_by_username: actor.username,
        priority,
        status: 'pending',
        due_date: dueDate,
      })
      .select('*')
      .single();

    if (insertErr || !inserted) {
      return NextResponse.json(
        {
          success: false,
          error: `تعذر حفظ المهمة في قاعدة البيانات: ${insertErr?.message || 'خطأ غير معروف'}`,
        },
        { status: 500 }
      );
    }

    await logSystemAction({
      user_id: actor.userId,
      username: actor.username,
      employee_name: actor.displayName,
      module: 'office_360',
      action_type: 'create',
      entity_ref: String(inserted.id),
      summary_ar: isDeptAssignment
        ? `إسناد مهمة في Zahi workplace إلى ${canonicalAssigneeName} (القسم بالكامل): ${title}`
        : `إسناد مهمة في Zahi workplace إلى ${canonicalAssigneeName}: ${title}`,
      details: {
        task_id: inserted.id,
        title,
        department: resolvedDept,
        assigned_to_username: canonicalAssigneeUsername,
        assigned_to_name: canonicalAssigneeName,
        priority,
        due_date: dueDate,
        is_department_wide: isDeptAssignment,
      },
      source: 'web',
    });

    // Send automatic email notification (non-blocking; never prevents task creation)
    let emailSent = false;
    let emailRecipientsCount = 0;

    try {
      const recipientEmails: string[] = [];

      if (isDeptAssignment) {
        const { data: allUsersRows } = await supabaseAdmin
          .from('app_users')
          .select('id, username, name_ar, name_en, email, role, job_title, permissions');

        for (const u of (allUsersRows || []) as Array<Record<string, unknown>>) {
          if (resolveUserDepartment(u) === resolvedDept) {
            const em = typeof u.email === 'string' ? u.email.trim() : '';
            if (em) recipientEmails.push(em);
          }
        }
      } else {
        const directEmail =
          typeof targetUser?.email === 'string' ? targetUser.email.trim() : '';
        if (directEmail) {
          recipientEmails.push(directEmail);
        }
      }

      const uniqueEmails = Array.from(
        new Set(recipientEmails.filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)))
      );

      if (uniqueEmails.length > 0) {
        const deptLabel = getDepartmentLabelAr(resolvedDept);
        const priorityLabel = PRIORITY_LABELS_AR[priority] || priority;
        const deadlineText = dueDate ? toEnglishDigits(dueDate) : 'غير محدد';
        const assignedByText = toEnglishDigits(actor.displayName || actor.username);

        const configuredBase = (process.env.NEXTAUTH_URL || '').trim().replace(/\/+$/, '');
        let origin = configuredBase;
        if (!origin) {
          try {
            origin = new URL(req.url).origin;
          } catch {
            origin = '';
          }
        }
        const workplaceUrl = origin ? `${origin}/office-360` : '/office-360';

        const subject = `مهمة جديدة في Zahi workplace: ${toEnglishDigits(title)}`;

        const html = `
          <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; background:#071419; color:#ffffff; padding:24px; border-radius:16px; max-width:620px; margin:auto; border:1px solid #14b8a6;">
            <h2 style="color:#5eead4; margin-top:0; margin-bottom:8px;">مهمة جديدة في Zahi workplace</h2>
            <p style="color:#cbd5e1; font-size:14px; margin-top:0;">
              السلام عليكم ورحمة الله وبركاته، تم إسناد مهمة جديدة إلى <strong>${escapeEmailHtml(canonicalAssigneeName)}</strong>:
            </p>
            <div style="background:#0c222a; border:1px solid rgba(94,234,212,0.3); border-radius:12px; padding:16px; margin:16px 0;">
              <p style="margin:6px 0;"><strong>عنوان المهمة:</strong> ${escapeEmailHtml(toEnglishDigits(title))}</p>
              ${
                description
                  ? `<p style="margin:6px 0;"><strong>التفاصيل:</strong> ${escapeEmailHtml(toEnglishDigits(description))}</p>`
                  : ''
              }
              <p style="margin:6px 0;"><strong>القسم:</strong> ${escapeEmailHtml(deptLabel)}</p>
              <p style="margin:6px 0;"><strong>الأولوية:</strong> ${escapeEmailHtml(priorityLabel)}</p>
              <p style="margin:6px 0;"><strong>Deadline:</strong> <span dir="ltr" style="font-family: monospace;">${escapeEmailHtml(deadlineText)}</span></p>
              <p style="margin:6px 0;"><strong>أُسندت بواسطة:</strong> ${escapeEmailHtml(assignedByText)}</p>
            </div>
            <div style="text-align:center; margin:22px 0;">
              <a href="${escapeEmailHtml(workplaceUrl)}" style="display:inline-block; background:#0d9488; color:#ffffff; text-decoration:none; font-weight:bold; padding:12px 26px; border-radius:10px;">
                فتح المهمة في Zahi workplace
              </a>
            </div>
            <hr style="border:none; border-top:1px solid rgba(255,255,255,0.1); margin:18px 0;" />
            <p style="font-size:11px; color:#94a3b8; margin:0;">Zahi Control Tower — Zahi workplace</p>
          </div>
        `;

        const textLines = [
          'السلام عليكم ورحمة الله وبركاته،',
          '',
          `مهمة جديدة في Zahi workplace إلى: ${canonicalAssigneeName}`,
          `• العنوان: ${toEnglishDigits(title)}`,
          ...(description ? [`• التفاصيل: ${toEnglishDigits(description)}`] : []),
          `• القسم: ${deptLabel}`,
          `• الأولوية: ${priorityLabel}`,
          `• Deadline: ${deadlineText}`,
          `• أُسندت بواسطة: ${assignedByText}`,
          `• الرابط: ${workplaceUrl}`,
        ].join('\n');

        const emailRes = await sendHtmlEmail({
          to: uniqueEmails,
          subject,
          html,
          text: textLines,
        });
        emailSent = emailRes.ok;
        emailRecipientsCount = emailRes.recipientsCount;
      }
    } catch (emailErr) {
      console.warn('[POST /api/office-360] Email notification error:', emailErr);
      emailSent = false;
    }

    return NextResponse.json(
      {
        success: true,
        task: inserted,
        email_sent: emailSent,
        email_recipients_count: emailRecipientsCount,
        message: isDeptAssignment
          ? `تم إسناد المهمة إلى ${canonicalAssigneeName} (القسم بالكامل) بنجاح ✅`
          : `تم إسناد المهمة إلى ${canonicalAssigneeName} بنجاح ✅`,
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('[POST /api/office-360] Error:', err);
    const message = err instanceof Error ? err.message : 'تعذر إنشاء المهمة';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const supabaseAdmin = getSupabaseAdmin();
    const actor = await resolveRequesterActor(supabaseAdmin);

    if (!actor.authenticated) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بالتعديل بدون تسجيل الدخول' },
        { status: 401 }
      );
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const taskId = String(body.id || '').trim();
    if (!taskId) {
      return NextResponse.json(
        { success: false, error: 'معرف المهمة (id) مطلوب.' },
        { status: 400 }
      );
    }

    const { data: existingTask, error: fetchErr } = await supabaseAdmin
      .from('office_360_tasks')
      .select('*')
      .eq('id', taskId)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json(
        { success: false, error: `تعذر جلب المهمة: ${fetchErr.message}` },
        { status: 500 }
      );
    }
    if (!existingTask) {
      return NextResponse.json(
        { success: false, error: 'المهمة غير موجودة أو تم حذفها مسبقاً.' },
        { status: 404 }
      );
    }

    // Delete action: ADMIN / SUPERADMIN only
    const isDeleteRequest = body.action === 'delete' || body.delete === true;
    if (isDeleteRequest) {
      if (!actor.isAdmin) {
        return NextResponse.json(
          { success: false, error: 'حذف المهام متاح فقط لصلاحية الأدمن / السوبر أدمن.' },
          { status: 403 }
        );
      }

      const { error: delErr } = await supabaseAdmin
        .from('office_360_tasks')
        .delete()
        .eq('id', taskId);

      if (delErr) {
        return NextResponse.json(
          { success: false, error: `تعذر حذف المهمة: ${delErr.message}` },
          { status: 500 }
        );
      }

      await logSystemAction({
        user_id: actor.userId,
        username: actor.username,
        employee_name: actor.displayName,
        module: 'office_360',
        action_type: 'delete',
        entity_ref: taskId,
        summary_ar: `حذف مهمة في Zahi workplace: ${String(existingTask.title || '')}`,
        details: {
          task_id: taskId,
          assigned_to_username: existingTask.assigned_to_username,
          department: existingTask.department,
        },
        source: 'web',
      });

      return NextResponse.json(
        { success: true, deletedId: taskId, message: 'تم حذف المهمة بنجاح.' },
        { status: 200 }
      );
    }

    // Status update permission check:
    // - ADMIN / SUPERADMIN can update any task
    // - Assigned user can update their personal tasks
    // - Any member of the target department can update department-wide (`DEPT:<dept>`) tasks
    const assignedUsernameRaw = String(existingTask.assigned_to_username || '').trim();
    const isDeptTask = isDepartmentTargetUsername(assignedUsernameRaw);
    const taskDeptKey = getDepartmentFromTargetUsername(assignedUsernameRaw);
    const isDirectAssignee = assignedUsernameRaw.toLowerCase() === actor.username.toLowerCase();
    const isDeptMember = Boolean(isDeptTask && taskDeptKey && actor.department === taskDeptKey);

    if (!actor.isAdmin && !isDirectAssignee && !isDeptMember) {
      return NextResponse.json(
        { success: false, error: 'يمكنك تحديث حالة المهام المسندة إليك أو إلى قسمك فقط.' },
        { status: 403 }
      );
    }

    const nextStatus = normalizeTaskStatus(body.status ?? existingTask.status);
    const updatePayload: Record<string, unknown> = {
      status: nextStatus,
      completed_at: nextStatus === 'completed' ? new Date().toISOString() : null,
    };

    if (body.priority !== undefined) {
      updatePayload.priority = normalizeTaskPriority(body.priority);
    }

    const { data: updated, error: updErr } = await supabaseAdmin
      .from('office_360_tasks')
      .update(updatePayload)
      .eq('id', taskId)
      .select('*')
      .single();

    if (updErr || !updated) {
      return NextResponse.json(
        { success: false, error: `تعذر تحديث حالة المهمة: ${updErr?.message || 'خطأ غير معروف'}` },
        { status: 500 }
      );
    }

    if (nextStatus === 'completed' || nextStatus !== existingTask.status) {
      await logSystemAction({
        user_id: actor.userId,
        username: actor.username,
        employee_name: actor.displayName,
        module: 'office_360',
        action_type: 'update',
        entity_ref: taskId,
        summary_ar:
          nextStatus === 'completed'
            ? `إنجاز مهمة في Zahi workplace: ${String(existingTask.title || '')}`
            : nextStatus === 'in_progress'
            ? `بدء تنفيذ مهمة في Zahi workplace: ${String(existingTask.title || '')}`
            : `تحديث حالة مهمة في Zahi workplace: ${String(existingTask.title || '')}`,
        details: {
          task_id: taskId,
          previous_status: existingTask.status,
          new_status: nextStatus,
          assigned_to_username: existingTask.assigned_to_username,
          department: existingTask.department,
        },
        source: 'web',
      });
    }

    return NextResponse.json(
      {
        success: true,
        task: updated,
        message:
          nextStatus === 'completed'
            ? 'تم تحديد المهمة كمنجزة بنجاح ✅'
            : nextStatus === 'in_progress'
            ? 'تم بدء تنفيذ المهمة.'
            : 'تم تحديث حالة المهمة.',
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    console.error('[PATCH /api/office-360] Error:', err);
    const message = err instanceof Error ? err.message : 'تعذر تحديث المهمة';
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
