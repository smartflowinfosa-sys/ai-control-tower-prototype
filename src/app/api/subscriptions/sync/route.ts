import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { isAdminRole } from '@/lib/permissions';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  fetchTechrarSubscriptions,
  getRiyadhTodayIso,
  getRiyadhMonthBoundaries,
  toRiyadhDateIso,
  isSubscriptionActive,
  type TechrarSyncMode,
  type DailySubscriptionsSnapshotRow,
} from '@/lib/techrar-subscriptions';

interface SnapshotSourceRow {
  techrar_id: number;
  status: string | null;
  end_date: string | null;
  num_of_remaining_days: number | null;
  is_deleted: boolean | null;
  is_first_subscription: boolean | null;
  auto_renew: boolean | null;
  techrar_created_at: string | null;
}

function isValidCronRequest(request: Request): boolean {
  const cronSecret = (process.env.CRON_SECRET || '').trim();
  if (!cronSecret) return false;
  const headerSecret = (request.headers.get('x-cron-secret') || '').trim();
  if (headerSecret && headerSecret === cronSecret) return true;
  const authHeader = (request.headers.get('authorization') || '').trim();
  return authHeader === `Bearer ${cronSecret}`;
}

async function hasAnySubscriptionRows(): Promise<boolean> {
  const supabase = getSupabaseAdmin();
  const { count, error } = await supabase
    .from('techrar_subscriptions')
    .select('techrar_id', { count: 'exact', head: true });
  if (error) return false;
  return typeof count === 'number' && count > 0;
}

async function fetchAllNonDeletedIds(): Promise<number[]> {
  const supabase = getSupabaseAdmin();
  const pageSize = 1000;
  let offset = 0;
  const ids: number[] = [];

  while (true) {
    const { data, error } = await supabase
      .from('techrar_subscriptions')
      .select('techrar_id')
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('techrar_id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed reading existing IDs for reconciliation: ${error.message}`);
    }

    const batch = (data || []) as Array<{ techrar_id: number }>;
    for (const r of batch) {
      if (typeof r.techrar_id === 'number') {
        ids.push(r.techrar_id);
      }
    }
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return ids;
}

async function fetchAllNonDeletedForSnapshot(): Promise<SnapshotSourceRow[]> {
  const supabase = getSupabaseAdmin();
  const pageSize = 1000;
  let offset = 0;
  const allRows: SnapshotSourceRow[] = [];

  while (true) {
    const { data, error } = await supabase
      .from('techrar_subscriptions')
      .select(
        'techrar_id, status, end_date, num_of_remaining_days, is_deleted, is_first_subscription, auto_renew, techrar_created_at'
      )
      .or('is_deleted.is.null,is_deleted.eq.false')
      .order('techrar_id', { ascending: true })
      .range(offset, offset + pageSize - 1);

    if (error) {
      throw new Error(`Failed reading techrar_subscriptions for snapshot: ${error.message}`);
    }

    const batch = (data || []) as SnapshotSourceRow[];
    allRows.push(...batch);
    if (batch.length < pageSize) break;
    offset += pageSize;
  }

  return allRows;
}

async function fetchDeliveringTodayCount(todayIso: string): Promise<number | null> {
  try {
    const supabase = getSupabaseAdmin();
    const { count, error } = await supabase
      .from('techrar_packaging_report')
      .select('techrar_id', { count: 'exact', head: true })
      .eq('report_date', todayIso);

    if (error || typeof count !== 'number' || count === 0) {
      return null;
    }
    return count;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const startedAt = Date.now();
  try {
    // 1. Auth guard: CRON_SECRET Bearer OR NextAuth ADMIN/SUPERADMIN session
    if (!isValidCronRequest(request)) {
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
    }

    // Parse optional mode ('full' default, 'incremental' for fast live refresh)
    const body = (await request.json().catch(() => ({}))) as { mode?: string };
    let effectiveMode: TechrarSyncMode =
      body?.mode === 'incremental' ? 'incremental' : 'full';

    // If incremental was requested but the table is empty, automatically run a full sync
    if (effectiveMode === 'incremental') {
      const hasRows = await hasAnySubscriptionRows();
      if (!hasRows) {
        effectiveMode = 'full';
      }
    }

    // 2. Fetch from Techrar API v3
    const result = await fetchTechrarSubscriptions({ mode: effectiveMode });

    // 3. Batch upsert into public.techrar_subscriptions (chunks of 500)
    const supabase = getSupabaseAdmin();
    const CHUNK_SIZE = 500;
    let upsertedCount = 0;

    for (let i = 0; i < result.rows.length; i += CHUNK_SIZE) {
      const chunk = result.rows.slice(i, i + CHUNK_SIZE);
      const { error: upsertError } = await supabase
        .from('techrar_subscriptions')
        .upsert(chunk, { onConflict: 'techrar_id' });

      if (upsertError) {
        throw new Error(`Supabase techrar_subscriptions upsert error: ${upsertError.message}`);
      }
      upsertedCount += chunk.length;
    }

    // 4. Safe Reconciliation (Soft-Delete Missing IDs) — STRICTLY on clean full sync only
    let softDeletedCount = 0;
    const fetchedUniqueIds = new Set<number>(result.rows.map((r) => r.techrar_id));
    const meetsCountThreshold =
      result.reportedCount === null ||
      fetchedUniqueIds.size >= Math.floor(result.reportedCount * 0.98);

    if (
      effectiveMode === 'full' &&
      result.pageErrors === 0 &&
      result.pagesSucceeded === result.totalPages &&
      result.reachedEnd &&
      fetchedUniqueIds.size > 0 &&
      meetsCountThreshold
    ) {
      const existingActiveIds = await fetchAllNonDeletedIds();
      const missingIds = existingActiveIds.filter((id) => !fetchedUniqueIds.has(id));
      const nowIso = new Date().toISOString();

      for (let i = 0; i < missingIds.length; i += CHUNK_SIZE) {
        const chunkIds = missingIds.slice(i, i + CHUNK_SIZE);
        const { error: softDeleteError } = await supabase
          .from('techrar_subscriptions')
          .update({ is_deleted: true, synced_at: nowIso })
          .in('techrar_id', chunkIds);

        if (softDeleteError) {
          throw new Error(
            `Supabase reconciliation soft-delete error: ${softDeleteError.message}`
          );
        }
        softDeletedCount += chunkIds.length;
      }
    }

    // 5. Update today's snapshot in Asia/Riyadh after a successful full sync
    let snapshot: DailySubscriptionsSnapshotRow | null = null;
    if (effectiveMode === 'full' && result.pageErrors === 0) {
      const todayIso = getRiyadhTodayIso();
      const { currentMonthEnd, nextMonthStart, nextMonthEnd } =
        getRiyadhMonthBoundaries(todayIso);
      const [dbRows, deliveringToday] = await Promise.all([
        fetchAllNonDeletedForSnapshot(),
        fetchDeliveringTodayCount(todayIso),
      ]);

      let activeSubscribers = 0;
      let pausedCount = 0;
      let expiringThisMonth = 0;
      let expiringNextMonth = 0;
      let newSubscribersCount = 0;
      let renewalSubscribersCount = 0;
      let autoRenewCount = 0;

      for (const row of dbRows) {
        const statusLower = String(row.status ?? '').trim().toLowerCase();
        const isActive = isSubscriptionActive(
          {
            status: row.status,
            end_date: row.end_date,
            num_of_remaining_days: row.num_of_remaining_days,
            is_deleted: Boolean(row.is_deleted),
          },
          todayIso
        );

        if (isActive) {
          activeSubscribers += 1;
          if (row.auto_renew) {
            autoRenewCount += 1;
          }
          if (row.end_date) {
            if (row.end_date >= todayIso && row.end_date <= currentMonthEnd) {
              expiringThisMonth += 1;
            } else if (row.end_date >= nextMonthStart && row.end_date <= nextMonthEnd) {
              expiringNextMonth += 1;
            }
          }
        }

        if (statusLower === 'paused') {
          pausedCount += 1;
        }

        const createdRiyadhDate = toRiyadhDateIso(row.techrar_created_at);
        if (createdRiyadhDate === todayIso) {
          if (row.is_first_subscription === true) {
            newSubscribersCount += 1;
          } else if (row.is_first_subscription === false) {
            renewalSubscribersCount += 1;
          }
        }
      }

      snapshot = {
        snapshot_date: todayIso,
        total_subscriptions: dbRows.length,
        active_subscribers: activeSubscribers,
        paused_subscriptions_count: pausedCount,
        delivering_today: deliveringToday,
        expiring_this_month: expiringThisMonth,
        expiring_next_month: expiringNextMonth,
        new_subscribers_count: newSubscribersCount,
        renewal_subscribers_count: renewalSubscribersCount,
        auto_renew_count: autoRenewCount,
      };

      const { error: snapError } = await supabase
        .from('daily_subscriptions_snapshot')
        .upsert(snapshot, { onConflict: 'snapshot_date' });

      if (snapError) {
        throw new Error(
          `Supabase daily_subscriptions_snapshot upsert error: ${snapError.message}`
        );
      }
    }

    const durationMs = Date.now() - startedAt;

    // Non-PII diagnostics log only
    console.log('[POST /api/subscriptions/sync] Complete:', {
      mode: effectiveMode,
      apiCount: result.reportedCount,
      totalPages: result.totalPages,
      pagesSucceeded: result.pagesSucceeded,
      uniqueRowsFetched: result.rows.length,
      upsertedCount,
      softDeletedCount,
      distinctStatuses: result.distinctStatuses,
      durationMs,
    });

    return NextResponse.json({
      success: true,
      mode: effectiveMode,
      apiCount: result.reportedCount,
      totalPages: result.totalPages,
      pagesSucceeded: result.pagesSucceeded,
      pagesFetched: result.pagesSucceeded,
      uniqueRowsFetched: result.rows.length,
      fetched: result.rows.length,
      upsertedCount,
      upserted: upsertedCount,
      softDeletedCount,
      distinctStatuses: result.distinctStatuses,
      distinctCityIds: result.distinctCityIds,
      durationMs,
      snapshot,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Internal server error';
    console.error('[POST /api/subscriptions/sync] Error:', message);
    return NextResponse.json({ success: false, error: message }, { status: 500 });
  }
}
