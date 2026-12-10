import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { compareItemCodes, CARTON_SIZES } from '@/constants/inventoryCodes';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';
import { toEnglishDigits } from '@/lib/telegramLinking';
import { logSystemAction } from '@/lib/auditLog';

dayjs.extend(utc);
dayjs.extend(timezone);

const SAUDI_TZ = 'Asia/Riyadh';
const CUTOFF_DATE_YMD = '2026-11-07';
const DEFAULT_BASELINE_START_ISO = '2026-11-07T00:00:00+03:00';
const ALLOWED_ROLES = new Set(['ADMIN', 'SUPERADMIN', 'INVENTORY', 'STAFF']);

export interface StocktakeComputedItem {
  item_code: string;
  item_name_ar: string;
  item_name_en: string;
  units_per_carton: number;
  main_stock: number;
  production_stock: number;
  manual_additions: number;
  consumed_in_period: number;
  transfers_out: number;
  total_expected_stock: number;
  current_stock: number;
  is_admin_only?: boolean;
}

export interface StocktakeSessionItemRow {
  id: string;
  session_id: string;
  item_code: string;
  item_name_ar?: string;
  opening_stock: number;
  manual_additions: number;
  transfers_out: number;
  manual_deductions: number;
  expected_main_stock: number;
  actual_counted_stock: number;
  variance: number;
  created_at?: string;
}

export interface StocktakeSessionRecord {
  id: string;
  session_code: string;
  period_start: string;
  period_end: string;
  performed_by: string;
  notes: string | null;
  created_at: string;
  items: StocktakeSessionItemRow[];
}

function resolveSessionActor(session: { user?: Record<string, unknown> } | null): {
  authenticated: boolean;
  authorized: boolean;
  userId: string | null;
  username: string;
  displayName: string;
  role: string;
} {
  if (!session?.user) {
    return {
      authenticated: false,
      authorized: false,
      userId: null,
      username: '',
      displayName: '',
      role: '',
    };
  }

  const u = session.user;
  const role = String(u.role || '').trim().toUpperCase();
  const perms = normalizePermissions(u.permissions, u.allowed_sections);
  const authorized =
    isAdminRole(role) || ALLOWED_ROLES.has(role) || perms.includes('inventory');

  const userId = typeof u.id === 'string' && u.id.trim() ? u.id.trim() : null;
  const username = String(u.username || u.email || u.name || 'user').trim();
  const displayName = String(u.name_ar || u.name_en || u.name || username).trim();

  return {
    authenticated: true,
    authorized,
    userId,
    username,
    displayName,
    role,
  };
}

function parseBoundaryDate(raw: string | null | undefined, bound: 'start' | 'end'): string | null {
  if (!raw) return null;
  const clean = toEnglishDigits(raw).trim();
  if (!clean) return null;

  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const suffix = bound === 'start' ? 'T00:00:00+03:00' : 'T23:59:59.999+03:00';
    const parsed = Date.parse(`${clean}${suffix}`);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
  }

  const ts = Date.parse(clean);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : null;
}

async function computeStocktakeBookSnapshot(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  periodStartIso: string,
  periodEndIso: string,
  includeAdminOnly = true
): Promise<{
  items: StocktakeComputedItem[];
  hiddenAdminCodes: Set<string>;
}> {
  const toDateYmd = dayjs(periodEndIso).tz(SAUDI_TZ).format('YYYY-MM-DD');

  const [itemsRes, adjustmentsRes, transfersRes, consumptionRes] = await Promise.all([
    supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, item_name_en, main_stock, production_stock, current_stock, units_per_carton, is_admin_only'),
    supabaseAdmin
      .from('manual_adjustments_log')
      .select('item_code, adjustment_type, quantity, created_at')
      .gte('created_at', periodStartIso)
      .lte('created_at', periodEndIso),
    supabaseAdmin
      .from('internal_transfers_log')
      .select('*')
      .gte('created_at', periodStartIso)
      .lte('created_at', periodEndIso),
    toDateYmd >= CUTOFF_DATE_YMD
      ? supabaseAdmin
          .from('inventory_consumption_history')
          .select('item_code, target_date, quantity_consumed, created_at')
          .gte('target_date', CUTOFF_DATE_YMD)
          .gte('created_at', periodStartIso)
          .lte('created_at', periodEndIso)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (itemsRes.error) {
    throw new Error(`تعذر جلب قائمة أصناف المخزون: ${itemsRes.error.message}`);
  }
  if (adjustmentsRes.error) {
    throw new Error(`تعذر جلب سجل التعديلات اليدوية: ${adjustmentsRes.error.message}`);
  }
  if (transfersRes.error) {
    throw new Error(`تعذر جلب سجل التحويلات الداخلية: ${transfersRes.error.message}`);
  }
  if (consumptionRes.error) {
    throw new Error(`تعذر جلب سجل الاستهلاك اليومي: ${consumptionRes.error.message}`);
  }

  const additionsMap = new Map<string, number>();
  const deductionsMap = new Map<string, number>();
  const transfersMap = new Map<string, number>();
  const consumptionMap = new Map<string, number>();

  for (const row of (adjustmentsRes.data || []) as Array<Record<string, unknown>>) {
    const code = String(row.item_code || '').trim().toUpperCase();
    if (!code) continue;
    const adjType = String(row.adjustment_type || '').trim().toLowerCase();
    const qty = Math.round(Math.max(0, Number(row.quantity || 0)));
    if (qty <= 0) continue;

    if (adjType === 'add') {
      additionsMap.set(code, (additionsMap.get(code) || 0) + qty);
    } else if (adjType === 'deduct') {
      deductionsMap.set(code, (deductionsMap.get(code) || 0) + qty);
    }
  }

  for (const row of (transfersRes.data || []) as Array<Record<string, unknown>>) {
    const code = String(row.item_code || '').trim().toUpperCase();
    if (!code) continue;
    const rawPieces =
      row.pieces_quantity ??
      row.quantity_units ??
      row.units ??
      row.quantity_pieces ??
      row.total_units ??
      row.quantity ??
      0;
    const pieces = Math.round(Math.max(0, Number(rawPieces || 0)));
    if (pieces <= 0) continue;

    transfersMap.set(code, (transfersMap.get(code) || 0) + pieces);
  }

  for (const row of (consumptionRes.data || []) as Array<Record<string, unknown>>) {
    const code = String(row.item_code || '').trim().toUpperCase();
    if (!code) continue;
    const consumed = Math.round(Math.max(0, Number(row.quantity_consumed || 0)));
    if (consumed <= 0) continue;

    consumptionMap.set(code, (consumptionMap.get(code) || 0) + consumed);
  }

  const rawDbItems = (itemsRes.data || []) as Array<Record<string, unknown>>;
  const hiddenAdminCodes = new Set(
    rawDbItems
      .filter((row) => row.is_admin_only === true)
      .map((row) => String(row.item_code || '').trim().toUpperCase())
      .filter(Boolean)
  );

  const visibleDbItems = includeAdminOnly
    ? rawDbItems
    : rawDbItems.filter((row) => row.is_admin_only !== true);

  const sortedItems = [...visibleDbItems].sort((a, b) =>
    compareItemCodes(String(a.item_code || ''), String(b.item_code || ''))
  );

  const computedItems: StocktakeComputedItem[] = sortedItems.map((item) => {
    const code = String(item.item_code || '').trim().toUpperCase();
    const main_stock = Math.round(Number(item.main_stock ?? 0));
    const production_stock = Math.round(Number(item.production_stock ?? 0));
    const manual_additions = additionsMap.get(code) || 0;
    const manual_deductions = deductionsMap.get(code) || 0;
    const transfers_out = transfersMap.get(code) || 0;
    const consumed_in_period = (consumptionMap.get(code) || 0) + manual_deductions;

    // Whole-facility expected stock across Main Warehouse + Production Stock
    const total_expected_stock = main_stock + production_stock;

    const rawPerCarton = Number(item.units_per_carton);
    const units_per_carton =
      Number.isFinite(rawPerCarton) && rawPerCarton > 0
        ? Math.round(rawPerCarton)
        : CARTON_SIZES[code] || 1;

    return {
      item_code: code,
      item_name_ar: String(item.item_name_ar || code),
      item_name_en: String(item.item_name_en || code),
      units_per_carton,
      main_stock,
      production_stock,
      manual_additions,
      consumed_in_period,
      transfers_out,
      total_expected_stock,
      current_stock: Math.round(Number(item.current_stock ?? 0)),
      is_admin_only: Boolean(item.is_admin_only),
    };
  });

  return { items: computedItems, hiddenAdminCodes };
}

async function fetchStocktakeSessionsHistory(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  itemNameMap: Map<string, string>
): Promise<StocktakeSessionRecord[]> {
  const { data: sessionsData, error: sessionsErr } = await supabaseAdmin
    .from('stocktake_sessions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (sessionsErr) {
    throw new Error(`تعذر جلب سجل جلسات الجرد السابقة: ${sessionsErr.message}`);
  }

  // Exclude internal period-reset baseline markers (RESET-*) from visible stocktake history
  const sessionsList = ((sessionsData || []) as Array<Record<string, unknown>>)
    .filter((s) => !String(s.session_code || '').trim().toUpperCase().startsWith('RESET-'))
    .slice(0, 50);
  if (sessionsList.length === 0) return [];

  const sessionIds = sessionsList
    .map((s) => String(s.id || '').trim())
    .filter(Boolean);

  const itemsBySession = new Map<string, StocktakeSessionItemRow[]>();

  if (sessionIds.length > 0) {
    const { data: itemsData, error: itemsErr } = await supabaseAdmin
      .from('stocktake_items')
      .select('*')
      .in('session_id', sessionIds);

    if (itemsErr) {
      throw new Error(`تعذر جلب تفاصيل أصناف الجرد السابق: ${itemsErr.message}`);
    }

    for (const row of (itemsData || []) as Array<Record<string, unknown>>) {
      const sid = String(row.session_id || '').trim();
      if (!sid) continue;
      const code = String(row.item_code || '').trim().toUpperCase();
      const entry: StocktakeSessionItemRow = {
        id: String(row.id || ''),
        session_id: sid,
        item_code: code,
        item_name_ar: itemNameMap.get(code) || code,
        opening_stock: Math.round(Number(row.opening_stock ?? 0)),
        manual_additions: Math.round(Number(row.manual_additions ?? 0)),
        transfers_out: Math.round(Number(row.transfers_out ?? 0)),
        manual_deductions: Math.round(Number(row.manual_deductions ?? 0)),
        expected_main_stock: Math.round(Number(row.expected_main_stock ?? 0)),
        actual_counted_stock: Math.round(Number(row.actual_counted_stock ?? 0)),
        variance: Math.round(Number(row.variance ?? 0)),
        created_at: row.created_at ? String(row.created_at) : undefined,
      };
      const existing = itemsBySession.get(sid) || [];
      existing.push(entry);
      itemsBySession.set(sid, existing);
    }
  }

  return sessionsList.map((s) => {
    const sid = String(s.id || '');
    const sessionItems = [...(itemsBySession.get(sid) || [])].sort((a, b) =>
      compareItemCodes(a.item_code, b.item_code)
    );
    return {
      id: sid,
      session_code: String(s.session_code || ''),
      period_start: String(s.period_start || ''),
      period_end: String(s.period_end || ''),
      performed_by: String(s.performed_by || ''),
      notes: s.notes ? String(s.notes) : null,
      created_at: String(s.created_at || ''),
      items: sessionItems,
    };
  });
}

export async function GET(req: NextRequest) {
  try {
    const session = (await getServerSession(authOptions).catch(() => null)) as
      | { user?: Record<string, unknown> }
      | null;
    const actor = resolveSessionActor(session);

    if (!actor.authenticated) {
      return NextResponse.json(
        { error: 'غير مصرح لك بعرض جرد المستودع. يرجى تسجيل الدخول أولاً.' },
        { status: 401 }
      );
    }
    if (!actor.authorized) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية الوصول لقسم المخزون والجرد.' },
        { status: 403 }
      );
    }

    const isAdmin = isAdminRole(actor.role);
    const supabaseAdmin = getSupabaseAdmin();

    // Find latest stocktake session (including RESET-* baseline markers) to establish default `from` boundary
    const { data: latestSession } = await supabaseAdmin
      .from('stocktake_sessions')
      .select('id, created_at, period_end')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const { searchParams } = new URL(req.url);
    const parsedFrom = parseBoundaryDate(searchParams.get('from'), 'start');
    const parsedTo = parseBoundaryDate(searchParams.get('to'), 'end');

    const latestBaselineRaw = latestSession?.created_at;
    const defaultFromIso = latestBaselineRaw
      ? new Date(String(latestBaselineRaw)).toISOString()
      : new Date(DEFAULT_BASELINE_START_ISO).toISOString();

    const periodStartIso = parsedFrom || defaultFromIso;
    const rawPeriodEndIso = parsedTo || new Date().toISOString();
    const periodEndIso =
      !parsedTo && rawPeriodEndIso < periodStartIso ? periodStartIso : rawPeriodEndIso;

    const { items, hiddenAdminCodes } = await computeStocktakeBookSnapshot(
      supabaseAdmin,
      periodStartIso,
      periodEndIso,
      isAdmin
    );

    const itemNameMap = new Map<string, string>();
    for (const it of items) {
      itemNameMap.set(it.item_code, it.item_name_ar);
    }

    const [sessions, staffRes] = await Promise.all([
      fetchStocktakeSessionsHistory(supabaseAdmin, itemNameMap),
      supabaseAdmin
        .from('app_users')
        .select('id, username, name_ar, name_en, job_title')
        .order('username', { ascending: true })
        .then(
          (r) => r,
          () => ({ data: null, error: null })
        ),
    ]);

    const staffUsers = ((staffRes.data || []) as Array<Record<string, unknown>>).map((u) => ({
      id: String(u.id || ''),
      username: String(u.username || ''),
      name_ar: u.name_ar ? String(u.name_ar) : null,
      name_en: u.name_en ? String(u.name_en) : null,
      job_title: u.job_title ? String(u.job_title) : null,
    }));

    const fromDate = dayjs(periodStartIso).tz(SAUDI_TZ).format('YYYY-MM-DD');
    const toDate = dayjs(periodEndIso).tz(SAUDI_TZ).format('YYYY-MM-DD');

    // Blind Stocktake Protection: strip book-balance & variance numbers for non-admin staff
    const exposedItems = isAdmin
      ? items
      : items.map((it) => ({
          item_code: it.item_code,
          item_name_ar: it.item_name_ar,
          item_name_en: it.item_name_en,
          units_per_carton: it.units_per_carton,
          main_stock: null,
          production_stock: null,
          manual_additions: null,
          consumed_in_period: null,
          transfers_out: null,
          total_expected_stock: null,
          current_stock: null,
          is_admin_only: false,
        }));

    const exposedSessions = isAdmin
      ? sessions
      : sessions.map((s) => ({
          ...s,
          items: s.items
            .filter(
              (row) => !hiddenAdminCodes.has(String(row.item_code || '').trim().toUpperCase())
            )
            .map((row) => ({
              id: row.id,
              session_id: row.session_id,
              item_code: row.item_code,
              item_name_ar: row.item_name_ar,
              opening_stock: null,
              manual_additions: null,
              transfers_out: null,
              manual_deductions: null,
              expected_main_stock: null,
              actual_counted_stock: row.actual_counted_stock,
              variance: null,
              created_at: row.created_at,
            })),
        }));

    return NextResponse.json(
      {
        success: true,
        is_admin: isAdmin,
        period_start: periodStartIso,
        period_end: periodEndIso,
        from_date: fromDate,
        to_date: toDate,
        items: exposedItems,
        sessions: exposedSessions,
        staffUsers,
      },
      { status: 200 }
    );
  } catch (err: unknown) {
    console.error('[GET /api/inventory/stocktake] Error:', err);
    const message = err instanceof Error ? err.message : 'تعذر حساب بيانات الجرد الرقابي.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

interface StocktakePostItemInput {
  item_code?: unknown;
  cartons?: unknown;
  loose_pieces?: unknown;
  actual_counted_stock?: unknown;
}

export async function POST(req: NextRequest) {
  try {
    const session = (await getServerSession(authOptions).catch(() => null)) as
      | { user?: Record<string, unknown> }
      | null;
    const actor = resolveSessionActor(session);

    if (!actor.authenticated) {
      return NextResponse.json(
        { error: 'غير مصرح لك بحفظ تقرير الجرد. يرجى تسجيل الدخول أولاً.' },
        { status: 401 }
      );
    }
    if (!actor.authorized) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية حفظ تقارير جرد المخزون.' },
        { status: 403 }
      );
    }

    let body: Record<string, unknown>;
    try {
      body = (await req.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json({ error: 'صيغة البيانات المرسلة غير صالحة.' }, { status: 400 });
    }

    const isAdmin = isAdminRole(actor.role);
    const supabaseAdmin = getSupabaseAdmin();

    // Admin-only period activity reset (inserts baseline marker without touching inventory_items)
    if (body.action === 'reset_period') {
      if (!isAdmin) {
        return NextResponse.json(
          { error: 'تصفير حركة الفترة متاح لمدير النظام فقط (ADMIN / SUPERADMIN).' },
          { status: 403 }
        );
      }

      const nowIso = new Date().toISOString();
      const resetSessionCode = `RESET-${Date.now()}`;
      const performedBy = actor.displayName || actor.username;

      const { data: resetRow, error: resetErr } = await supabaseAdmin
        .from('stocktake_sessions')
        .insert({
          session_code: resetSessionCode,
          period_start: nowIso,
          period_end: nowIso,
          performed_by: performedBy,
          notes: 'تصفير حركة الفترة قبل الجرد',
        })
        .select('id, session_code, created_at, period_start, period_end')
        .single();

      if (resetErr || !resetRow) {
        return NextResponse.json(
          {
            error: `تعذر تصفير حركة الفترة في قاعدة البيانات: ${
              resetErr?.message || 'خطأ غير معروف'
            }`,
          },
          { status: 500 }
        );
      }

      await logSystemAction({
        user_id: actor.userId,
        username: actor.username,
        employee_name: performedBy,
        module: 'inventory',
        action_type: 'audit',
        entity_ref: resetSessionCode,
        summary_ar: 'تصفير حركة الفترة قبل الجرد (بدون تعديل أرصدة المخزون)',
        details: {
          action: 'reset_period',
          session_code: resetSessionCode,
          reset_at: resetRow.created_at || nowIso,
          read_only_stock: true,
        },
        source: 'web',
      });

      return NextResponse.json({
        success: true,
        session_code: resetRow.session_code,
        reset_at: resetRow.created_at || nowIso,
        message: 'تم تصفير حركة الفترة بنجاح (+0 إدخال / -0 استهلاك).',
      });
    }

    const rawItems = Array.isArray(body.items)
      ? (body.items as StocktakePostItemInput[])
      : [];

    if (rawItems.length === 0) {
      return NextResponse.json(
        { error: 'يرجى إدخال الجرد الفعلي لصنف واحد على الأقل قبل حفظ التقرير.' },
        { status: 400 }
      );
    }

    // Determine exact [period_start, period_end]
    const { data: latestSession } = await supabaseAdmin
      .from('stocktake_sessions')
      .select('id, created_at, period_end')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    const latestBaselineRaw = latestSession?.created_at;
    const defaultFromIso = latestBaselineRaw
      ? new Date(String(latestBaselineRaw)).toISOString()
      : new Date(DEFAULT_BASELINE_START_ISO).toISOString();

    const periodStartIso =
      parseBoundaryDate(
        typeof body.period_start === 'string' ? body.period_start : null,
        'start'
      ) || defaultFromIso;
    const rawPeriodEndIso = parseBoundaryDate(
      typeof body.period_end === 'string' ? body.period_end : null,
      'end'
    );
    const nowMs = Date.now();
    // Cap period_end at current timestamp so it sets an accurate baseline for the next stocktake cycle
    const periodEndIso =
      rawPeriodEndIso && Date.parse(rawPeriodEndIso) < nowMs
        ? rawPeriodEndIso
        : new Date(nowMs).toISOString();

    // STRICT READ-ONLY BOOK CALCULATION: never mutates inventory_items
    const actorIsAdmin = isAdminRole(actor.role);
    const { items: bookItems } = await computeStocktakeBookSnapshot(
      supabaseAdmin,
      periodStartIso,
      periodEndIso,
      actorIsAdmin
    );
    const bookMap = new Map<string, StocktakeComputedItem>();
    for (const bi of bookItems) {
      bookMap.set(bi.item_code, bi);
    }

    const itemsToInsert: Array<{
      item_code: string;
      opening_stock: number;
      manual_additions: number;
      transfers_out: number;
      manual_deductions: number;
      expected_main_stock: number;
      actual_counted_stock: number;
      variance: number;
    }> = [];

    const seenCodes = new Set<string>();
    for (const raw of rawItems) {
      const code = String(raw.item_code ?? '')
        .trim()
        .toUpperCase();
      if (!code || seenCodes.has(code)) continue;
      const book = bookMap.get(code);
      if (!book) continue;

      let actualCounted: number;
      if (
        raw.actual_counted_stock !== undefined &&
        raw.actual_counted_stock !== null &&
        String(raw.actual_counted_stock).trim() !== ''
      ) {
        const parsedActual = Number(toEnglishDigits(String(raw.actual_counted_stock)));
        if (!Number.isFinite(parsedActual) || parsedActual < 0) continue;
        actualCounted = Math.round(parsedActual);
      } else {
        const cartons = Math.max(
          0,
          Number(toEnglishDigits(String(raw.cartons ?? 0))) || 0
        );
        const loose = Math.max(
          0,
          Number(toEnglishDigits(String(raw.loose_pieces ?? 0))) || 0
        );
        actualCounted = Math.round(cartons * book.units_per_carton + loose);
      }

      seenCodes.add(code);
      const variance = actualCounted - book.total_expected_stock;

      itemsToInsert.push({
        item_code: code,
        opening_stock: book.main_stock,
        manual_additions: book.manual_additions,
        transfers_out: book.transfers_out,
        manual_deductions: book.consumed_in_period,
        expected_main_stock: book.total_expected_stock,
        actual_counted_stock: actualCounted,
        variance,
      });
    }

    if (itemsToInsert.length === 0) {
      return NextResponse.json(
        { error: 'لم يتم العثور على أصناف صالحة لحفظ تقرير الجرد.' },
        { status: 400 }
      );
    }

    const sessionCode = toEnglishDigits(
      `ST-${dayjs().tz(SAUDI_TZ).format('YYYYMMDD-HHmmss')}`
    );
    const performedBy =
      typeof body.performed_by === 'string' && body.performed_by.trim()
        ? body.performed_by.trim()
        : actor.displayName || actor.username;
    const cleanNotes =
      typeof body.notes === 'string' && body.notes.trim() ? body.notes.trim() : null;

    // 1. Insert stocktake_sessions row
    const { data: insertedSession, error: sessionErr } = await supabaseAdmin
      .from('stocktake_sessions')
      .insert({
        session_code: sessionCode,
        period_start: periodStartIso,
        period_end: periodEndIso,
        performed_by: performedBy,
        notes: cleanNotes,
      })
      .select('*')
      .single();

    if (sessionErr || !insertedSession) {
      return NextResponse.json(
        {
          error: `تعذر حفظ جلسة الجرد في قاعدة البيانات: ${
            sessionErr?.message || 'خطأ غير معروف'
          }`,
        },
        { status: 500 }
      );
    }

    // 2. Insert stocktake_items rows
    const rowsWithSession = itemsToInsert.map((row) => ({
      session_id: insertedSession.id,
      ...row,
    }));

    const { data: insertedItems, error: itemsErr } = await supabaseAdmin
      .from('stocktake_items')
      .insert(rowsWithSession)
      .select('*');

    if (itemsErr) {
      // Roll back orphan session header so partial records never remain
      await supabaseAdmin
        .from('stocktake_sessions')
        .delete()
        .eq('id', insertedSession.id);

      return NextResponse.json(
        { error: `تعذر حفظ تفاصيل أصناف الجرد: ${itemsErr.message}` },
        { status: 500 }
      );
    }

    const itemNameMap = new Map<string, string>();
    for (const bi of bookItems) {
      itemNameMap.set(bi.item_code, bi.item_name_ar);
    }

    const totalVariance = itemsToInsert.reduce((sum, r) => sum + r.variance, 0);
    const shortageCount = itemsToInsert.filter((r) => r.variance < 0).length;
    const surplusCount = itemsToInsert.filter((r) => r.variance > 0).length;
    const exactCount = itemsToInsert.filter((r) => r.variance === 0).length;

    // 3. Log audit trail entry (NEVER mutates inventory_items)
    await logSystemAction({
      user_id: actor.userId,
      username: actor.username,
      employee_name: performedBy,
      module: 'inventory',
      action_type: 'audit',
      entity_ref: sessionCode,
      summary_ar: 'حفظ جلسة جرد للمستودع الرئيسي بدون تعديل الأرصدة',
      details: {
        session_id: insertedSession.id,
        session_code: sessionCode,
        period_start: periodStartIso,
        period_end: periodEndIso,
        items_count: itemsToInsert.length,
        exact_matches: exactCount,
        shortage_items: shortageCount,
        surplus_items: surplusCount,
        total_variance: totalVariance,
        notes: cleanNotes,
      },
      source: 'web',
    });

    const formattedItems: StocktakeSessionItemRow[] = (
      (insertedItems || rowsWithSession) as Array<Record<string, unknown>>
    )
      .map((r) => {
        const code = String(r.item_code || '').trim().toUpperCase();
        return {
          id: String(r.id || ''),
          session_id: String(insertedSession.id),
          item_code: code,
          item_name_ar: itemNameMap.get(code) || code,
          opening_stock: Math.round(Number(r.opening_stock ?? 0)),
          manual_additions: Math.round(Number(r.manual_additions ?? 0)),
          transfers_out: Math.round(Number(r.transfers_out ?? 0)),
          manual_deductions: Math.round(Number(r.manual_deductions ?? 0)),
          expected_main_stock: Math.round(Number(r.expected_main_stock ?? 0)),
          actual_counted_stock: Math.round(Number(r.actual_counted_stock ?? 0)),
          variance: Math.round(Number(r.variance ?? 0)),
          created_at: r.created_at ? String(r.created_at) : undefined,
        };
      })
      .sort((a, b) => compareItemCodes(a.item_code, b.item_code));

    const savedSession: StocktakeSessionRecord = {
      id: String(insertedSession.id),
      session_code: String(insertedSession.session_code || sessionCode),
      period_start: String(insertedSession.period_start || periodStartIso),
      period_end: String(insertedSession.period_end || periodEndIso),
      performed_by: String(insertedSession.performed_by || performedBy),
      notes: insertedSession.notes ? String(insertedSession.notes) : null,
      created_at: String(insertedSession.created_at || new Date().toISOString()),
      items: formattedItems,
    };

    const responseSession = isAdmin
      ? savedSession
      : {
          ...savedSession,
          items: savedSession.items.map((row) => ({
            id: row.id,
            session_id: row.session_id,
            item_code: row.item_code,
            item_name_ar: row.item_name_ar,
            opening_stock: null,
            manual_additions: null,
            transfers_out: null,
            manual_deductions: null,
            expected_main_stock: null,
            actual_counted_stock: row.actual_counted_stock,
            variance: null,
            created_at: row.created_at,
          })),
        };

    return NextResponse.json(
      {
        success: true,
        session: responseSession,
        message: 'تم حفظ الجرد بنجاح ✅',
      },
      { status: 201 }
    );
  } catch (err: unknown) {
    console.error('[POST /api/inventory/stocktake] Error:', err);
    const message = err instanceof Error ? err.message : 'حدث خطأ غير متوقع أثناء حفظ تقرير الجرد.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
