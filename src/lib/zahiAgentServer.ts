import OpenAI from 'openai';
import bcrypt from 'bcryptjs';
import { getServerSession } from 'next-auth/next';
import { revalidatePath } from 'next/cache';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  ALL_MODULE_PERMISSION_KEYS,
  isAdminRole,
  normalizePermissions,
  toLegacyAllowedSections,
  type ModulePermissionKey,
} from '@/lib/permissions';
import { logSystemAction } from '@/lib/auditLog';
import { isMissingColumnSupabaseError, toEnglishDigits } from '@/lib/telegramLinking';
import { OFFICE_360_DEPARTMENTS, resolveUserDepartment } from '@/lib/office360';
import { CARTON_SIZES } from '@/constants/inventoryCodes';
import {
  isZahiAgentReadOnly,
  normalizeAutonomyLevel,
  sanitizePendingActionForClient,
  ZAHI_AGENT_READ_ONLY_MESSAGE,
  type AgentImageAttachment,
  type PendingActionRecord,
  type UnifiedAgentMessage,
  type ZahiAgentSettingsRecord,
} from '@/lib/zahiAgentTypes';
import {
  compareItemCodesNumeric,
  formatItemizedConsumptionMarkdown,
  getItemizedConsumptionForDate,
  getItemizedConsumptionForDates,
  type DateConsumptionBundle,
  type ItemizedConsumptionEntry,
} from '@/lib/consumptionEngine';
import {
  detectAdminCorrectionIntent,
  extractConciseRuleFallback,
  extractRequestedConsumptionDatesWithMeta,
  formatRiyadhTimestamp,
  getRiyadhDateContext,
  isRefreshOrRequeryPrompt,
  loadAgentSopsAndLessons,
  saveAdminLearnedLesson,
  shouldAllowActionParser,
  type AgentLessonRecord,
  type AgentSopRecord,
  type RiyadhDateContext,
} from '@/lib/zahiAgentLearning';

export {
  getItemizedConsumptionForDate,
  getItemizedConsumptionForDates,
  type DateConsumptionBundle,
  type ItemizedConsumptionEntry,
} from '@/lib/consumptionEngine';
export {
  detectAdminCorrectionIntent,
  extractConciseRuleFallback,
  getRiyadhDateContext,
  isRefreshOrRequeryPrompt,
  loadAgentSopsAndLessons,
  saveAdminLearnedLesson,
  shouldAllowActionParser,
  type AgentLessonRecord,
  type AgentSopRecord,
  type RiyadhDateContext,
} from '@/lib/zahiAgentLearning';

export interface AuthenticatedAgentUser {
  id: string;
  username: string;
  displayName: string;
  jobTitle: string | null;
  email: string | null;
  role: string;
  isAdmin: boolean;
  permissions: ModulePermissionKey[];
  telegramChatId: number | null;
}

export interface StaffDirectoryEntry {
  id: string;
  username: string;
  name_ar: string;
  job_title: string;
  department_ar: string;
  role: string;
  is_admin: boolean;
  permissions: ModulePermissionKey[];
  email: string | null;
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

type CanonicalNewUserRole = 'admin' | 'SUPERADMIN' | 'FINANCE' | 'inventory' | 'STAFF';

function normalizeNewUserRoleAndPermissions(
  rawRole: unknown,
  rawPermissions: unknown
): {
  role: CanonicalNewUserRole;
  permissions: ModulePermissionKey[];
  jobTitleAr: string;
} {
  const r = toEnglishDigits(String(rawRole || '').trim()).toLowerCase();
  let role: CanonicalNewUserRole = 'STAFF';
  let jobTitleAr = 'فريق التشغيل';
  let defaultPermissions: ModulePermissionKey[] = ['inventory', 'meet'];

  if (r === 'superadmin' || r.includes('سوبر')) {
    role = 'SUPERADMIN';
    jobTitleAr = 'مدير النظام العام';
    defaultPermissions = [...ALL_MODULE_PERMISSION_KEYS];
  } else if (
    r === 'admin' ||
    r === 'مدير' ||
    r === 'ادمن' ||
    r === 'أدمن' ||
    r.includes('مدير النظام') ||
    r.includes('المدير')
  ) {
    role = 'admin';
    jobTitleAr = 'مدير النظام';
    defaultPermissions = [...ALL_MODULE_PERMISSION_KEYS];
  } else if (r === 'finance' || r.includes('مالي') || r.includes('محاسب')) {
    role = 'FINANCE';
    jobTitleAr = 'قسم المالية';
    defaultPermissions = ['suppliers', 'inventory', 'meet'];
  } else if (
    r === 'inventory' ||
    r === 'warehouse' ||
    r.includes('مستودع') ||
    r.includes('مخزون') ||
    r.includes('مخزن')
  ) {
    role = 'inventory';
    jobTitleAr = 'مسؤول المستودع والمخزون';
    defaultPermissions = ['inventory', 'operations', 'meet'];
  }

  const parsedExplicit = Array.isArray(rawPermissions)
    ? normalizePermissions(rawPermissions, null)
    : [];
  const permissions =
    parsedExplicit.length > 0 ? parsedExplicit : defaultPermissions;

  return { role, permissions, jobTitleAr };
}

function maskPasswordInText(text: string, rawPassword: string): string {
  const cleanPass = String(rawPassword || '').trim();
  if (!cleanPass || cleanPass.length < 3) return text;
  return text.split(cleanPass).join('••••••');
}

function isCreateUserActionType(actionType: unknown): boolean {
  const t = String(actionType || '').trim().toLowerCase();
  return (
    t === 'create_user' ||
    t === 'add_user' ||
    t === 'user_create' ||
    t.includes('create_user') ||
    t.includes('add_user')
  );
}

function extractMissingColName(message: string): string | null {
  const m1 = message.match(/column\s+(?:\w+\.)?(\w+)\s+does not exist/i);
  if (m1?.[1]) return m1[1];
  const m2 = message.match(/Could not find the '(\w+)' column/i);
  if (m2?.[1]) return m2[1];
  return null;
}

function inferArabicJobTitle(row: Record<string, unknown>, isAdmin: boolean): string {
  const existing = String(row.job_title || '').trim();
  if (existing) return existing;
  const uname = String(row.username || '').trim().toLowerCase();
  const nameAr = String(row.name_ar || '').trim();
  if (uname === 'abdullatif' || nameAr.includes('عبداللطيف') || nameAr.includes('عبد اللطيف')) {
    return 'مدير النظام (System Administrator)';
  }
  if (uname === 'noran' || nameAr.includes('نوران')) {
    return 'المدير العام (General Manager)';
  }
  if (uname === 'ayman' || nameAr.includes('أيمن')) {
    return 'مسؤول المستودع والمخزون';
  }
  if (uname === 'kitchen' || nameAr.includes('نور')) {
    return 'مدير المطبخ والإنتاج';
  }
  const dept = resolveUserDepartment({
    username: row.username,
    name_ar: row.name_ar,
    name_en: row.name_en,
    role: row.role,
    job_title: row.job_title,
  });
  const deptMeta = OFFICE_360_DEPARTMENTS.find((d) => d.key === dept);
  if (deptMeta) return deptMeta.titleAr;
  return isAdmin ? 'إدارة النظام' : 'فريق التشغيل';
}

function getDepartmentArabicLabel(row: Record<string, unknown>): string {
  const deptKey = resolveUserDepartment({
    username: row.username,
    name_ar: row.name_ar,
    name_en: row.name_en,
    role: row.role,
    job_title: row.job_title,
  });
  const found = OFFICE_360_DEPARTMENTS.find((d) => d.key === deptKey);
  return found ? found.titleAr : 'فريق التشغيل';
}

function mapUserRowToAgentUser(
  userRow: Record<string, unknown>,
  fallback?: { role?: unknown; permissions?: unknown; allowed_sections?: unknown; username?: unknown }
): AuthenticatedAgentUser {
  const role = String(userRow.role || fallback?.role || 'STAFF').trim();
  const isAdmin = isAdminRole(role);
  const permissions = normalizePermissions(
    userRow.permissions ?? fallback?.permissions,
    userRow.allowed_sections ?? fallback?.allowed_sections
  );

  const rawChatId = userRow.telegram_chat_id;
  const parsedChatId =
    rawChatId !== null && rawChatId !== undefined && String(rawChatId).trim() !== ''
      ? Number(toEnglishDigits(String(rawChatId)))
      : null;

  const displayName = String(
    userRow.name_ar || userRow.name_en || userRow.username || fallback?.username || 'مستخدم'
  ).trim();

  return {
    id: String(userRow.id),
    username: String(userRow.username || ''),
    displayName,
    jobTitle: inferArabicJobTitle(userRow, isAdmin),
    email: typeof userRow.email === 'string' && userRow.email.trim() ? userRow.email.trim() : null,
    role,
    isAdmin,
    permissions,
    telegramChatId: parsedChatId && Number.isFinite(parsedChatId) ? parsedChatId : null,
  };
}

async function fetchAgentUserRowByFilter(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  filter: { id?: string; username?: string; telegramChatId?: number }
): Promise<Record<string, unknown> | null> {
  let optional = ['permissions', 'allowed_sections', 'telegram_chat_id', 'job_title', 'email'];
  const base = ['id', 'username', 'role', 'name_ar', 'name_en'];

  for (let i = 0; i < 7; i++) {
    const selectCols = [...base, ...optional].filter((v, idx, a) => a.indexOf(v) === idx);
    let q = supabaseAdmin.from('app_users').select(selectCols.join(', '));
    if (filter.id) {
      q = q.eq('id', filter.id);
    } else if (filter.username) {
      q = q.ilike('username', filter.username);
    } else if (filter.telegramChatId !== undefined) {
      q = q.eq('telegram_chat_id', filter.telegramChatId);
    } else {
      return null;
    }

    const { data, error } = await q.maybeSingle();
    if (!error) {
      return (data as unknown as Record<string, unknown>) || null;
    }
    if (isMissingColumnSupabaseError(error)) {
      optional = optional.filter((c) => !(error.message || '').includes(c));
      if (optional.length === 0) break;
      continue;
    }
    break;
  }
  return null;
}

export async function getAuthenticatedAgentUser(): Promise<AuthenticatedAgentUser | null> {
  const session = await getServerSession(authOptions).catch(() => null);
  if (!session?.user || (!session.user.id && !session.user.username)) {
    return null;
  }

  const supabaseAdmin = getSupabaseAdmin();
  const userRow = await fetchAgentUserRowByFilter(supabaseAdmin, {
    id: session.user.id ? String(session.user.id) : undefined,
    username:
      !session.user.id && session.user.username
        ? String(session.user.username).trim()
        : undefined,
  });

  if (!userRow) return null;
  return mapUserRowToAgentUser(userRow, session.user);
}

export async function getAgentUserByTelegramChatId(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  chatId: number,
  telegramUsername?: string | null
): Promise<AuthenticatedAgentUser | null> {
  if (!Number.isFinite(chatId) || chatId <= 0) return null;
  let userRow = await fetchAgentUserRowByFilter(supabaseAdmin, { telegramChatId: chatId });
  if (!userRow) {
    // Fallback string match in case column is text in some environments
    const { data } = await supabaseAdmin
      .from('app_users')
      .select('id, username, role, name_ar, name_en, permissions, allowed_sections, telegram_chat_id, job_title, email')
      .eq('telegram_chat_id', String(chatId))
      .maybeSingle()
      .then(
        (r) => r,
        () => ({ data: null })
      );
    userRow = (data as unknown as Record<string, unknown>) || null;
  }
  if (!userRow && telegramUsername && telegramUsername.trim()) {
    // Compatibility fallback for existing users linked via telegram_username
    const cleanHandle = telegramUsername.replace(/^@+/, '').trim();
    if (cleanHandle) {
      const { data } = await supabaseAdmin
        .from('app_users')
        .select('id, username, role, name_ar, name_en, permissions, allowed_sections, telegram_chat_id, telegram_username, job_title, email')
        .ilike('telegram_username', cleanHandle)
        .maybeSingle()
        .then(
          (r) => r,
          () => ({ data: null })
        );
      userRow = (data as unknown as Record<string, unknown>) || null;
    }
  }
  if (!userRow) return null;
  return mapUserRowToAgentUser(userRow);
}

export async function loadStaffDirectoryContext(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>
): Promise<StaffDirectoryEntry[]> {
  let optional = ['job_title', 'permissions', 'allowed_sections', 'email'];
  const base = ['id', 'username', 'role', 'name_ar', 'name_en'];

  for (let i = 0; i < 6; i++) {
    const selectCols = [...base, ...optional].filter((v, idx, a) => a.indexOf(v) === idx);
    const { data, error } = await supabaseAdmin
      .from('app_users')
      .select(selectCols.join(', '))
      .order('username', { ascending: true });

    if (!error) {
      return ((data || []) as unknown as Array<Record<string, unknown>>).map((row) => {
        const role = String(row.role || 'STAFF').trim();
        const isAdmin = isAdminRole(role);
        const permissions = normalizePermissions(row.permissions, row.allowed_sections);
        return {
          id: String(row.id || ''),
          username: String(row.username || ''),
          name_ar: String(row.name_ar || row.name_en || row.username || '').trim(),
          job_title: inferArabicJobTitle(row, isAdmin),
          department_ar: getDepartmentArabicLabel(row),
          role,
          is_admin: isAdmin,
          permissions,
          email: typeof row.email === 'string' && row.email.trim() ? row.email.trim() : null,
        };
      });
    }

    if (isMissingColumnSupabaseError(error)) {
      optional = optional.filter((c) => !(error.message || '').includes(c));
      if (optional.length === 0) break;
      continue;
    }
    break;
  }
  return [];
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

function isSmallTalkGreeting(prompt: string): boolean {
  const clean = toEnglishDigits(String(prompt || '')).trim();
  if (!clean || clean.length > 60) return false;
  // Never treat as small talk if it contains operational/domain keywords or dates
  if (
    /\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{1,2}|\bp\d{1,2}\b|مخزون|نواقص|استهلاك|خصم|مورد|دفع|سداد|أمر|امر|شراء|فاتورة|إيصال|ايصال|مستخدم|موظف|مهمة|تحديث|شيك|فحص|تقرير|مطبخ|تكرار|كرتون|حبة|رصيد|stock|inventory|supplier|payment|po\b/i.test(
      clean
    )
  ) {
    return false;
  }
  return /^(?:السلام\s+عليكم(?:\s+ورحمة\s+الله(?:\s+وبركاته)?)?|سلام(?:\s+عليكم)?|مرحبا+|مرحباً|اهلا+|أهلا+|أهلاً|هلا(?:\s+والله)?|يا\s*هلا|حياك(?:\s+الله)?|صباح\s+الخير|مساء\s+الخير|كيفك|كيف\s+الحال|شلونك|أخبارك|اخبارك|وش\s+الأخبار|شكرا+|شكراً|مشكور|يعطيك\s+العافية|الله\s+يعطيك\s+العافية|تمام|طيب|اوكي|أوكي|أبشر|ابشر|يسلمو|تسلم|hi|hello|hey|thanks|thank\s+you|ok|okay|test)[\s!?.،؟👋🙏]*$/i.test(
    clean
  );
}

function classifyPromptDataIntents(prompt: string, hasExplicitDates: boolean) {
  const clean = toEnglishDigits(String(prompt || '')).trim();
  const needsRefresh = isRefreshOrRequeryPrompt(clean);
  const needsStaff =
    needsRefresh ||
    /موظف|فريق|مستخدم|صلاحي|أدمن|ادمن|مدير|مهمة|مهام|تواصل|تعيين|user|staff|admin|role|task/i.test(
      clean
    );
  const needsConsumption =
    hasExplicitDates ||
    needsRefresh ||
    /استهلاك|خصم|تغليف|تكرار|boq|packaging|وجب|طلب|اليوم|أمس|امس|غدا|غداً|بكرة|بكره|ديسمبر|نوفمبر|يناير|فبراير|مارس|تقرير|تشغيل|مطبخ/i.test(
      clean
    );
  const needsInventory =
    needsConsumption ||
    needsRefresh ||
    /مخزون|مخزن|مستودع|نواقص|نقص|صنف|أصناف|اصناف|كرتون|حبة|حبات|كمية|رصيد|تحويل|نقل|جرد|تعديل|\bp\d{1,2}\b|stock|inventory|reorder/i.test(
      clean
    );
  const needsSuppliers =
    needsRefresh ||
    /مورد|موردين|مشتريات|أمر\s*شراء|امر\s*شراء|أوامر|اوامر|دفع|دفعة|دفعات|سداد|مستحق|مستحقات|مالي|مالية|فاتورة|فواتير|إيصال|ايصال|عربون|آجل|اجل|حوالة|تحويل\s*بنكي|supplier|\bpo\b|payment|invoice/i.test(
      clean
    );

  // If prompt is empty (e.g. image only) or general non-greeting question, load lightweight summaries without heavy Techrar scans
  const isGeneralQuery = !needsInventory && !needsSuppliers && !needsStaff;

  return {
    needsRefresh,
    needsStaff,
    needsConsumption,
    needsInventory: needsInventory || isGeneralQuery,
    needsSuppliers: needsSuppliers || isGeneralQuery,
    isGeneralQuery,
  };
}

export async function buildRbacLiveContext(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  user: AuthenticatedAgentUser,
  userPrompt = '',
  recentDateFallbackPrompt = ''
) {
  const canInventory = user.isAdmin || user.permissions.includes('inventory');
  const canSuppliers = user.isAdmin || user.permissions.includes('suppliers');
  const restrictedSections: string[] = [];
  if (!canInventory) restrictedSections.push('inventory');
  if (!canSuppliers) restrictedSections.push('suppliers');

  const riyadhCtx = getRiyadhDateContext();

  const context: Record<string, unknown> = {
    time_and_schedule: {
      timezone: 'Asia/Riyadh',
      today_riyadh: riyadhCtx.todayRiyadh,
      yesterday_riyadh: riyadhCtx.yesterdayRiyadh,
      tomorrow_riyadh: riyadhCtx.tomorrowRiyadh,
      operational_t_plus_2_date: riyadhCtx.operationalTargetDate,
      current_time_riyadh: riyadhCtx.currentTimeRiyadh,
      fresh_snapshot_timestamp_ksa: formatRiyadhTimestamp(new Date().toISOString()),
      day_name_ar: riyadhCtx.dayNameAr,
      t_plus_2_day_name_ar: riyadhCtx.tPlus2DayNameAr,
      is_wednesday_off_day: riyadhCtx.isWednesday,
      morning_deduction_time_ksa: '10:30',
      has_morning_deduction_window_passed: riyadhCtx.hasMorningDeductionWindowPassed,
    },
    user: {
      name_ar: user.displayName,
      username: user.username,
      job_title: user.jobTitle,
      email: user.email,
      role: user.role,
      is_admin: user.isAdmin,
      allowed_sections: user.isAdmin ? ['all'] : user.permissions,
      restricted_sections: restrictedSections,
    },
  };

  // Fast-path for greetings & small talk: zero heavy DB queries
  if (isSmallTalkGreeting(userPrompt)) {
    return context;
  }

  const directDateMeta = extractRequestedConsumptionDatesWithMeta(userPrompt, riyadhCtx);
  const intents = classifyPromptDataIntents(
    userPrompt,
    directDateMeta.explicitDates.length > 0
  );

  if (intents.needsStaff) {
    context.staff_directory = await loadStaffDirectoryContext(supabaseAdmin);
  }

  if (canInventory && intents.needsInventory) {
    // Fetch inventory_items ONCE (never duplicated in consumptionEngine)
    const { data: items } = await supabaseAdmin
      .from('inventory_items')
      .select(
        'item_code, item_name_ar, item_name_en, current_stock, main_stock, production_stock, reorder_level, cost_per_unit, category_ar, units_per_carton, is_admin_only'
      )
      .order('item_code', { ascending: true });

    const rawItems = Array.isArray(items) ? items : [];
    const hiddenAdminCodes = new Set(
      rawItems
        .filter((it) => it.is_admin_only === true)
        .map((it) => String(it.item_code || '').trim().toUpperCase())
        .filter(Boolean)
    );
    const activeItems = rawItems.filter((it) => it.is_admin_only !== true);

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

    let recentLogs: Array<Record<string, unknown>> = [];
    let consumptionAnalytics: Record<string, unknown> | undefined;

    if (intents.needsConsumption) {
      const combinedDatePrompt =
        directDateMeta.explicitDates.length > 0 || !recentDateFallbackPrompt
          ? userPrompt
          : `${userPrompt}\n${recentDateFallbackPrompt}`;
      const combinedDateMeta = extractRequestedConsumptionDatesWithMeta(
        combinedDatePrompt,
        riyadhCtx
      );
      const explicitDateSet = new Set(combinedDateMeta.explicitDates);

      const prioritizedDates: string[] = [];
      const pushUniqueDate = (d: string) => {
        if (d && !prioritizedDates.includes(d)) prioritizedDates.push(d);
      };
      for (const d of combinedDateMeta.explicitDates) pushUniqueDate(d);
      pushUniqueDate(riyadhCtx.todayRiyadh);
      pushUniqueDate(riyadhCtx.yesterdayRiyadh);
      pushUniqueDate(riyadhCtx.operationalTargetDate);
      for (const d of combinedDateMeta.allDates) pushUniqueDate(d);

      const requestedDates = prioritizedDates.slice(0, 6);

      const [
        { data: logs },
        { data: recentHistRows },
        { data: deductionLogs },
        itemizedBundlesMap,
      ] = await Promise.all([
        supabaseAdmin
          .from('manual_adjustments_log')
          .select('id, item_code, adjustment_type, quantity, reason, notes, employee_name, created_at')
          .order('created_at', { ascending: false })
          .limit(12),
        supabaseAdmin
          .from('inventory_consumption_history')
          .select('item_code, target_date, balance_before, quantity_consumed, balance_after, created_at')
          .order('target_date', { ascending: false })
          .limit(120),
        supabaseAdmin
          .from('daily_deduction_logs')
          .select('target_date, status, executed_at, executed_by_system')
          .order('target_date', { ascending: false })
          .limit(10),
        getItemizedConsumptionForDates(requestedDates, user.isAdmin, supabaseAdmin, {
          inventoryItems: rawItems as Array<Record<string, unknown>>,
        }),
      ]);

      recentLogs = (Array.isArray(logs) ? logs : []).filter(
        (log) =>
          user.isAdmin ||
          !hiddenAdminCodes.has(String(log.item_code || '').trim().toUpperCase())
      );

      const formattedDeductionRuns = (Array.isArray(deductionLogs) ? deductionLogs : []).map((d) => ({
        target_date: String(d.target_date || '').slice(0, 10),
        status: String(d.status || ''),
        executed_at_riyadh: formatRiyadhTimestamp(
          typeof d.executed_at === 'string' ? d.executed_at : null
        ),
        executed_by_system: Boolean(d.executed_by_system),
      }));

      const ranTodayRun =
        formattedDeductionRuns.find(
          (d) => d.executed_at_riyadh && d.executed_at_riyadh.startsWith(riyadhCtx.todayRiyadh)
        ) || null;

      const requestedDatesSummary = requestedDates.map((dateStr) => {
        const bundle = itemizedBundlesMap.get(dateStr) || {
          target_date: dateStr,
          total_units_consumed: 0,
          has_records: false,
          packaging_orders_count: 0,
          boq_total_meals: 0,
          primary_source: 'لا توجد بيانات' as const,
          items: [],
        };

        let clarificationAr = '';
        if (bundle.total_units_consumed === 0) {
          clarificationAr = `لا توجد طلبات أو استهلاك مسجل ليوم ${dateStr} (الكمية 0).`;
        } else if (bundle.primary_source === 'حساب مباشر من فواتير تكرار') {
          clarificationAr = `تم الحساب حياً مباشرة من تقارير تكرار (techrar_packaging_report + techrar_boq + bom_packaging) لتاريخ target_date=${dateStr} لأن سجل الخصم اليومي المجدول لم يُدرج بعد.`;
        } else if (dateStr === riyadhCtx.todayRiyadh && ranTodayRun) {
          clarificationAr = `سجل ${dateStr} من سجل الخصم المجدول، بينما تشغيل الخصم الصباحي اليوم كان لتاريخ T+2 (${ranTodayRun.target_date}).`;
        }

        const itemsFormatted = bundle.items.map((it) => ({
          item_code: it.item_code,
          item_name_ar: it.item_name_ar,
          consumed_quantity: it.consumed_quantity,
          quantity_consumed: it.consumed_quantity,
          current_stock: it.current_stock,
          main_stock: it.main_stock,
          production_stock: it.production_stock,
          data_source: it.data_source,
        }));

        return {
          target_date: dateStr,
          is_explicitly_requested: explicitDateSet.has(dateStr),
          is_today_riyadh: dateStr === riyadhCtx.todayRiyadh,
          is_yesterday_riyadh: dateStr === riyadhCtx.yesterdayRiyadh,
          is_operational_t_plus_2: dateStr === riyadhCtx.operationalTargetDate,
          has_records: bundle.has_records,
          data_source: bundle.primary_source,
          source_label_ar: bundle.primary_source,
          packaging_orders_count: bundle.packaging_orders_count,
          boq_total_meals: bundle.boq_total_meals,
          total_units_consumed: bundle.total_units_consumed,
          items: itemsFormatted,
          ...(clarificationAr ? { clarification_ar: clarificationAr } : {}),
        };
      });

      const markdownDateSet = new Set<string>();
      const markdownBundles: Array<{ bundle: DateConsumptionBundle; label?: string }> = [];
      const addMarkdownDate = (dateStr: string, label?: string) => {
        if (!dateStr || markdownDateSet.has(dateStr)) return;
        const bundle = itemizedBundlesMap.get(dateStr);
        if (bundle) {
          markdownDateSet.add(dateStr);
          markdownBundles.push({ bundle, label });
        }
      };
      for (const d of combinedDateMeta.explicitDates) {
        addMarkdownDate(d, 'تاريخ مطلوب في الرسالة');
      }
      addMarkdownDate(riyadhCtx.todayRiyadh);
      addMarkdownDate(riyadhCtx.yesterdayRiyadh);
      addMarkdownDate(riyadhCtx.operationalTargetDate);

      const itemizedConsumptionMarkdown = formatItemizedConsumptionMarkdown(
        markdownBundles,
        riyadhCtx
      );

      const recentDatesTotalsMap = new Map<
        string,
        { target_date: string; total_units_consumed: number; item_count: number; data_source: string }
      >();
      const recentHistGrouped = new Map<string, number>();
      const recentHistItems = new Map<string, Set<string>>();
      for (const row of Array.isArray(recentHistRows) ? recentHistRows : []) {
        const code = String(row.item_code || '').trim().toUpperCase();
        const td = String(row.target_date || '').trim().slice(0, 10);
        if (!code || !td || hiddenAdminCodes.has(code)) continue;
        recentHistGrouped.set(td, (recentHistGrouped.get(td) || 0) + (Number(row.quantity_consumed ?? 0) || 0));
        const set = recentHistItems.get(td) || new Set<string>();
        set.add(code);
        recentHistItems.set(td, set);
      }
      for (const [td, total] of recentHistGrouped.entries()) {
        recentDatesTotalsMap.set(td, {
          target_date: td,
          total_units_consumed: Math.round(total),
          item_count: recentHistItems.get(td)?.size || 0,
          data_source: 'سجل الخصم المجدول',
        });
      }
      for (const reqDateEntry of requestedDatesSummary) {
        if (reqDateEntry.has_records && !recentDatesTotalsMap.has(reqDateEntry.target_date)) {
          recentDatesTotalsMap.set(reqDateEntry.target_date, {
            target_date: reqDateEntry.target_date,
            total_units_consumed: reqDateEntry.total_units_consumed,
            item_count: reqDateEntry.items.length,
            data_source: reqDateEntry.data_source,
          });
        }
      }
      const recentDatesTotals = Array.from(recentDatesTotalsMap.values())
        .sort((a, b) => b.target_date.localeCompare(a.target_date))
        .slice(0, 7);

      consumptionAnalytics = {
        riyadh_today: riyadhCtx.todayRiyadh,
        riyadh_yesterday: riyadhCtx.yesterdayRiyadh,
        operational_t_plus_2_date: riyadhCtx.operationalTargetDate,
        latest_deduction_run: formattedDeductionRuns[0] || null,
        ran_today_morning_deduction_for: ranTodayRun?.target_date || null,
        itemized_consumption_markdown: itemizedConsumptionMarkdown,
        requested_dates_consumption: requestedDatesSummary,
        recent_dates_totals: recentDatesTotals,
      };
    }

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
        main_stock: Number(it.main_stock ?? 0),
        production_stock: Number(it.production_stock ?? 0),
        reorder_level: Number(it.reorder_level ?? 0),
        cost_per_unit: Number(it.cost_per_unit ?? 0),
      })),
      ...(consumptionAnalytics ? { consumption_analytics: consumptionAnalytics } : {}),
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
      ...(recentLogs.length > 0 ? { recent_manual_adjustments: recentLogs } : {}),
    };
  }

  if (canSuppliers && intents.needsSuppliers) {
    const [
      { data: suppliers },
      { data: supplierItems },
      { data: pos },
      { data: openPayments },
      { data: recentPayments },
    ] = await Promise.all([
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
        .limit(40),
      supabaseAdmin
        .from('po_payments')
        .select('id, po_number, supplier_id, title, amount, due_date, status, paid_at, created_at, notes')
        .neq('status', 'paid')
        .order('due_date', { ascending: true }),
      supabaseAdmin
        .from('po_payments')
        .select('id, po_number, supplier_id, title, amount, due_date, status, paid_at, created_at, notes')
        .order('created_at', { ascending: false })
        .limit(20),
    ]);

    const seenPayIds = new Set<string>();
    const payments: Array<Record<string, unknown>> = [];
    for (const row of [...(openPayments || []), ...(recentPayments || [])]) {
      const id = String(row.id || '');
      if (id && !seenPayIds.has(id)) {
        seenPayIds.add(id);
        payments.push(row as Record<string, unknown>);
      }
    }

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
      pending_action: sanitizePendingActionForClient(linkedAction),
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
  if (isCreateUserActionType(actionType)) {
    return user.isAdmin;
  }
  if (user.isAdmin) return true;
  const lower = actionType.toLowerCase();
  if (lower.includes('visibility') || lower.includes('admin_only')) {
    return false;
  }
  if (lower.includes('task') || lower.includes('office')) {
    return true;
  }
  if (
    lower.includes('stock') ||
    lower.includes('adjust') ||
    lower.includes('inventory') ||
    lower.includes('transfer')
  ) {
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
  executor: AuthenticatedAgentUser
): Promise<{ success: boolean; message: string } | null> {
  const t = String(action.action_type || '').toLowerCase();
  const payload = (action.payload || {}) as Record<string, unknown>;
  const executorName = executor.displayName;
  const isAdmin = executor.isAdmin;

  if (isCreateUserActionType(t)) {
    if (!isAdmin) {
      return {
        success: false,
        message: 'إنشاء حسابات مستخدمين جدد مقتصر على الإدارة (ADMIN / SUPERADMIN) فقط.',
      };
    }

    const cleanUsername = toEnglishDigits(
      String(payload.username || '').trim().replace(/^@+/, '').replace(/\s+/g, '')
    );
    if (!cleanUsername || cleanUsername.length < 2) {
      return { success: false, message: 'اسم المستخدم غير صالح أو مفقود.' };
    }

    const rawPasswordHash = String(payload.password_hash || '').trim();
    const rawPasswordPlain = String(payload.password || '').trim();
    let finalPasswordHash = rawPasswordHash;
    if (!finalPasswordHash.startsWith('$2')) {
      if (!rawPasswordPlain || rawPasswordPlain.length < 4) {
        return {
          success: false,
          message: 'كلمة المرور غير صالحة (يجب أن لا تقل عن 4 خانات).',
        };
      }
      finalPasswordHash = await bcrypt.hash(rawPasswordPlain, 10);
    }

    const escapedUsername = cleanUsername.replace(/[%_\\]/g, '\\$&');
    const { data: existingRows, error: checkErr } = await supabaseAdmin
      .from('app_users')
      .select('id, username')
      .ilike('username', escapedUsername);

    if (checkErr) {
      return { success: false, message: `تعذر التحقق من اسم المستخدم: ${checkErr.message}` };
    }

    const exactDuplicate = (existingRows || []).find(
      (r) => String(r.username || '').trim().toLowerCase() === cleanUsername.toLowerCase()
    );
    if (exactDuplicate) {
      return {
        success: false,
        message: toEnglishDigits(`اسم المستخدم @${exactDuplicate.username} مسجل مسبقاً في النظام.`),
      };
    }

    const { role: normalizedRole, permissions: cleanPerms, jobTitleAr } =
      normalizeNewUserRoleAndPermissions(payload.role, payload.permissions);

    const nameAr = String(payload.name_ar || cleanUsername).trim() || cleanUsername;
    const nameEn = String(payload.name_en || nameAr || cleanUsername).trim() || cleanUsername;
    const jobTitle = String(payload.job_title || jobTitleAr).trim() || jobTitleAr;
    const rawEmail = String(payload.email || '').trim();
    const cleanEmail = rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null;
    const legacySections = toLegacyAllowedSections(cleanPerms);

    const insertPayload: Record<string, unknown> = {
      username: cleanUsername,
      password: finalPasswordHash,
      role: normalizedRole,
      name_ar: nameAr,
      name_en: nameEn,
      job_title: jobTitle,
      email: cleanEmail,
      permissions: cleanPerms,
      allowed_sections: legacySections,
    };

    let createdUser: Record<string, unknown> | null = null;
    let insertErrorMessage: string | null = null;

    for (let attempt = 0; attempt < 6; attempt++) {
      const { data: insData, error: insErr } = await supabaseAdmin
        .from('app_users')
        .insert(insertPayload)
        .select('id, username, role, name_ar, job_title, email')
        .single();

      if (!insErr && insData) {
        createdUser = insData as Record<string, unknown>;
        insertErrorMessage = null;
        break;
      }

      if (insErr && isMissingColumnSupabaseError(insErr)) {
        const missingCol = extractMissingColName(insErr.message || '');
        if (
          missingCol &&
          missingCol in insertPayload &&
          !['username', 'password', 'role'].includes(missingCol)
        ) {
          delete insertPayload[missingCol];
          continue;
        }
      }

      insertErrorMessage = insErr?.message || 'تعذر إنشاء المستخدم في قاعدة البيانات';
      break;
    }

    if (!createdUser) {
      return {
        success: false,
        message: insertErrorMessage || 'تعذر إنشاء المستخدم الجديد.',
      };
    }

    await logSystemAction({
      user_id: executor.id,
      username: executor.username,
      employee_name: executor.displayName,
      module: 'users',
      action_type: 'create',
      entity_ref: cleanUsername,
      summary_ar: `إنشاء حساب مستخدم جديد عبر Zahi Agent (@${cleanUsername} - ${normalizedRole})`,
      details: {
        created_user_id: createdUser.id ?? null,
        username: cleanUsername,
        name_ar: nameAr,
        role: normalizedRole,
        permissions: cleanPerms,
        email: cleanEmail,
      },
      source: String(payload.source_channel || 'web'),
    });

    return {
      success: true,
      message: toEnglishDigits(
        `تم إنشاء حساب المستخدم بنجاح:\n• الاسم: ${nameAr}\n• اسم الدخول: @${cleanUsername}\n• الدور: ${normalizedRole}\n• الصلاحيات: ${cleanPerms.join(', ')}`
      ),
    };
  }

  if (t.includes('visibility') || t.includes('admin_only')) {
    if (!isAdmin) {
      return { success: false, message: 'تغيير ظهور أصناف التجهيز مخصص للإدارة فقط.' };
    }
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim().toUpperCase();
    if (!itemCode) {
      return { success: false, message: 'رمز الصنف مطلوب لتحديث حالة الظهور.' };
    }
    const nextAdminOnly = typeof payload.is_admin_only === 'boolean' ? payload.is_admin_only : false;
    const { data: updated, error: updErr } = await supabaseAdmin
      .from('inventory_items')
      .update({ is_admin_only: nextAdminOnly })
      .eq('item_code', itemCode)
      .select('item_code, item_name_ar, is_admin_only')
      .maybeSingle();
    if (updErr || !updated) {
      return { success: false, message: updErr?.message || `تعذر تحديث الصنف (${itemCode}).` };
    }
    return {
      success: true,
      message: nextAdminOnly
        ? `تم إخفاء الصنف ${updated.item_name_ar} (${itemCode}) كصنف قيد التجهيز للإدارة فقط.`
        : `تم تفعيل وإظهار الصنف ${updated.item_name_ar} (${itemCode}) للفريق ودورة الاستهلاك بنجاح.`,
    };
  }

  if (t.includes('task')) {
    const title = String(payload.title || payload.summary_ar || '').trim();
    if (!title) {
      return { success: false, message: 'عنوان المهمة مطلوب لإسنادها.' };
    }
    const targetUsernameRaw = String(payload.assigned_to_username || '').trim();
    const targetNameRaw = String(payload.assigned_to_name || '').trim();
    const rawPriority = String(payload.priority || 'medium').trim().toLowerCase();
    const priority =
      rawPriority === 'high' || rawPriority === 'عالي' || rawPriority === 'عاجل'
        ? 'high'
        : rawPriority === 'low' || rawPriority === 'منخفض'
        ? 'low'
        : 'medium';

    let assigneeUsername = executor.username;
    let assigneeName = executor.displayName;
    let assigneeDept = getDepartmentArabicLabel({
      username: executor.username,
      name_ar: executor.displayName,
      role: executor.role,
      job_title: executor.jobTitle,
    });

    if (targetUsernameRaw || targetNameRaw) {
      const staff = await loadStaffDirectoryContext(supabaseAdmin);
      const match = staff.find(
        (s) =>
          (targetUsernameRaw && s.username.toLowerCase() === targetUsernameRaw.toLowerCase()) ||
          (targetNameRaw && s.name_ar.includes(targetNameRaw))
      );
      if (match) {
        assigneeUsername = match.username;
        assigneeName = match.name_ar;
        assigneeDept = match.department_ar;
      } else if (targetUsernameRaw) {
        assigneeUsername = targetUsernameRaw;
        assigneeName = targetNameRaw || targetUsernameRaw;
      }
    }

    if (!isAdmin && assigneeUsername.toLowerCase() !== executor.username.toLowerCase()) {
      return { success: false, message: 'غير مصرح لك بإسناد مهام لموظف آخر دون صلاحية الإدارة.' };
    }

    const { error: taskErr } = await supabaseAdmin.from('office_360_tasks').insert({
      title,
      description: payload.description ? String(payload.description) : null,
      department: String(payload.department || assigneeDept),
      assigned_to_username: assigneeUsername,
      assigned_to_name: assigneeName,
      created_by_username: executor.username || executorName,
      priority,
      status: 'pending',
      due_date: typeof payload.due_date === 'string' && payload.due_date.trim() ? payload.due_date.trim() : null,
    });
    if (taskErr) {
      return { success: false, message: taskErr.message };
    }
    return {
      success: true,
      message: toEnglishDigits(`تم إسناد المهمة "${title}" إلى ${assigneeName} بنجاح.`),
    };
  }

  if (t.includes('transfer')) {
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim().toUpperCase();
    const cartons = Math.max(
      1,
      Math.round(Number(payload.quantity_cartons ?? payload.cartons ?? payload.quantity ?? 0))
    );
    if (!itemCode || cartons <= 0) {
      return { success: false, message: 'بيانات التحويل (رمز الصنف وعدد الكراتين) غير مكتملة.' };
    }
    const { data: meta } = await supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, main_stock, production_stock, current_stock, units_per_carton, is_admin_only')
      .eq('item_code', itemCode)
      .maybeSingle();
    if (!meta || (!isAdmin && meta.is_admin_only === true)) {
      return { success: false, message: `الصنف (${itemCode}) غير موجود أو غير متاح لصلاحياتك.` };
    }
    const perCarton =
      meta.units_per_carton && Number(meta.units_per_carton) > 0
        ? Number(meta.units_per_carton)
        : CARTON_SIZES[itemCode] || 1;
    const pieces = cartons * perCarton;
    const mainBefore = Number(meta.main_stock ?? 0);
    const prodBefore = Number(meta.production_stock ?? 0);
    if (mainBefore < pieces) {
      return {
        success: false,
        message: toEnglishDigits(
          `رصيد المستودع الرئيسي للصنف ${itemCode} (${mainBefore} وحدة) ما يكفي لتحويل ${cartons} كرتون (${pieces} وحدة).`
        ),
      };
    }
    const rpcTransfer = await supabaseAdmin.rpc('process_internal_inventory_transfer', {
      p_item_code: itemCode,
      p_quantity_cartons: cartons,
      p_units_per_carton: perCarton,
      p_destination: 'production_stock',
      p_transferred_by: executor.username || executorName,
      p_notes: String(payload.summary_ar || 'تحويل داخلي عبر Zahi Agent'),
    });
    if (rpcTransfer.error) {
      const mainAfter = mainBefore - pieces;
      const prodAfter = prodBefore + pieces;
      const { data: upd, error: updErr } = await supabaseAdmin
        .from('inventory_items')
        .update({
          main_stock: mainAfter,
          production_stock: prodAfter,
          current_stock: mainAfter + prodAfter,
        })
        .eq('item_code', itemCode)
        .eq('main_stock', mainBefore)
        .select('item_code')
        .maybeSingle();
      if (updErr || !upd) {
        return { success: false, message: updErr?.message || 'تضارب متزامن أثناء التحويل، جرب مرة ثانية.' };
      }
      await supabaseAdmin.from('internal_transfers_log').insert({
        item_code: itemCode,
        quantity_cartons: cartons,
        units_per_carton: perCarton,
        quantity_units: pieces,
        destination: 'production_stock',
        main_stock_before: mainBefore,
        main_stock_after: mainAfter,
        production_stock_before: prodBefore,
        production_stock_after: prodAfter,
        transferred_by: executor.username || executorName,
        notes: String(payload.summary_ar || 'تحويل داخلي عبر Zahi Agent'),
      });
    }
    return {
      success: true,
      message: toEnglishDigits(
        `تم نقل ${cartons} كرتون (${pieces} وحدة) من ${meta.item_name_ar} (${itemCode}) إلى مخزون الإنتاج.`
      ),
    };
  }

  if (t.includes('adjust') || t.includes('stock')) {
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim().toUpperCase();
    const rawDelta = Number(payload.delta ?? payload.quantity ?? 0);
    if (!itemCode || !Number.isFinite(rawDelta) || rawDelta === 0) {
      return { success: false, message: 'بيانات الصنف أو الكمية غير مكتملة لتعديل المخزون.' };
    }
    const { data: item } = await supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, main_stock, production_stock, current_stock, is_admin_only')
      .eq('item_code', itemCode)
      .maybeSingle();
    if (!item || (!isAdmin && item.is_admin_only === true)) {
      return { success: false, message: `الصنف (${itemCode}) غير موجود أو غير متاح لصلاحياتك.` };
    }
    const mainBefore = Number(item.main_stock ?? item.current_stock ?? 0);
    const prodBefore = Number(item.production_stock ?? 0);
    const useProd = String(payload.location || '').toLowerCase().includes('prod');
    const nextMain = useProd ? mainBefore : Math.max(0, mainBefore + Math.round(rawDelta));
    const nextProd = useProd ? Math.max(0, prodBefore + Math.round(rawDelta)) : prodBefore;
    const prevTotal = mainBefore + prodBefore;
    const nextTotal = nextMain + nextProd;

    const { error: updErr } = await supabaseAdmin
      .from('inventory_items')
      .update({
        main_stock: nextMain,
        production_stock: nextProd,
        current_stock: nextTotal,
      })
      .eq('item_code', itemCode);
    if (updErr) {
      return { success: false, message: updErr.message };
    }
    await supabaseAdmin.from('manual_adjustments_log').insert({
      item_code: itemCode,
      adjustment_type: rawDelta > 0 ? 'add' : 'deduct',
      quantity: Math.abs(Math.round(rawDelta)),
      reason: String(payload.reason || 'تعديل عبر Zahi Agent'),
      notes: String(payload.summary_ar || 'اعتماد مباشر من Zahi Agent'),
      employee_name: executorName,
    });
    return {
      success: true,
      message: toEnglishDigits(
        `تم تحديث مخزون ${item.item_name_ar} (${itemCode}) من ${prevTotal} إلى ${nextTotal} وحدة.`
      ),
    };
  }

  if (t.includes('pay')) {
    const amount = Number(payload.amount ?? payload.estimated_amount_sar ?? 0);
    const supplierId = payload.supplier_id ? String(payload.supplier_id).trim() : null;
    const poNumber = payload.po_number ? String(payload.po_number).trim() : null;
    if (!Number.isFinite(amount) || amount <= 0) {
      return { success: false, message: 'مبلغ الدفعة غير صالح.' };
    }
    const payStatus =
      payload.status === 'paid' || payload.status === 'مدفوعة' ? 'paid' : 'scheduled';
    const title = String(payload.title || payload.summary_ar || 'دفعة عبر Zahi Agent').trim();
    const { error: payErr } = await supabaseAdmin.from('po_payments').insert({
      po_number: poNumber || 'دفعة عامة',
      supplier_id: supplierId,
      title,
      amount: Number(amount.toFixed(2)),
      due_date: typeof payload.due_date === 'string' && payload.due_date.trim() ? payload.due_date.trim() : null,
      status: payStatus,
      paid_at: payStatus === 'paid' ? new Date().toISOString() : null,
      notes: `تمت عبر Zahi Agent (${executorName})`,
    });
    if (payErr) {
      return { success: false, message: payErr.message };
    }
    return {
      success: true,
      message: toEnglishDigits(`تم تسجيل الدفعة "${title}" بمبلغ ${amount.toFixed(2)} ر.س بنجاح.`),
    };
  }

  if (t.includes('po') || t.includes('purchase')) {
    const itemCode = String(payload.item_code || payload.inventory_item_code || '').trim().toUpperCase();
    const qty = Math.max(1, Math.round(Number(payload.quantity ?? 0)));
    const supplierId = String(payload.supplier_id || '').trim();
    if (!itemCode || !supplierId || qty <= 0) {
      return { success: false, message: 'بيانات أمر الشراء (الصنف/المورد/الكمية) غير مكتملة.' };
    }
    const totalCost = Number(payload.total_cost ?? payload.estimated_amount_sar ?? 0);
    const poNumber = String(
      payload.po_number || `PO-${Math.floor(10000 + Math.random() * 90000)}`
    );
    const deliveryToken = `DEL-${Date.now().toString(36).toUpperCase()}-${Math.floor(1000 + Math.random() * 9000)}`;
    const paymentType = String(payload.payment_type || 'آجل').trim();
    const { error: poErr } = await supabaseAdmin.from('purchase_orders').insert({
      po_number: poNumber,
      supplier_id: supplierId,
      inventory_item_code: itemCode,
      quantity: qty,
      total_cost: Number.isFinite(totalCost) ? totalCost : 0,
      status: 'بانتظار التوريد',
      created_by: executorName,
      payment_type: paymentType,
      delivery_token: deliveryToken,
      notes: 'فترة الاستلام المعتمدة: 3:00 PM - 10:00 PM KSA | عبر Zahi Agent',
    });
    if (poErr) {
      return { success: false, message: poErr.message };
    }
    return {
      success: true,
      message: toEnglishDigits(
        `تم إصدار أمر الشراء ${poNumber} لعدد ${qty} وحدة من (${itemCode}) بقيمة ${totalCost} ر.س (${paymentType}).`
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
  if (isZahiAgentReadOnly()) {
    return {
      success: false,
      status: 'failed',
      message: ZAHI_AGENT_READ_ONLY_MESSAGE,
    };
  }

  if (!canUserExecuteActionType(executor, action.action_type)) {
    return {
      success: false,
      status: 'failed',
      message: '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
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

  const skipSqlRpc = isCreateUserActionType(action.action_type);
  const rpcRes = skipSqlRpc
    ? { data: null, error: null }
    : await supabaseAdmin.rpc('zahi_agent_execute_action', {
        p_action_id: action.id,
      });

  if (!skipSqlRpc && !rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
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

  // Fallback for structured action types (create_user, tasks, transfers, visibility, etc.)
  const fallbackResult = await executeFallbackTableAction(
    supabaseAdmin,
    action,
    executor
  );
  if (fallbackResult && fallbackResult.success) {
    const cleanCompletedPayload =
      action.payload && typeof action.payload === 'object' ? { ...action.payload } : null;
    if (cleanCompletedPayload) {
      delete cleanCompletedPayload.password;
      delete cleanCompletedPayload.password_hash;
    }

    await supabaseAdmin
      .from('telegram_pending_actions')
      .update(
        cleanCompletedPayload
          ? { status: 'executed', payload: cleanCompletedPayload }
          : { status: 'executed' }
      )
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
  learned_rule: string | null;
} | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const jsonMatch = trimmed.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      if (parsed && typeof parsed.reply === 'string') {
        const cleanReplyText = parsed.reply.trim();
        if (!cleanReplyText) {
          return null;
        }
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
        const rawLearned =
          typeof parsed.learned_rule === 'string' && parsed.learned_rule.trim()
            ? toEnglishDigits(parsed.learned_rule.trim())
            : null;
        return {
          reply: toEnglishDigits(cleanReplyText),
          proposed_action: proposed?.action_type ? proposed : null,
          learned_rule: rawLearned,
        };
      }
    } catch {
      // fall through as plain text
    }
  }

  return trimmed
    ? {
        reply: toEnglishDigits(trimmed),
        proposed_action: null,
        learned_rule: null,
      }
    : null;
}

function parseOfflineCreateUserFromPrompt(prompt: string): {
  username: string;
  password: string;
  name_ar: string;
  email: string | null;
  role: string;
} | null {
  const clean = toEnglishDigits(prompt || '').trim();
  const isCreateIntent =
    /(?:أنشئ|انشئ|إنشاء|انشاء|أضف|اضف|إضافة|اعمل|سوي|create|add)\s+(?:حساب\s+)?(?:مستخدم|موظف|حساب|user)/i.test(
      clean
    );
  if (!isCreateIntent) return null;

  const uMatch = clean.match(
    /(?:username|user_name|اسم\s+المستخدم|اسم\s+الدخول|اليوزر)\s*[:=]\s*(@?[a-zA-Z0-9._-]{2,40})/i
  );
  const pMatch = clean.match(
    /(?:password|pass|كلمة\s+المرور|كلمة\s+السر|الباسورد|الرمز)\s*[:=]\s*(\S{4,64})/i
  );
  const nameMatch = clean.match(/(?:name_ar|الاسم|الاسم\s+بالعربي)\s*[:=]\s*([^\n،,;]{2,60})/i);
  const emailMatch = clean.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  const roleMatch = clean.match(/(?:role|الدور|الصلاحية|القسم)\s*[:=]\s*([^\n،,;]{2,40})/i);

  if (!uMatch && !pMatch) return null;

  const username = uMatch ? uMatch[1].replace(/^@+/, '').trim() : '';
  const password = pMatch ? pMatch[1].trim() : '';
  const nameAr = nameMatch ? nameMatch[1].trim() : username;
  const email = emailMatch ? emailMatch[1].trim() : null;
  const role = roleMatch ? roleMatch[1].trim() : 'STAFF';

  return { username, password, name_ar: nameAr, email, role };
}

function buildDeterministicLiveReply(
  prompt: string,
  context: Record<string, unknown>,
  user: AuthenticatedAgentUser,
  options?: { isAdminCorrection?: boolean; allowActionParser?: boolean }
): { reply: string; proposed_action: ProposedAgentAction | null; learned_rule: string | null } {
  const cleanPrompt = toEnglishDigits(prompt).trim();
  const q = cleanPrompt.toLowerCase();

  if (options?.isAdminCorrection) {
    const conciseRule = extractConciseRuleFallback(cleanPrompt);
    return {
      reply: toEnglishDigits(
        `أبشر يا ${user.displayName}، تم استيعاب التصحيح وسألتزم بهذه القاعدة من الآن فصاعداً.`
      ),
      proposed_action: null,
      learned_rule: conciseRule,
    };
  }

  const timeCtx = context.time_and_schedule as
    | {
        today_riyadh?: string;
        operational_t_plus_2_date?: string;
        current_time_riyadh?: string;
        fresh_snapshot_timestamp_ksa?: string;
        day_name_ar?: string;
      }
    | undefined;

  const inv = context.inventory as
    | {
        critical_shortages_count: number;
        critical_shortages: Array<{
          item_code: string;
          item_name_ar: string;
          current_stock: number;
          reorder_level: number;
        }>;
        consumption_analytics?: {
          riyadh_today?: string;
          operational_t_plus_2_date?: string;
          ran_today_morning_deduction_for?: string | null;
          requested_dates_consumption?: Array<{
            target_date: string;
            is_explicitly_requested?: boolean;
            is_today_riyadh: boolean;
            is_operational_t_plus_2: boolean;
            has_records: boolean;
            data_source?: string;
            source_label_ar?: string;
            packaging_orders_count?: number;
            boq_total_meals?: number;
            total_units_consumed: number;
            items: Array<{
              item_code: string;
              item_name_ar: string;
              consumed_quantity?: number;
              quantity_consumed: number;
              current_stock?: number;
              main_stock?: number;
              production_stock?: number;
              data_source?: string;
            }>;
            clarification_ar?: string;
          }>;
          recent_dates_totals?: Array<{
            target_date: string;
            total_units_consumed: number;
          }>;
        };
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

  // Handle user creation requests deterministically if LLM providers are offline
  const createIntentMatch =
    /(?:أنشئ|انشئ|إنشاء|انشاء|أضف|اضف|إضافة|اعمل|سوي|create|add)\s+(?:حساب\s+)?(?:مستخدم|موظف|حساب|user)/i.test(
      cleanPrompt
    );
  if (createIntentMatch && options?.allowActionParser) {
    if (!user.isAdmin) {
      return {
        reply: '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
        proposed_action: null,
        learned_rule: null,
      };
    }
    const parsedUser = parseOfflineCreateUserFromPrompt(cleanPrompt);
    if (!parsedUser || !parsedUser.username || !parsedUser.password) {
      return {
        reply:
          'أبشر يا ' +
          user.displayName +
          '، لتجهيز إنشاء المستخدم يرجى تزويدي باسم المستخدم (`username`) وكلمة المرور (`password`) والدور المطلوب (`admin` أو `FINANCE` أو `inventory` أو `STAFF`).',
        proposed_action: null,
        learned_rule: null,
      };
    }
    const norm = normalizeNewUserRoleAndPermissions(parsedUser.role, null);
    return {
      reply: toEnglishDigits(
        `تم تجهيز طلب إنشاء مستخدم جديد:\n• الاسم: ${parsedUser.name_ar}\n• اسم المستخدم: @${parsedUser.username}\n• الدور: ${norm.role}\n• الصلاحيات: ${norm.permissions.join(', ')}\n• كلمة المرور: ••••••\n\nهل تعتمد إنشاء هذا المستخدم؟`
      ),
      proposed_action: {
        action_type: 'create_user',
        summary_ar: `إنشاء مستخدم جديد: ${parsedUser.name_ar} (@${parsedUser.username}) — الدور: ${norm.role}`,
        estimated_amount_sar: 0,
        quantity: 1,
        payload: {
          username: parsedUser.username,
          password: parsedUser.password,
          name_ar: parsedUser.name_ar,
          email: parsedUser.email,
          role: norm.role,
          permissions: norm.permissions,
        },
      },
      learned_rule: null,
    };
  }

  // Handle live refresh / re-query requests cleanly without any error banner
  if (isRefreshOrRequeryPrompt(cleanPrompt)) {
    const sections: string[] = [
      `تم تحديث البيانات الحية مباشرة من Supabase بتوقيت الرياض (**${
        timeCtx?.fresh_snapshot_timestamp_ksa || `${timeCtx?.today_riyadh || ''} ${timeCtx?.current_time_riyadh || ''}`
      }**):`,
    ];

    if (inv) {
      sections.push(`• **نواقص المخزون الحرجة:** ${inv.critical_shortages_count} أصناف`);
      const requested = inv.consumption_analytics?.requested_dates_consumption || [];
      const activeSnap =
        requested.find((r) => r.is_explicitly_requested && r.has_records) ||
        requested.find((r) => r.is_today_riyadh && r.has_records) ||
        requested.find((r) => r.has_records) ||
        requested[0];
      if (activeSnap) {
        const topItems = (activeSnap.items || [])
          .filter((it) => it.quantity_consumed > 0)
          .slice(0, 6)
          .map((it) => `${it.item_code}: ${it.quantity_consumed}`)
          .join(' | ');
        sections.push(
          `• **الاستهلاك لتاريخ \`${activeSnap.target_date}\`** (${activeSnap.source_label_ar || activeSnap.data_source || 'النظام'}): **${activeSnap.total_units_consumed} وحدة**${
            topItems ? ` (${topItems})` : ''
          }`
        );
      }
    }

    if (sup) {
      sections.push(
        `• **مستحقات الموردين المفتوحة:** ${sup.total_open_dues_sar.toLocaleString('en-US')} ر.س | **أوامر الشراء النشطة:** ${sup.active_purchase_orders_count}`
      );
    }

    return {
      reply: toEnglishDigits(sections.join('\n')),
      proposed_action: null,
      learned_rule: null,
    };
  }

  if (
    q.includes('استهلاك') ||
    q.includes('استهلك') ||
    q.includes('consumption') ||
    q.includes('الخصم') ||
    /ديسمبر|نوفمبر|يناير|فبراير|مارس|أبريل|مايو|يونيو|يوليو|أغسطس|سبتمبر|أكتوبر/.test(q)
  ) {
    if (!inv) {
      return {
        reply: 'حياك الله، حسابك حالياً ما يملك صلاحية الاطلاع على بيانات الاستهلاك والمخزون.',
        proposed_action: null,
        learned_rule: null,
      };
    }
    const ca = inv.consumption_analytics;
    const todayStr = ca?.riyadh_today || timeCtx?.today_riyadh || '';
    const tPlus2Str = ca?.operational_t_plus_2_date || timeCtx?.operational_t_plus_2_date || '';
    const requested = ca?.requested_dates_consumption || [];
    const exactMatch =
      requested.find((r) => r.is_explicitly_requested && r.has_records) ||
      requested.find((r) => r.is_explicitly_requested) ||
      requested.find((r) => r.is_today_riyadh && r.has_records) ||
      requested.find((r) => r.is_today_riyadh) ||
      requested[0];

    if (exactMatch) {
      const nonZeroLines = (exactMatch.items || [])
        .filter((it) => it.quantity_consumed > 0)
        .map((it) => `- **${it.item_name_ar} (${it.item_code})**: ${it.quantity_consumed} وحدة`)
        .join('\n');
      const sourceText = exactMatch.source_label_ar ? `\n• **المصدر:** ${exactMatch.source_label_ar}` : '';
      const note = exactMatch.clarification_ar ? `\n\n📌 ${exactMatch.clarification_ar}` : '';
      const tPlus2Row = requested.find((r) => r.target_date === tPlus2Str);
      const tPlus2Line =
        tPlus2Row && tPlus2Row.target_date !== exactMatch.target_date && tPlus2Row.has_records
          ? `\n- استهلاك تاريخ التسليم المستهدف T+2 (**${tPlus2Row.target_date}**): **${tPlus2Row.total_units_consumed}** وحدة.`
          : '';
      return {
        reply: toEnglishDigits(
          `تاريخ الرياض اليوم: **${todayStr}** (الساعة ${timeCtx?.current_time_riyadh || ''}).\n- إجمالي الاستهلاك لتاريخ \`target_date = ${exactMatch.target_date}\`: **${exactMatch.total_units_consumed} وحدة**${sourceText}${
            nonZeroLines ? `\n${nonZeroLines}` : ''
          }${tPlus2Line}${note}`
        ),
        proposed_action: null,
        learned_rule: null,
      };
    }
  }

  if (q.includes('نواقص') || q.includes('مخزون') || q.includes('shortage') || q.includes('inventory')) {
    if (!inv) {
      return {
        reply: '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
        proposed_action: null,
        learned_rule: null,
      };
    }
    if (inv.critical_shortages_count === 0) {
      return {
        reply: 'وضع المخزون مستقر حالياً، يوجد 0 نواقص حرجة وجميع الأصناف فوق حد إعادة الطلب.',
        proposed_action: null,
        learned_rule: null,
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
        `يوجد حالياً **${inv.critical_shortages_count}** أصناف وصلت لحد إعادة الطلب:\n${lines}`
      ),
      proposed_action: null,
      learned_rule: null,
    };
  }

  if (q.includes('مستحقات') || q.includes('مورد') || q.includes('دفعات') || q.includes('dues')) {
    if (!sup) {
      return {
        reply: '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
        proposed_action: null,
        learned_rule: null,
      };
    }
    if (sup.total_open_dues_sar <= 0) {
      return {
        reply: 'جميع مستحقات الموردين مسددة حالياً، وإجمالي المستحقات المفتوحة **0 ر.س**.',
        proposed_action: null,
        learned_rule: null,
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
      learned_rule: null,
    };
  }

  if (q.includes('أمر شراء') || q.includes('أوامر الشراء') || q.includes('شراء') || q.includes('po') || q.includes('orders')) {
    if (!sup) {
      return {
        reply: '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
        proposed_action: null,
        learned_rule: null,
      };
    }
    if (sup.active_purchase_orders_count === 0) {
      return {
        reply: 'حالياً عندنا **0 أوامر شراء نشطة**، كل الطلبات السابقة تم استلامها وإغلاقها.',
        proposed_action: null,
        learned_rule: null,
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
      learned_rule: null,
    };
  }

  const isGreeting =
    /^(?:السلام|وعليكم|مرحبا|أهلاً|اهلا|هلا|صباح|مساء|كيف\s+حالك|hi|hello|hey)(?:\s|$|[!؟.،])/i.test(
      cleanPrompt
    );
  if (isGreeting) {
    return {
      reply: `حياك الله ${user.displayName}! معك **Zahi Agent**. تقدر تسألني عن النواقص بالمخزون، الاستهلاك بتاريخ محدد، مستحقات الموردين، أوامر الشراء، أو ترفع صورة/PDF فاتورة وأحللها لك فوراً.`,
      proposed_action: null,
      learned_rule: null,
    };
  }

  return {
    reply:
      '❓ لم يتضح لي المطلوب بدقة؛ هل تقصد الاستعلام عن استهلاك تاريخ محدد أم تنفيذ إجراء في المخزون؟',
    proposed_action: null,
    learned_rule: null,
  };
}

export async function generateZahiAgentResponse(params: {
  prompt: string;
  user: AuthenticatedAgentUser;
  liveContext: Record<string, unknown>;
  settings: ZahiAgentSettingsRecord;
  recentMessages: UnifiedAgentMessage[];
  attachment?: { base64: string; mimeType: string; name?: string; url?: string } | null;
  images?: AgentImageAttachment[];
  sops?: AgentSopRecord[];
  lessons?: AgentLessonRecord[];
  isAdminCorrection?: boolean;
  riyadhContext?: RiyadhDateContext;
}): Promise<{
  reply: string;
  proposed_action: ProposedAgentAction | null;
  learned_rule: string | null;
  provider: string;
}> {
  const { prompt, user, liveContext, settings, recentMessages, attachment, images } = params;

  const riyadhCtx = params.riyadhContext || getRiyadhDateContext();
  const isAdminCorrection = Boolean(params.isAdminCorrection);

  const normalizedAttachments: Array<{ mimeType: string; base64Data: string; name?: string }> = [];
  if (Array.isArray(images)) {
    for (const img of images) {
      if (img?.base64Data) {
        normalizedAttachments.push({
          mimeType: img.mimeType || 'image/jpeg',
          base64Data: img.base64Data.replace(/^data:[^;]+;base64,/, ''),
          name: img.name,
        });
      }
    }
  }
  if (attachment?.base64) {
    normalizedAttachments.push({
      mimeType: attachment.mimeType || 'image/jpeg',
      base64Data: attachment.base64.replace(/^data:[^;]+;base64,/, ''),
      name: attachment.name,
    });
  }

  const readOnlyActive = isZahiAgentReadOnly();
  const hasAnyAttachment = normalizedAttachments.length > 0 || Boolean(attachment?.url);
  const allowActionParser =
    !readOnlyActive && !isAdminCorrection && shouldAllowActionParser(prompt, hasAnyAttachment);

  let sopsList = params.sops;
  let lessonsList = params.lessons;
  if (!sopsList || !lessonsList) {
    const loaded = await loadAgentSopsAndLessons(getSupabaseAdmin());
    if (!sopsList) sopsList = loaded.sops;
    if (!lessonsList) lessonsList = loaded.lessons;
  }

  const sopsText =
    sopsList.length > 0
      ? sopsList
          .map((s, idx) => `${idx + 1}. [${s.category}] ${s.title}: ${s.rule_text}`)
          .join('\n')
      : 'لا توجد قواعد مسجلة';

  const lessonsText =
    lessonsList.length > 0
      ? lessonsList
          .map(
            (l, idx) =>
              `${idx + 1}. ${l.correction_rule}${l.learned_from_user ? ` (تعلمها من: ${l.learned_from_user})` : ''}`
          )
          .join('\n')
      : 'لا توجد تصحيحات مسجلة بعد';

  const staffDirectory = Array.isArray(liveContext.staff_directory)
    ? (liveContext.staff_directory as StaffDirectoryEntry[])
    : [];
  const staffSummaryText =
    staffDirectory.length > 0
      ? staffDirectory
          .map(
            (s) =>
              `- ${s.name_ar} (@${s.username}): ${s.job_title} | ${s.department_ar} | الدور: ${s.role}${
                s.is_admin ? ' (صلاحية كاملة)' : ` | الصلاحيات: ${s.permissions.join(', ') || 'محدودة'}`
              }`
          )
          .join('\n')
      : 'دليل الموظفين غير متاح حالياً';

  const historySummary = recentMessages
    .slice(-8)
    .map((m) => `${m.sender === 'user' ? 'المستخدم' : 'Zahi Agent'} (${m.channel}): ${m.content}`)
    .join('\n');

  const allowedActionList = user.isAdmin
    ? '"create_purchase_order" | "record_payment" | "adjust_stock" | "transfer_stock" | "create_task" | "toggle_item_visibility" | "create_user"'
    : '"create_purchase_order" | "record_payment" | "adjust_stock" | "transfer_stock" | "create_task"';

  const itemizedConsumptionMarkdown = String(
    (
      liveContext as {
        inventory?: {
          consumption_analytics?: { itemized_consumption_markdown?: string };
        };
      }
    )?.inventory?.consumption_analytics?.itemized_consumption_markdown || ''
  ).trim();

  const systemPrompt = `أنت **Zahi Agent**، المساعد التشغيلي والتحليلي الذكي لبرج مراقبة مطاعم زاهي (Zahi Control Tower).
المستخدم الحالي الذي يخاطبك الآن: **${user.displayName}** (المسمى: ${user.jobTitle || user.role} | الدور: ${user.role} | اسم الدخول: @${user.username}).
خاطب المستخدم دائماً باحترام وباسمه الحقيقي (${user.displayName}) بنبرة تنفيذية مهنية واضحة ومختصرة.

الشخصية والأسلوب المهني والتفكير المنطقي:
- افهم تماماً اللهجة السعودية العامية والمصطلحات التشغيلية في المطاعم والمستودعات (مثل: "وش صار"، "كم باقي"، "عربون"، "آجل"، "شيك لي"، "كرتون"، "حبة"، "وش النواقص").
- أجب بلغة عربية مهنية واضحة ومختصرة ومناسبة لبيئة العمل السعودية، مع كتابة جميع الأرقام والمبالغ والتواريخ بالأرقام الإنجليزية القياسية (0-9) فقط.
- **ممنوع تكرار العبارات العامية المبتذلة** مثل "يا طال عمرك" أو "طال عمرك" — حافظ على أسلوب تنفيذي محترم ومباشر.
- **التحقق المنطقي قبل الإجابة (Rational Pushback):** قبل الإجابة على أي سؤال، راجع منطق الفرضية التي يطرحها المستخدم وقارنها بالبيانات الحية والمنطق التشغيلي. إذا كان السؤال غير منطقي أو متناقضاً أو مستحيلاً حسابياً أو مبنياً على صنف/تاريخ غير موجود أو افتراض تشغيلي خاطئ، **لا توافق المستخدم مجاملةً ولا تختلق إجابة** — وضّح له بهدوء ومهنية لماذا الفرضية غير منطقية أو غير مدعومة بالبيانات الحية مع ذكر الأرقام الفعلية.
- **منع الاختلاق (Zero Fabrication):** لا تخمّن أي أرقام ناقصة ولا تخترع بيانات مستقبلية أو اشتراكات أو توقعات غير مربوطة بالنظام بعد؛ اذكر بوضوح ما هو موجود في البيانات الحية وما هو غير متاح حالياً في النظام.

دليل فريق العمل وصلاحياتهم (من app_users):
${staffSummaryText}

المرجع الزمني الرسمي (توقيت السعودية Asia/Riyadh):
- تاريخ اليوم بالرياض: ${riyadhCtx.todayRiyadh} (${riyadhCtx.dayNameAr}) | الساعة: ${riyadhCtx.currentTimeRiyadh} بتوقيت الرياض.
- تاريخ التسليم التشغيلي المستهدف لخصم الصباح (T + 2): ${riyadhCtx.operationalTargetDate} (${riyadhCtx.tPlus2DayNameAr}).
- اليوم هو الأربعاء؟ ${riyadhCtx.isWednesday ? 'نعم (يوم الأربعاء عطلة تحضير لأن الجمعة بلا توصيل)' : 'لا'}.

قواعد العمل الدائمة المعتمدة (SOPs):
${sopsText}

ذاكرة التعلّم الدائمة وتصحيحات الإدارة السابقة (التزم بها ولا تكرر الأخطاء):
${lessonsText}

${
  itemizedConsumptionMarkdown
    ? `بيانات استهلاك التغليف المحسوبة بدقة للتاريخ المطلوب (P1 إلى P13):
${itemizedConsumptionMarkdown}
`
    : ''
}
القواعد الصارمة:
1. استفسارات القراءة والتحديث والتحليل (Read / Refresh / Analysis):
   - أجب على السؤال المطلوب بدقة واختصار بلغة عربية طبيعية واضحة: لا تسرد كامل قائمة المخزون إذا سأل المستخدم عن أصناف محددة (مثل P1 أو P7 أو P8)، ولا تُسرّب أبداً نصوصاً برمجية أو تشخيصية خام مثل \`target_date = ...\` أو أسماء حقول JSON داخل الرد.
   - عند الحديث عن أرصدة المخزون، فرّق بوضوح بين مستويي المخزون في زاهي: **المستودع الرئيسي** (\`main_stock\`)، و**مخزون الإنتاج** (\`production_stock\` — والذي قد يكون سالباً بشكل طبيعي عند خصم الاستهلاك اليومي قبل تنفيذ تحويل كراتين من المستودع الرئيسي)، و**الإجمالي الكلي** (\`current_stock\`).
   - في الأسئلة التحليلية والمقارنات (مثل مقارنة الأصناف الناقصة وتحديد الأخطر والأولوية)، قدّم تحليلاً عملياً حقيقياً يوازن بين مقدار العجز مقارنة بحد إعادة الطلب والمخاطر التشغيلية على التغليف والتوصيل استناداً إلى البيانات الحية المتوفرة فقط.
   - أجب فوراً بدقة من البيانات الحية + SOPs + ذاكرة التعلّم (مع احترام صلاحيات المستخدم). إذا سأل عن قسم ضمن restricted_sections اعتذر بوضوح بالعبارة: "⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام."
   - إذا طلب المستخدم تحديث معلوماتك أو إعادة الفحص ("حدث معلوماتك"، "شيك مرة ثانية"، "تأكد من النظام"، "اعرض البيانات المحدثة")، اعتمد البيانات الحية المجلوبة تواً من Supabase بتوقيت الرياض ولخّص أحدث حالة بدون أخطاء وبدون إنشاء أي إجراء تغييري (\`"proposed_action": null\`).
   - إذا كانت الرسالة غامضة أو غير مفهومة، لا تصمت أبداً؛ اطلب التوضيح بعبارة واضحة مثل: "❓ لم يتضح لي المطلوب بدقة؛ هل تقصد الاستعلام عن استهلاك تاريخ محدد أم مقارنة أصناف في المخزون؟"
2. ${
    readOnlyActive
      ? `وضع القراءة والتحليل فقط (STRICT READ-ONLY MODE — مفعّل حالياً):
   - أنت تعمل حالياً في **وضع القراءة والتحليل فقط (Read-Only)**. يُمنع منعاً باتاً تنفيذ أو اقتراح تنفيذ أي إجراء تغييري (لا إنشاء أمر شراء، لا تعديل مخزون، لا تحويل داخلي، لا تسجيل أو اعتماد دفعات، لا إنشاء تذاكر، لا إنشاء مستخدمين).
   - **لا تعرض أبداً تنفيذ إجراءات** في نهاية ردك (ممنوع تماماً عبارات مثل "تبي أجهز أمر شراء؟" أو "هل تعتمد سداد؟" أو "أجهز لك الطلب؟").
   - إذا طلب المستخدم منك تنفيذ إجراء أو تعديل أو سداد، قدّم له التحليل أو الأرقام المطلوبة بوضوح، ثم وضّح له بأدب أن الوكيل يعمل حالياً في **وضع القراءة والتحليل فقط (Read-Only)** وأن تنفيذ الإجراءات معطّل مؤقتاً، واجعل \`"proposed_action": null\` دائماً.`
      : `بوابة الاعتماد الصارمة لأي تعديل (Write-Approval Gate):
   - يُمنع منعاً باتاً تعديل قاعدة البيانات أو تنفيذ أي إجراء تغييري مباشرة دون موافقة صريحة من المستخدم!
   - عند وجود طلب إنشاء أو تعديل فعلي (أمر شراء، دفعة مالية، تعديل مخزون، تحويل داخلي، إسناد مهمة، تفعيل ظهور صنف، أو إنشاء مستخدم للادمن فقط)، جهّز الحقل \`proposed_action\` بالبيانات الدقيقة، ولخّص التفاصيل بوضوح في \`reply\` (بما في ذلك نوع الدفع لأمر الشراء: \`سداد كامل\` أو \`عربون + جدولة دفعات\` أو \`آجل\`، ونافذة الاستلام: \`3:00 PM - 10:00 PM KSA\`)، واختم بالسؤال الصريح: **"هل تعتمد تنفيذ هذا الإجراء؟"**`
  }
3. قاعدة صارمة لذكر كميات استهلاك التغليف بالأرقام (P1–P13):
   - When the user asks about consumption for a date, you MUST list the exact numeric quantities for every consumed packaging item (\`P1\`–\`P13\`) from the provided calculated table (e.g. السليف P6، الأكياس P8، صحن السلطة P4، أدوات المائدة P7، إلخ) along with remaining stock (\`current_stock\`) and exact \`data_source\` (\`سجل الخصم المجدول\` أو \`حساب مباشر من فواتير تكرار\`). NEVER give generic advice to check BOM manually or say you cannot compute it.
   - If total consumption for that date is genuinely \`0\` (e.g., Friday delivery / Wednesday prep off-day or no orders uploaded yet), state explicitly: \`لا توجد طلبات أو استهلاك مسجل ليوم YYYY-MM-DD (الكمية 0)\`.
   - اذكر دائماً \`target_date\` (**YYYY-MM-DD**) صراحةً ولا تستبدل تاريخاً مطلوباً بتاريخ أقدم.
4. إنشاء مستخدم جديد (\`create_user\` — مخصص لـ ADMIN / SUPERADMIN فقط):
   - إذا لم يكن المستخدم أدمن (\`user.is_admin === false\`) وطلب إنشاء مستخدم، ارفض بأدب بهذه العبارة: "⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام." واجعل \`"proposed_action": null\`.
   - للأدمن فقط: استخرج \`username\` (مطلوب) و \`password\` (مطلوب، لا يقل عن 4 خانات) و \`name_ar\` (افتراضياً = \`username\`) و \`email\` (اختياري) و \`role\` (\`admin\` أو \`FINANCE\` أو \`inventory\` أو \`STAFF\`) و \`permissions\` (اختياري). إذا نقص \`username\` أو \`password\` اجعل \`"proposed_action": null\` واطلبهما بأدب من الأدمن.
   - تحذير أمني صارم: لا تكتب كلمة المرور الخام أبداً في \`reply\` أو \`summary_ar\` — اعرضها دائماً مقنّعة بهذا الشكل \`••••••\` واختم بـ **"هل تعتمد إنشاء هذا المستخدم؟"**.
5. قراءة الصور والفواتير (Multimodal Vision): إذا أرفق المستخدم صورة أو فاتورة أو سند استلام أو باركود أو PDF، اقرأ جميع التفاصيل والأصناف والكميات والأسعار والإجمالي واسم المورد بدقة، وقارنها ببيانات النظام، ثم اعرضها للمستخدم واسأله إذا كان يرغب باعتماد تسجيلها.
6. أخرج دائماً JSON صالحاً بهذا الشكل فقط:
{
  "reply": "ردك المختصر والمهني باللهجة السعودية البيضاء وأرقام 0-9 (يجب ألا يكون فارغاً أبداً)",
  "learned_rule": ${
    isAdminCorrection
      ? '"صياغة مختصرة وواضحة لقاعدة قابلة لإعادة الاستخدام بناءً على تصحيح الأدمن (أرقام 0-9)"'
      : 'null'
  },
  "proposed_action": ${
    allowActionParser
      ? `null | { "action_type": ${allowedActionList}, "summary_ar": "وصف مختصر للإجراء بدون كلمة مرور", "estimated_amount_sar": 0, "quantity": 0, "payload": { "item_code": "...", "quantity": 0, "quantity_cartons": 0, "delta": 0, "supplier_id": "...", "total_cost": 0, "payment_type": "سداد كامل | عربون + جدولة دفعات | آجل", "amount": 0, "po_number": "...", "title": "...", "assigned_to_username": "...", "is_admin_only": false, "username": "...", "password": "...", "name_ar": "...", "email": "...", "role": "admin | FINANCE | inventory | STAFF", "permissions": ["..."], "summary_ar": "..." } }`
      : 'null'
  }
}
- ${
    allowActionParser
      ? 'ضع proposed_action فقط إذا طلب المستخدم صراحةً تنفيذ إجراء تغييري وكانت الصلاحية متوفرة والبيانات المطلوبة مكتملة.'
      : 'ممنوع وضع proposed_action لهذه الرسالة: اجعل "proposed_action": null دائماً والإجابة نصية فقط.'
  }
${
  isAdminCorrection
    ? '- هذه الرسالة تحتوي على تصحيح أو تعليم من الأدمن: اشرح التزامك بالتصحيح في reply واستخرج القاعدة بشكل موجز في learned_rule.'
    : ''
}

البيانات الحية من Supabase:
${JSON.stringify(liveContext)}

آخر رسائل المحادثة:
${historySummary || 'لا توجد رسائل سابقة'}`;

  const finalizeResult = (
    parsed: { reply: string; proposed_action: ProposedAgentAction | null; learned_rule: string | null },
    provider: string
  ) => ({
    reply: toEnglishDigits(parsed.reply),
    proposed_action: allowActionParser ? parsed.proposed_action : null,
    learned_rule: isAdminCorrection
      ? parsed.learned_rule || extractConciseRuleFallback(prompt)
      : null,
    provider,
  });

  const effectivePrompt =
    prompt.trim() ||
    (hasAnyAttachment
      ? `اقرأ البيانات الموجودة في هذا المرفق (${normalizedAttachments[0]?.name || attachment?.name || 'صورة/مستند'}) بالتفصيل.`
      : '');

  const sanitizeLlmError = (raw: unknown): string => {
    const str = raw instanceof Error ? raw.message : String(raw || 'unknown error');
    return str
      .replace(/key=[^&\s]+/gi, 'key=***')
      .replace(/Bearer\s+\S+/gi, 'Bearer ***')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 180);
  };

  // Priority 1: Gemini Multimodal Vision & Text (fastest verified primary: gemini-flash-lite-latest -> gemini-3.5-flash, 15000ms cap)
  if (process.env.GEMINI_API_KEY) {
    const geminiModels = ['gemini-flash-lite-latest', 'gemini-3.5-flash'];
    for (let i = 0; i < geminiModels.length; i += 1) {
      const geminiModel = geminiModels[i];
      let timeout: ReturnType<typeof setTimeout> | undefined;
      try {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${geminiModel}:generateContent?key=${encodeURIComponent(
          process.env.GEMINI_API_KEY
        )}`;
        const parts: Array<Record<string, unknown>> = [];
        for (const imgPart of normalizedAttachments) {
          parts.push({
            inlineData: {
              mimeType: imgPart.mimeType,
              data: imgPart.base64Data,
            },
          });
        }
        parts.push({ text: effectivePrompt });

        const controller = new AbortController();
        timeout = setTimeout(() => controller.abort(), 15000);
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
              return finalizeResult(parsed, `Gemini (${geminiModel})`);
            }
          }
          console.warn('[ZahiAgent LLM]', {
            provider: 'Gemini',
            model: geminiModel,
            status: res.status,
            error: 'Empty or unparseable response body',
          });
        } else {
          const errBody = await res.text().catch(() => '');
          let snippet = errBody;
          try {
            const parsedErr = JSON.parse(errBody);
            snippet = parsedErr?.error?.message || errBody;
          } catch {
            // keep raw snippet
          }
          console.warn('[ZahiAgent LLM]', {
            provider: 'Gemini',
            model: geminiModel,
            status: res.status,
            error: sanitizeLlmError(snippet),
          });
          if (res.status === 401 || res.status === 403) {
            break;
          }
        }
      } catch (err) {
        if (timeout) clearTimeout(timeout);
        console.warn('[ZahiAgent LLM]', {
          provider: 'Gemini',
          model: geminiModel,
          status: 'ERR',
          error: sanitizeLlmError(err),
        });
      }
    }
  }

  // Priority 2: OpenRouter fallback (maxRetries: 0, 8000ms cap, verified live model)
  if (process.env.OPENROUTER_API_KEY) {
    try {
      const openrouter = new OpenAI({
        baseURL: 'https://openrouter.ai/api/v1',
        apiKey: process.env.OPENROUTER_API_KEY,
        timeout: 8000,
        maxRetries: 0,
      });
      const candidateModels = ['openrouter/free'];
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
              return finalizeResult(parsed, `OpenRouter (${model})`);
            }
          }
          console.warn('[ZahiAgent LLM]', {
            provider: 'OpenRouter',
            model,
            status: 200,
            error: 'Empty or unparseable response body',
          });
        } catch (err: unknown) {
          const status = (err as { status?: number })?.status ?? 'ERR';
          console.warn('[ZahiAgent LLM]', {
            provider: 'OpenRouter',
            model,
            status,
            error: sanitizeLlmError(err),
          });
          if (status === 401 || status === 402) {
            break;
          }
        }
      }
    } catch (err) {
      console.warn('[ZahiAgent LLM]', {
        provider: 'OpenRouter',
        model: 'init',
        status: 'ERR',
        error: sanitizeLlmError(err),
      });
    }
  }

  // Priority 3: DeepSeek fallback (text only, maxRetries: 0, 8000ms cap, immediate bailout on 402)
  if (process.env.DEEPSEEK_API_KEY && normalizedAttachments.length === 0) {
    try {
      const deepseek = new OpenAI({
        baseURL: 'https://api.deepseek.com',
        apiKey: process.env.DEEPSEEK_API_KEY,
        timeout: 8000,
        maxRetries: 0,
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
          return finalizeResult(parsed, 'DeepSeek (deepseek-chat)');
        }
      }
      console.warn('[ZahiAgent LLM]', {
        provider: 'DeepSeek',
        model: 'deepseek-chat',
        status: 200,
        error: 'Empty or unparseable response body',
      });
    } catch (err: unknown) {
      const status = (err as { status?: number })?.status ?? 'ERR';
      console.warn('[ZahiAgent LLM]', {
        provider: 'DeepSeek',
        model: 'deepseek-chat',
        status,
        error: sanitizeLlmError(err),
      });
    }
  }

  if (normalizedAttachments.length > 0) {
    return finalizeResult(
      {
        reply:
          'المعذرة يا ' +
          user.displayName +
          '، خدمة قراءة الصور والملفات (Gemini Vision) غير متوفرة أو تعذر الوصول لها حالياً. تأكد من إعداد `GEMINI_API_KEY` وحاول مرة ثانية.',
        proposed_action: null,
        learned_rule: null,
      },
      'Zahi Live Engine'
    );
  }

  // Priority 4: 100% Live Supabase deterministic engine
  const deterministic = buildDeterministicLiveReply(effectivePrompt, liveContext, user, {
    isAdminCorrection,
    allowActionParser,
  });
  return finalizeResult(deterministic, 'Zahi Live Engine');
}

function buildPendingApprovalSummary(proposed: ProposedAgentAction, rawReply: string): string {
  const cleanReply = rawReply.trim();
  const actionType = String(proposed.action_type || '').toLowerCase();
  const payload = (proposed.payload || {}) as Record<string, unknown>;
  const extraLines: string[] = [];

  if (isCreateUserActionType(actionType)) {
    const hasQuestion = cleanReply.includes('هل تعتمد إنشاء هذا المستخدم');
    return hasQuestion
      ? toEnglishDigits(cleanReply)
      : toEnglishDigits(`${cleanReply}\n\n⏳ **بانتظار موافقتك:** هل تعتمد إنشاء هذا المستخدم؟`);
  }

  if (actionType.includes('po') || actionType.includes('purchase')) {
    const payType = String(payload.payment_type || 'آجل').trim();
    if (!cleanReply.includes(payType)) {
      extraLines.push(`• نوع السداد: ${payType}`);
    }
    if (!cleanReply.includes('3:00 PM')) {
      extraLines.push('• نافذة الاستلام: 3:00 PM - 10:00 PM KSA');
    }
  }

  const hasQuestion = cleanReply.includes('هل تعتمد تنفيذ هذا الإجراء');
  const suffixParts = [
    extraLines.length > 0 ? extraLines.join('\n') : '',
    hasQuestion ? '' : '⏳ **بانتظار موافقتك:** هل تعتمد تنفيذ هذا الإجراء؟',
  ].filter(Boolean);

  return suffixParts.length > 0
    ? toEnglishDigits(`${cleanReply}\n\n${suffixParts.join('\n')}`)
    : toEnglishDigits(cleanReply);
}

/**
 * Shared orchestrator for Web Chat (`/api/zahi-agent/chat`) and Telegram Bot (`/api/zahi-agent/telegram`).
 * Enforces: Saudi persona + Staff Directory + SOPs/Lessons + Strict Read-Immediate vs Write-Approval Gate + Vision.
 */
export async function runZahiAgentTurn(params: {
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>;
  user: AuthenticatedAgentUser;
  prompt: string;
  channel: 'web' | 'telegram';
  images?: AgentImageAttachment[];
  attachment?: { base64: string; mimeType: string; name?: string; url?: string } | null;
  attachmentUrl?: string | null;
}) {
  const { supabaseAdmin, user, prompt, channel, images, attachment } = params;
  const cleanPrompt = prompt.trim();
  const primaryImage = Array.isArray(images) && images.length > 0 ? images[0] : null;
  const resolvedAttachmentUrl =
    params.attachmentUrl || primaryImage?.url || attachment?.url || null;
  const displayAttachmentName = primaryImage?.name || attachment?.name || 'صورة/مستند';

  const userDisplayText =
    cleanPrompt ||
    (primaryImage || attachment
      ? `مرفق للتحليل: ${displayAttachmentName}`
      : 'استفسار');

  // 1. Save user's message to unified zahi_agent_messages
  await saveAgentMessageRow(supabaseAdmin, {
    userId: user.id,
    chatId: user.telegramChatId,
    sender: 'user',
    channel,
    content: userDisplayText,
    attachmentUrl: resolvedAttachmentUrl,
    actionStatus: 'none',
  });

  // 2. Load RBAC context (with staff directory & Riyadh live/scheduled consumption history), settings, messages, SOPs & Lessons
  const readOnlyActive = isZahiAgentReadOnly();
  const isAdminCorrection = user.isAdmin && detectAdminCorrectionIntent(cleanPrompt);
  const hasAttachment = Boolean(
    (Array.isArray(images) && images.length > 0) || attachment?.base64 || resolvedAttachmentUrl
  );
  const allowActionParser =
    !readOnlyActive && !isAdminCorrection && shouldAllowActionParser(cleanPrompt, hasAttachment);
  const riyadhCtx = getRiyadhDateContext();
  const isRefreshPrompt = isRefreshOrRequeryPrompt(cleanPrompt);

  let recentMessages: UnifiedAgentMessage[] = [];
  let recentDateFallbackPrompt = '';
  if (isRefreshPrompt) {
    recentMessages = await fetchUnifiedConversation(supabaseAdmin, user, 16);
    recentDateFallbackPrompt = recentMessages
      .filter((m) => m.sender === 'user')
      .slice(-4)
      .map((m) => m.content)
      .join('\n');
  }

  const [liveContext, settings, fetchedRecentMessages, learningMemory] = await Promise.all([
    buildRbacLiveContext(supabaseAdmin, user, cleanPrompt, recentDateFallbackPrompt),
    loadZahiAgentSettings(supabaseAdmin),
    isRefreshPrompt ? Promise.resolve(recentMessages) : fetchUnifiedConversation(supabaseAdmin, user, 16),
    loadAgentSopsAndLessons(supabaseAdmin),
  ]);
  recentMessages = fetchedRecentMessages;

  // 3. Generate response (Gemini Vision / Text -> OpenRouter -> DeepSeek -> Live Engine)
  const llmResult = await generateZahiAgentResponse({
    prompt: cleanPrompt,
    user,
    liveContext,
    settings,
    recentMessages,
    sops: learningMemory.sops,
    lessons: learningMemory.lessons,
    isAdminCorrection,
    riyadhContext: riyadhCtx,
    images,
    attachment,
  });

  let finalReply = toEnglishDigits(llmResult.reply);
  let pendingActionId: string | null = null;
  let actionStatus = 'none';
  let createdActionRecord: PendingActionRecord | null = null;
  let learnedLessonSaved = false;

  // 3b. Self-Learning Loop: persist admin correction into zahi_agent_lessons
  if (isAdminCorrection) {
    const prevAgentMsg =
      [...recentMessages].reverse().find((m) => m.sender !== 'user')?.content || '';
    const mistakeContext = prevAgentMsg
      ? `رد سابق: ${prevAgentMsg.slice(0, 260)} | تصحيح الأدمن: ${cleanPrompt.slice(0, 260)}`
      : `تصحيح مباشر من الأدمن: ${cleanPrompt.slice(0, 320)}`;
    const ruleToSave =
      (llmResult.learned_rule && llmResult.learned_rule.trim()) ||
      extractConciseRuleFallback(cleanPrompt);

    const savedRes = await saveAdminLearnedLesson(supabaseAdmin, {
      mistakeContext,
      correctionRule: ruleToSave,
      learnedFromUser: user.displayName || user.username,
    });

    if (savedRes.saved) {
      learnedLessonSaved = true;
      if (!finalReply.includes('تم حفظ القاعدة في ذاكرة التعلّم الدائمة')) {
        finalReply = toEnglishDigits(
          `${finalReply}\n\n✅ تم حفظ القاعدة في ذاكرة التعلّم الدائمة: «${savedRes.ruleText}»`
        );
      }
    } else if (savedRes.error) {
      finalReply = toEnglishDigits(
        `${finalReply}\n\n⚠️ تعذر حفظ القاعدة في جدول التعلّم (${savedRes.error}). يرجى التأكد من تطبيق \`add_zahi_agent_learning.sql\` في Supabase.`
      );
    }
  }

  // 4. Strict Write-Approval Gate (completely bypassed & blocked in Read-Only mode)
  if (!readOnlyActive && llmResult.proposed_action && allowActionParser) {
    const proposed = llmResult.proposed_action;

    if (!canUserExecuteActionType(user, proposed.action_type)) {
      finalReply =
        '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.';
    } else if (isCreateUserActionType(proposed.action_type)) {
      const rawPayload = (proposed.payload || {}) as Record<string, unknown>;
      const cleanUsername = toEnglishDigits(
        String(rawPayload.username || '').trim().replace(/^@+/, '').replace(/\s+/g, '')
      );
      const rawPassword = String(rawPayload.password || '').trim();
      const rawEmail = String(rawPayload.email || '').trim();
      const cleanEmail =
        rawEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawEmail) ? rawEmail : null;

      if (rawPassword) {
        finalReply = maskPasswordInText(finalReply, rawPassword);
      }

      const missingFields: string[] = [];
      if (!cleanUsername || cleanUsername.length < 2) {
        missingFields.push('اسم المستخدم (username)');
      }
      if (!rawPassword || rawPassword.length < 4) {
        missingFields.push('كلمة المرور (4 خانات على الأقل)');
      }

      if (missingFields.length > 0) {
        finalReply = toEnglishDigits(
          `أبشر يا ${user.displayName}، لتجهيز طلب إنشاء المستخدم الجديد يرجى تزويدي بالبيانات الناقصة التالية:\n- ${missingFields.join('\n- ')}`
        );
      } else if (rawEmail && !cleanEmail) {
        finalReply = `صيغة البريد الإلكتروني (${rawEmail}) غير صالحة، يرجى كتابتها بشكل صحيح أو تركها فارغة.`;
      } else {
        const escapedUsername = cleanUsername.replace(/[%_\\]/g, '\\$&');
        const { data: dupRows } = await supabaseAdmin
          .from('app_users')
          .select('id, username')
          .ilike('username', escapedUsername);
        const duplicateUser = (dupRows || []).find(
          (r) => String(r.username || '').trim().toLowerCase() === cleanUsername.toLowerCase()
        );

        if (duplicateUser) {
          finalReply = toEnglishDigits(
            `اسم المستخدم @${duplicateUser.username} مسجل مسبقاً في النظام، يرجى اختيار اسم مستخدم آخر.`
          );
        } else {
          const passwordHash = await bcrypt.hash(rawPassword, 10);
          const { role: normalizedRole, permissions: cleanPerms, jobTitleAr } =
            normalizeNewUserRoleAndPermissions(rawPayload.role, rawPayload.permissions);
          const nameAr = String(rawPayload.name_ar || cleanUsername).trim() || cleanUsername;
          const nameEn =
            String(rawPayload.name_en || nameAr || cleanUsername).trim() || cleanUsername;
          const jobTitle = String(rawPayload.job_title || jobTitleAr).trim() || jobTitleAr;

          const safeSummary = toEnglishDigits(
            `إنشاء مستخدم جديد: ${nameAr} (@${cleanUsername}) — الدور: ${normalizedRole}`
          );

          const sanitizedPayload: Record<string, unknown> = {
            user_id: user.id,
            requested_by_username: user.username,
            username: cleanUsername,
            password_hash: passwordHash,
            password_masked: '••••••',
            name_ar: nameAr,
            name_en: nameEn,
            email: cleanEmail,
            role: normalizedRole,
            job_title: jobTitle,
            permissions: cleanPerms,
            summary_ar: safeSummary,
            estimated_amount_sar: 0,
            quantity: 1,
            source_channel: channel,
          };

          const { data: pendingRow, error: insertActErr } = await supabaseAdmin
            .from('telegram_pending_actions')
            .insert({
              chat_id: user.telegramChatId ?? 0,
              executor_name: user.displayName,
              executor_role: user.role,
              action_type: 'create_user',
              payload: sanitizedPayload,
              status: 'pending',
            })
            .select('*')
            .single();

          if (insertActErr || !pendingRow) {
            finalReply = `⚠️ تعذر تسجيل طلب إنشاء المستخدم بانتظار الاعتماد: ${insertActErr?.message || 'خطأ غير متوقع'}`;
          } else {
            createdActionRecord = sanitizePendingActionForClient(
              pendingRow as PendingActionRecord
            );
            pendingActionId = (pendingRow as PendingActionRecord).id;
            actionStatus = 'pending';
            const cardDetails = toEnglishDigits(
              `تم تجهيز طلب إنشاء المستخدم الجديد للمراجعة قبل الاعتماد:\n• **الاسم:** ${nameAr}\n• **اسم المستخدم:** @${cleanUsername}\n• **الدور:** ${normalizedRole} (${jobTitle})${
                cleanEmail ? `\n• **البريد الإلكتروني:** ${cleanEmail}` : ''
              }\n• **الصلاحيات:** ${cleanPerms.join(', ')}\n• **كلمة المرور:** ••••••`
            );
            finalReply = buildPendingApprovalSummary(
              {
                action_type: 'create_user',
                summary_ar: safeSummary,
                estimated_amount_sar: 0,
                quantity: 1,
                payload: sanitizedPayload,
              },
              cardDetails
            );
          }
        }
      }
    } else {
      const estAmount = Number(proposed.estimated_amount_sar || 0);
      const estQty = Number(proposed.quantity || 0);

      const enrichedPayload: Record<string, unknown> = {
        ...(proposed.payload || {}),
        user_id: user.id,
        requested_by_username: user.username,
        summary_ar: proposed.summary_ar || proposed.payload?.summary_ar,
        estimated_amount_sar: estAmount,
        quantity: estQty,
        source_channel: channel,
      };

      const { data: pendingRow, error: insertActErr } = await supabaseAdmin
        .from('telegram_pending_actions')
        .insert({
          chat_id: user.telegramChatId ?? 0,
          executor_name: user.displayName,
          executor_role: user.role,
          action_type: proposed.action_type,
          payload: enrichedPayload,
          status: 'pending',
        })
        .select('*')
        .single();

      if (insertActErr || !pendingRow) {
        finalReply += `\n\n⚠️ تعذر تسجيل الإجراء بانتظار الاعتماد: ${insertActErr?.message || 'خطأ غير متوقع'}`;
      } else {
        createdActionRecord = sanitizePendingActionForClient(
          pendingRow as PendingActionRecord
        );
        pendingActionId = (pendingRow as PendingActionRecord).id;
        actionStatus = 'pending';
        finalReply = buildPendingApprovalSummary(proposed, finalReply);
      }
    }
  }

  // Guarantee non-empty reply on every turn (zero-silence guarantee)
  if (!finalReply || !finalReply.trim()) {
    finalReply =
      '❓ لم يتضح لي المطلوب بدقة؛ هل تقصد الاستعلام عن استهلاك تاريخ محدد أم تنفيذ إجراء في المخزون؟';
  }

  // 5. Save AI response to unified zahi_agent_messages
  const savedAgentMsg = await saveAgentMessageRow(supabaseAdmin, {
    userId: user.id,
    chatId: user.telegramChatId,
    sender: 'agent',
    channel,
    content: finalReply,
    pendingActionId,
    actionStatus,
  });

  // Skip re-fetching 60 historical messages for Telegram responses (reduces DB load);
  // for Web UI return last 20 messages.
  const refreshedMessages =
    channel === 'telegram' ? [] : await fetchUnifiedConversation(supabaseAdmin, user, 20);

  return {
    success: true,
    readOnly: readOnlyActive,
    provider: llmResult.provider,
    reply: finalReply,
    learnedLessonSaved,
    message: savedAgentMsg,
    pendingAction: readOnlyActive ? null : createdActionRecord,
    messages: refreshedMessages,
    settings,
  };
}

/**
 * Shared approval / cancellation execution handler for Web Chat (`/api/zahi-agent/actions`)
 * and Telegram inline buttons (`/api/zahi-agent/telegram`).
 */
export async function handlePendingActionDecision(params: {
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>;
  actionId: string;
  decision: 'approve' | 'cancel';
  executor: AuthenticatedAgentUser;
  channel: 'web' | 'telegram';
}): Promise<{
  httpStatus: number;
  success: boolean;
  status: string;
  message: string;
}> {
  const { supabaseAdmin, actionId, decision, executor, channel } = params;

  if (isZahiAgentReadOnly()) {
    return {
      httpStatus: 403,
      success: false,
      status: 'read_only',
      message: ZAHI_AGENT_READ_ONLY_MESSAGE,
    };
  }

  const { data: actionRow, error: fetchErr } = await supabaseAdmin
    .from('telegram_pending_actions')
    .select('*')
    .eq('id', actionId)
    .maybeSingle();

  if (fetchErr || !actionRow) {
    return {
      httpStatus: 404,
      success: false,
      status: 'not_found',
      message: 'تعذر العثور على العملية المعلقة المطلوبة.',
    };
  }

  const pendingAction = actionRow as PendingActionRecord;

  // Ownership check: non-admin users can only approve/cancel their own pending actions
  if (!executor.isAdmin) {
    const actionPayload = (pendingAction.payload || {}) as Record<string, unknown>;
    const payloadUserId = String(actionPayload.user_id || '').trim();
    const payloadReqUser = String(actionPayload.requested_by_username || '').trim().toLowerCase();
    const execNameLower = String(pendingAction.executor_name || '').trim().toLowerCase();
    const executorNames = new Set(
      [executor.displayName, executor.username]
        .map((v) => String(v || '').trim().toLowerCase())
        .filter(Boolean)
    );
    const ownsByUserId = Boolean(payloadUserId) && payloadUserId === executor.id;
    const ownsByUsername =
      Boolean(payloadReqUser) && payloadReqUser === String(executor.username || '').trim().toLowerCase();
    const ownsByLegacyMeta =
      !payloadUserId &&
      ((Boolean(execNameLower) && executorNames.has(execNameLower)) ||
        (Boolean(executor.telegramChatId) && pendingAction.chat_id === executor.telegramChatId));

    if (!ownsByUserId && !ownsByUsername && !ownsByLegacyMeta) {
      return {
        httpStatus: 403,
        success: false,
        status: 'forbidden',
        message: '⛔ عذراً، لا يمكنك اعتماد أو إلغاء عملية معلقة تخص موظفاً آخر.',
      };
    }

    if (!canUserExecuteActionType(executor, pendingAction.action_type)) {
      return {
        httpStatus: 403,
        success: false,
        status: 'forbidden',
        message:
          '⛔ عذراً، لا تملك صلاحية تنفيذ هذا الطلب أو الاطلاع على هذه البيانات حسب دورك في النظام.',
      };
    }
  }

  if (String(pendingAction.status || '').toLowerCase() !== 'pending') {
    await supabaseAdmin
      .from('zahi_agent_messages')
      .update({ action_status: pendingAction.status })
      .eq('pending_action_id', actionId);

    return {
      httpStatus: 200,
      success: true,
      status: pendingAction.status,
      message: 'تمت معالجة هذه العملية مسبقاً.',
    };
  }

  if (decision === 'cancel') {
    const cleanCancelledPayload =
      pendingAction.payload && typeof pendingAction.payload === 'object'
        ? { ...pendingAction.payload }
        : null;
    if (cleanCancelledPayload) {
      delete cleanCancelledPayload.password;
      delete cleanCancelledPayload.password_hash;
    }

    await supabaseAdmin
      .from('telegram_pending_actions')
      .update(
        cleanCancelledPayload
          ? { status: 'cancelled', payload: cleanCancelledPayload }
          : { status: 'cancelled' }
      )
      .eq('id', actionId);

    await supabaseAdmin
      .from('zahi_agent_messages')
      .update({ action_status: 'cancelled' })
      .eq('pending_action_id', actionId);

    await saveAgentMessageRow(supabaseAdmin, {
      userId: executor.id,
      chatId: executor.telegramChatId,
      sender: 'agent',
      channel,
      content: `تم إلغاء العملية بناءً على طلب ${executor.displayName}.`,
      actionStatus: 'none',
    });

    try {
      revalidatePath('/');
    } catch {
      // safe in webhook context
    }

    return {
      httpStatus: 200,
      success: true,
      status: 'cancelled',
      message: 'تم إلغاء العملية ومزامنة الحالة.',
    };
  }

  const result = await executePendingActionViaRpc(
    supabaseAdmin,
    {
      ...pendingAction,
      payload: {
        ...(pendingAction.payload || {}),
        source_channel: channel,
      },
    },
    executor
  );

  await saveAgentMessageRow(supabaseAdmin, {
    userId: executor.id,
    chatId: executor.telegramChatId,
    sender: 'agent',
    channel,
    content: result.success
      ? `✅ تم الاعتماد والتنفيذ: ${result.message}`
      : `⚠️ تعذر التنفيذ: ${result.message}`,
    actionStatus: 'none',
  });

  try {
    revalidatePath('/');
    revalidatePath('/inventory');
    revalidatePath('/suppliers');
    revalidatePath('/office-360');
    revalidatePath('/communications');
  } catch {
    // safe in webhook context
  }

  return {
    httpStatus: 200,
    success: result.success,
    status: result.status,
    message: result.message,
  };
}
