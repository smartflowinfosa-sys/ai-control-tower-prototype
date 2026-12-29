import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { isAdminRole } from '@/lib/permissions';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  getRiyadhTodayIso,
  getRiyadhMonthBoundaries,
  toRiyadhDateIso,
  isActiveOrConfirmedStatus,
  isSubscriptionActive,
  type TechrarSubscriptionRow,
} from '@/lib/techrar-subscriptions';

interface SummaryAndFilterRow {
  status: string | null;
  plan_name_ar: string | null;
  plan_name_en: string | null;
  restaurant_name_ar: string | null;
  restaurant_name_en: string | null;
  app_id: number | null;
  source: string | null;
  channel: string | null;
  purchased_days: number | null;
  num_of_days: number | null;
  city_id: number | null;
  start_date: string | null;
  end_date: string | null;
  num_of_remaining_days: number | null;
  paused_days: number | null;
  is_deleted: boolean | null;
  is_first_subscription: boolean | null;
  auto_renew: boolean | null;
  techrar_created_at: string | null;
  synced_at: string | null;
}

export interface OperationalBreakdown {
  allConfirmed: number;
  trulyRunningToday: number;
  notStartedYetFuture: number;
  confirmedZeroRemaining: number;
  confirmedWithPausedDays: number;
}

export interface TopPlanItem {
  name: string;
  days: number | null;
  count: number;
}

export interface ChartSeriesPoint {
  key: string;
  label: string;
  total: number;
  active: number;
}

function daysBetweenIso(fromIso: string, toIso: string): number {
  const a = Date.parse(`${fromIso}T00:00:00Z`);
  const b = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

function formatChartBucketLabel(key: string, granularity: 'month' | 'day'): string {
  const parts = key.split('-');
  if (granularity === 'month' && parts.length === 2) {
    return `${parts[0]}-${parts[1]}`;
  }
  if (granularity === 'day' && parts.length === 3) {
    return `${parts[2]}/${parts[1]}`;
  }
  return key;
}

const DATE_FIELD_MAP: Record<string, 'techrar_created_at' | 'start_date' | 'end_date'> = {
  created_at: 'techrar_created_at',
  techrar_created_at: 'techrar_created_at',
  start_date: 'start_date',
  end_date: 'end_date',
};

function sanitizeIlikeValue(raw: string): string {
  return raw.replace(/[,%()\\]/g, ' ').trim();
}

async function fetchAllNonDeletedMetaRows(): Promise<SummaryAndFilterRow[]> {
  const supabase = getSupabaseAdmin();
  const pageSize = 1000;
  let offset = 0;
  const rows: SummaryAndFilterRow[] = [];

  while (true) {
    const { data, error } = await supabase
      .from('techrar_subscriptions')
      .select(
        'status, plan_name_ar, plan_name_en, restaurant_name_ar, restaurant_name_en, app_id, source, channel, purchased_days, num_of_days, city_id, start_date, end_date, num_of_remaining_days, paused_days, is_deleted, is_first_subscription, auto_renew, techrar_created_at, synced_at'
      )
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('techrar_id', { ascending: false })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed reading techrar_subscriptions metadata: ${error.message}`);
    }

    const batch = (data || []) as SummaryAndFilterRow[];
    rows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return rows;
}

export async function GET(request: Request) {
  try {
    // 1. Strict Admin-only session guard
    const session = await getServerSession(authOptions);
    if (!session) {
      return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
    }
    const role = (session.user as { role?: string } | undefined)?.role;
    if (!isAdminRole(role)) {
      return NextResponse.json(
        { success: false, error: 'Forbidden: Admin access required' },
        { status: 403 }
      );
    }

    const { searchParams } = new URL(request.url);
    const pageRaw = Number(searchParams.get('page') || '1');
    const pageSizeRaw = Number(searchParams.get('pageSize') || '50');
    const page = Number.isFinite(pageRaw) && pageRaw >= 1 ? Math.trunc(pageRaw) : 1;
    const pageSize =
      Number.isFinite(pageSizeRaw) && pageSizeRaw >= 1
        ? Math.min(2000, Math.trunc(pageSizeRaw))
        : 50;

    const search = (searchParams.get('search') || '').trim();
    const statusParam = (searchParams.get('status') || '').trim();
    const planParam = (searchParams.get('plan') || '').trim();
    const cityIdParam = (searchParams.get('cityId') || '').trim();
    const restaurantParam = (searchParams.get('restaurant') || '').trim();
    const appSourceParam = (searchParams.get('appSource') || '').trim();
    const sourceParam = (searchParams.get('source') || '').trim();
    const channelParam = (searchParams.get('channel') || '').trim();
    const serviceTypeParam = (searchParams.get('serviceType') || '').trim();
    const isFirstParam = (searchParams.get('isFirst') || '').trim();
    const hasTransferredParam = (searchParams.get('hasTransferred') || '').trim();
    const pausedDaysParam = (searchParams.get('pausedDays') || '').trim();
    const autoExpiredParam = (searchParams.get('autoExpired') || '').trim();
    const createdDateParam = (searchParams.get('createdDate') || '').trim();
    const startFromParam = (searchParams.get('startFrom') || '').trim();
    const startToParam = (searchParams.get('startTo') || '').trim();
    const endFromParam = (searchParams.get('endFrom') || '').trim();
    const endToParam = (searchParams.get('endTo') || '').trim();
    const fromDate = (searchParams.get('fromDate') || '').trim();
    const toDate = (searchParams.get('toDate') || '').trim();
    const dateFieldKey = (searchParams.get('dateField') || 'created_at').trim().toLowerCase();
    const dateColumn = DATE_FIELD_MAP[dateFieldKey] || 'techrar_created_at';
    const summaryOnly = searchParams.get('summaryOnly') === 'true';

    const supabase = getSupabaseAdmin();

    // 2. Load metadata rows + recent daily snapshots in parallel
    const [metaRows, snapshotsRes] = await Promise.all([
      fetchAllNonDeletedMetaRows(),
      supabase
        .from('daily_subscriptions_snapshot')
        .select('*')
        .order('snapshot_date', { ascending: false })
        .limit(30),
    ]);

    const snapshotListDesc = !snapshotsRes.error && Array.isArray(snapshotsRes.data)
      ? snapshotsRes.data
      : [];
    const snapshot = snapshotListDesc[0] ?? null;
    const snapshotHistory = [...snapshotListDesc].reverse();
    const todayIso = getRiyadhTodayIso();
    const { currentMonthEnd, nextMonthStart, nextMonthEnd } = getRiyadhMonthBoundaries(todayIso);

    // Distinct filter options across all non-deleted rows
    const statusesSet = new Set<string>();
    const plansSet = new Set<string>();
    const cityIdsSet = new Set<number>();
    const restaurantsSet = new Set<string>();
    const appIdsSet = new Set<number>();
    const sourcesSet = new Set<string>();
    const channelsSet = new Set<string>();
    let lastSyncedAt: string | null = null;

    // Operational breakdown across ALL non-deleted rows (strictly ignoring fromDate/toDate filter)
    const operationalBreakdown: OperationalBreakdown = {
      allConfirmed: 0,
      trulyRunningToday: 0,
      notStartedYetFuture: 0,
      confirmedZeroRemaining: 0,
      confirmedWithPausedDays: 0,
    };

    for (const r of metaRows) {
      if (r.status) statusesSet.add(r.status);
      const planLabel = (r.plan_name_ar || r.plan_name_en || '').trim();
      if (planLabel) plansSet.add(planLabel);
      if (r.city_id !== null && r.city_id !== undefined) cityIdsSet.add(Number(r.city_id));
      const restLabel = (r.restaurant_name_ar || r.restaurant_name_en || '').trim();
      if (restLabel) restaurantsSet.add(restLabel);
      if (r.app_id !== null && r.app_id !== undefined) appIdsSet.add(Number(r.app_id));
      if (r.source && r.source.trim()) sourcesSet.add(r.source.trim());
      if (r.channel && r.channel.trim()) channelsSet.add(r.channel.trim());
      if (r.synced_at && (!lastSyncedAt || r.synced_at > lastSyncedAt)) {
        lastSyncedAt = r.synced_at;
      }

      if (isActiveOrConfirmedStatus(r.status)) {
        operationalBreakdown.allConfirmed += 1;
        const remaining = Number(r.num_of_remaining_days ?? 0);
        const paused = Number(r.paused_days ?? 0);

        if (r.start_date && r.end_date && r.start_date <= todayIso && r.end_date >= todayIso && remaining > 0) {
          operationalBreakdown.trulyRunningToday += 1;
        }
        if (r.start_date && r.start_date > todayIso) {
          operationalBreakdown.notStartedYetFuture += 1;
        }
        if (remaining === 0) {
          operationalBreakdown.confirmedZeroRemaining += 1;
        }
        if (paused > 0) {
          operationalBreakdown.confirmedWithPausedDays += 1;
        }
      }
    }

    // Apply optional date range filter to summary calculation when fromDate/toDate are supplied
    const summarySourceRows =
      fromDate || toDate
        ? metaRows.filter((r) => {
            const rawDateVal =
              dateColumn === 'start_date'
                ? r.start_date
                : dateColumn === 'end_date'
                ? r.end_date
                : toRiyadhDateIso(r.techrar_created_at);
            if (!rawDateVal) return false;
            if (fromDate && rawDateVal < fromDate) return false;
            if (toDate && rawDateVal > toDate) return false;
            return true;
          })
        : metaRows;

    let activeSubscriptions = 0;
    let pausedSubscriptions = 0;
    let expiringThisMonth = 0;
    let expiringNextMonth = 0;
    let firstTimeCount = 0;
    let renewalCount = 0;
    let autoRenewCount = 0;

    const topPlansMap = new Map<string, TopPlanItem>();
    let minCreatedDate: string | null = null;
    let maxCreatedDate: string | null = null;

    // First pass: summary metrics, strict operational forecasting, topPlans, and date bounds
    for (const r of summarySourceRows) {
      const statusLower = String(r.status ?? '').trim().toLowerCase();
      const isStatusActiveOrConfirmed = isActiveOrConfirmedStatus(r.status);
      const isOperationalActive = isSubscriptionActive(
        {
          status: r.status,
          end_date: r.end_date,
          num_of_remaining_days: r.num_of_remaining_days,
          is_deleted: Boolean(r.is_deleted),
        },
        todayIso
      );

      // Main الإشتراكات card active count: status IN ('confirmed', 'active')
      if (isStatusActiveOrConfirmed) {
        activeSubscriptions += 1;
      }

      // Strict operational criteria for inventory forecasting strip (تنتهي هذا الشهر / الشهر القادم)
      if (isOperationalActive) {
        if (r.auto_renew) autoRenewCount += 1;
        if (r.end_date) {
          if (r.end_date >= todayIso && r.end_date <= currentMonthEnd) {
            expiringThisMonth += 1;
          } else if (r.end_date >= nextMonthStart && r.end_date <= nextMonthEnd) {
            expiringNextMonth += 1;
          }
        }
      }

      if (statusLower === 'paused') {
        pausedSubscriptions += 1;
      }
      if (r.is_first_subscription === true) {
        firstTimeCount += 1;
      } else if (r.is_first_subscription === false) {
        renewalCount += 1;
      }

      const createdRiyadh = toRiyadhDateIso(r.techrar_created_at);
      if (createdRiyadh) {
        if (!minCreatedDate || createdRiyadh < minCreatedDate) minCreatedDate = createdRiyadh;
        if (!maxCreatedDate || createdRiyadh > maxCreatedDate) maxCreatedDate = createdRiyadh;
      }

      const planName = (r.plan_name_ar || r.plan_name_en || '').trim();
      if (planName) {
        const planDays =
          r.purchased_days !== null && r.purchased_days !== undefined
            ? Number(r.purchased_days)
            : r.num_of_days !== null && r.num_of_days !== undefined
            ? Number(r.num_of_days)
            : null;
        const planKey = `${planName}::${planDays ?? 'null'}`;
        const existing = topPlansMap.get(planKey);
        if (existing) {
          existing.count += 1;
        } else {
          topPlansMap.set(planKey, {
            name: planName,
            days: planDays,
            count: 1,
          });
        }
      }
    }

    // Build chartSeries from exact filtered dataset: month buckets if range > 45 days, else day buckets
    const effectiveFrom = fromDate || minCreatedDate || todayIso;
    const effectiveTo = toDate || maxCreatedDate || todayIso;
    const rangeDays = daysBetweenIso(effectiveFrom, effectiveTo);
    const chartGranularity: 'month' | 'day' = rangeDays > 45 ? 'month' : 'day';

    const chartBucketMap = new Map<string, { total: number; active: number }>();
    for (const r of summarySourceRows) {
      const createdRiyadh = toRiyadhDateIso(r.techrar_created_at);
      if (!createdRiyadh) continue;
      const bucketKey = chartGranularity === 'month' ? createdRiyadh.slice(0, 7) : createdRiyadh;
      const bucket = chartBucketMap.get(bucketKey) || { total: 0, active: 0 };
      bucket.total += 1;
      if (isActiveOrConfirmedStatus(r.status)) {
        bucket.active += 1;
      }
      chartBucketMap.set(bucketKey, bucket);
    }

    const chartSeries: ChartSeriesPoint[] = Array.from(chartBucketMap.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, counts]) => ({
        key,
        label: formatChartBucketLabel(key, chartGranularity),
        total: counts.total,
        active: counts.active,
      }));

    const topPlans: TopPlanItem[] = Array.from(topPlansMap.values())
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'ar'))
      .slice(0, 10);

    const totalSubscriptions = summarySourceRows.length;
    const activePercentage =
      totalSubscriptions > 0
        ? Math.round((activeSubscriptions / totalSubscriptions) * 100)
        : 0;

    const summary = {
      totalSubscriptions,
      activeSubscriptions,
      activePercentage,
      pausedSubscriptions,
      expiringThisMonth,
      expiringNextMonth,
      firstTimeCount,
      renewalCount,
      autoRenewCount,
      lastSyncedAt,
    };

    const filters = {
      statuses: Array.from(statusesSet).sort(),
      plans: Array.from(plansSet).sort((a, b) => a.localeCompare(b, 'ar')),
      cityIds: Array.from(cityIdsSet).sort((a, b) => a - b),
      restaurants: Array.from(restaurantsSet).sort((a, b) => a.localeCompare(b, 'ar')),
      appIds: Array.from(appIdsSet).sort((a, b) => a - b),
      sources: Array.from(sourcesSet).sort((a, b) => a.localeCompare(b)),
      channels: Array.from(channelsSet).sort((a, b) => a.localeCompare(b)),
    };

    const needsInitialSync = metaRows.length === 0;

    if (summaryOnly || needsInitialSync) {
      return NextResponse.json({
        success: true,
        items: [],
        total: 0,
        page,
        pageSize,
        totalPages: 0,
        filters,
        summary,
        operationalBreakdown,
        topPlans,
        chartSeries,
        chartGranularity,
        snapshot,
        snapshotHistory,
        needsInitialSync,
      });
    }

    // 3. Paginated, filtered table query (supports pageSize up to 2000 via 1000-row PostgREST chunks)
    const buildFilteredQuery = () => {
      let q = supabase
        .from('techrar_subscriptions')
        .select('*', { count: 'exact' })
        .or('is_deleted.is.null,is_deleted.eq.false');

      if (statusParam && statusParam !== 'all') {
        q = q.ilike('status', statusParam);
      }

      if (planParam && planParam !== 'all') {
        const cleanPlan = sanitizeIlikeValue(planParam);
        if (cleanPlan) {
          q = q.or(`plan_name_ar.eq.${cleanPlan},plan_name_en.eq.${cleanPlan}`);
        }
      }

      if (cityIdParam && cityIdParam !== 'all') {
        const parsedCityId = Number(cityIdParam);
        if (Number.isFinite(parsedCityId)) {
          q = q.eq('city_id', parsedCityId);
        }
      }

      if (restaurantParam && restaurantParam !== 'all') {
        const cleanRest = sanitizeIlikeValue(restaurantParam);
        if (cleanRest) {
          q = q.or(`restaurant_name_ar.eq.${cleanRest},restaurant_name_en.eq.${cleanRest}`);
        }
      }

      if (appSourceParam && appSourceParam !== 'all') {
        const parsedAppId = Number(appSourceParam);
        if (Number.isFinite(parsedAppId)) {
          q = q.eq('app_id', parsedAppId);
        }
      }

      if (sourceParam && sourceParam !== 'all') {
        q = q.eq('source', sourceParam);
      }

      if (channelParam && channelParam !== 'all') {
        q = q.eq('channel', channelParam);
      }

      if (serviceTypeParam === 'pickup') {
        q = q.eq('is_pickup', true);
      } else if (serviceTypeParam === 'delivery') {
        q = q.eq('is_pickup', false);
      }

      if (isFirstParam === 'true') {
        q = q.eq('is_first_subscription', true);
      } else if (isFirstParam === 'false') {
        q = q.eq('is_first_subscription', false);
      }

      if (hasTransferredParam === 'true') {
        q = q.eq('has_transferred', true);
      } else if (hasTransferredParam === 'false') {
        q = q.eq('has_transferred', false);
      }

      if (pausedDaysParam === 'has_paused') {
        q = q.gt('paused_days', 0);
      } else if (pausedDaysParam === 'none') {
        q = q.or('paused_days.is.null,paused_days.eq.0');
      }

      // Derived filter: no dedicated auto_expired column exists in techrar_subscriptions
      if (autoExpiredParam === 'true') {
        q = q.ilike('status', 'finished').or('num_of_remaining_days.is.null,num_of_remaining_days.eq.0');
      } else if (autoExpiredParam === 'false') {
        q = q.not('status', 'ilike', 'finished');
      }

      if (createdDateParam) {
        q = q
          .gte('techrar_created_at', `${createdDateParam}T00:00:00+03:00`)
          .lte('techrar_created_at', `${createdDateParam}T23:59:59+03:00`);
      }

      if (startFromParam) {
        q = q.gte('start_date', startFromParam);
      }
      if (startToParam) {
        q = q.lte('start_date', startToParam);
      }

      if (endFromParam) {
        q = q.gte('end_date', endFromParam);
      }
      if (endToParam) {
        q = q.lte('end_date', endToParam);
      }

      if (fromDate) {
        if (dateColumn === 'techrar_created_at') {
          q = q.gte('techrar_created_at', `${fromDate}T00:00:00+03:00`);
        } else {
          q = q.gte(dateColumn, fromDate);
        }
      }

      if (toDate) {
        if (dateColumn === 'techrar_created_at') {
          q = q.lte('techrar_created_at', `${toDate}T23:59:59+03:00`);
        } else {
          q = q.lte(dateColumn, toDate);
        }
      }

      if (search) {
        const cleanSearch = sanitizeIlikeValue(search);
        if (cleanSearch) {
          const orClauses = [
            `customer_name.ilike.%${cleanSearch}%`,
            `customer_username.ilike.%${cleanSearch}%`,
            `plan_name_ar.ilike.%${cleanSearch}%`,
            `plan_name_en.ilike.%${cleanSearch}%`,
            `voucher_code.ilike.%${cleanSearch}%`,
          ];
          if (/^\d+$/.test(cleanSearch)) {
            orClauses.unshift(`techrar_id.eq.${cleanSearch}`, `customer_id.eq.${cleanSearch}`);
          }
          q = q.or(orClauses.join(','));
        }
      }

      return q
        .order('techrar_created_at', { ascending: false, nullsFirst: false })
        .order('techrar_id', { ascending: false });
    };

    const fromIdx = (page - 1) * pageSize;
    const toIdx = fromIdx + pageSize - 1;
    const MAX_CHUNK = 1000;
    const collectedItems: TechrarSubscriptionRow[] = [];
    let total = 0;

    for (let start = fromIdx; start <= toIdx; start += MAX_CHUNK) {
      const end = Math.min(start + MAX_CHUNK - 1, toIdx);
      const { data: chunkData, count: chunkCount, error: chunkError } = await buildFilteredQuery().range(
        start,
        end
      );

      if (chunkError) {
        throw new Error(`Failed querying techrar_subscriptions: ${chunkError.message}`);
      }

      if (start === fromIdx && typeof chunkCount === 'number') {
        total = chunkCount;
      }

      const rows = (chunkData || []) as TechrarSubscriptionRow[];
      collectedItems.push(...rows);
      if (rows.length < end - start + 1) break;
    }

    const totalPages = total > 0 ? Math.ceil(total / pageSize) : 0;

    return NextResponse.json({
      success: true,
      items: collectedItems,
      total,
      page,
      pageSize,
      totalPages,
      filters,
      summary,
      operationalBreakdown,
      topPlans,
      chartSeries,
      chartGranularity,
      snapshot,
      snapshotHistory,
      needsInitialSync: false,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[GET /api/subscriptions] Error:', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
