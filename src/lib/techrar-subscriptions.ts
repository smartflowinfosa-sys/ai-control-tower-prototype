import { TECHRAR_CITY_ID_TO_NAME_AR } from '@/constants/techrarCities';

export interface TechrarSubscriptionRow {
  techrar_id: number;
  app_id: number | null;
  order_id: number | null;
  customer_id: number | null;
  customer_profile_id: number | null;
  customer_name: string | null;
  customer_username: string | null;
  plan_id: number | null;
  plan_reference: string | null;
  plan_name_ar: string | null;
  plan_name_en: string | null;
  plan_subtitle_ar: string | null;
  subscription_type: string | null;
  daily_num_of_meals: number | null;
  daily_num_of_items: number | null;
  plan_version_id: number | null;
  purchased_days: number | null;
  restaurant_id: number | null;
  restaurant_name_ar: string | null;
  restaurant_name_en: string | null;
  city_id: number | null;
  delivery_window: string | null;
  is_pickup: boolean;
  is_first_subscription: boolean | null;
  is_business: boolean;
  auto_renew: boolean;
  has_transferred: boolean;
  is_saas: boolean;
  is_deleted: boolean;
  is_archived: boolean;
  status: string | null;
  voucher_code: string | null;
  source: string | null;
  channel: string | null;
  start_date: string | null;
  end_date: string | null;
  num_of_days: number | null;
  num_of_remaining_days: number | null;
  paused_days: number;
  original_price: number | null;
  discount_percentage: number | null;
  daily_meal_price: number | null;
  daily_delivery_price: number | null;
  delivery_price: number | null;
  notes: string | null;
  service_switch_notes: string | null;
  raw_order_details: Record<string, unknown> | null;
  techrar_created_at: string | null;
  techrar_modified_at: string | null;
  synced_at: string;
}

export type TechrarSyncMode = 'full' | 'incremental';

export interface TechrarSubscriptionsFetchResult {
  mode: TechrarSyncMode;
  rows: TechrarSubscriptionRow[];
  totalPages: number;
  pagesFetched: number;
  pagesSucceeded: number;
  reportedCount: number | null;
  reachedEnd: boolean;
  pageErrors: number;
  topLevelKeys: string[];
  distinctStatuses: string[];
  distinctCityIds: number[];
}

export interface DailySubscriptionsSnapshotRow {
  snapshot_date: string;
  total_subscriptions: number;
  active_subscribers: number;
  paused_subscriptions_count: number;
  delivering_today: number | null;
  expiring_this_month: number;
  expiring_next_month: number;
  new_subscribers_count: number;
  renewal_subscribers_count: number;
  auto_renew_count: number;
}

const DEFAULT_SUBSCRIPTIONS_URL =
  'https://api.techrar.com/api/v3/dashboard/admin/subscriptions/';
const ALLOWED_TECHRAR_HOSTNAME = 'api.techrar.com';
const MAX_PAGES = 200;
const FULL_PAGE_SIZE = 1000;
const INCREMENTAL_PAGE_SIZE = 500;
const FULL_REQUEST_TIMEOUT_MS = 30_000;
const INCREMENTAL_REQUEST_TIMEOUT_MS = 20_000;

const STATUS_LABELS_AR: Record<string, string> = {
  confirmed: 'مؤكد',
  active: 'نشط',
  finished: 'منتهي',
  expired: 'منتهي',
  ended: 'منتهي',
  cancelled_by_operation: 'ملغي من العمليات',
  cancelled: 'ملغي',
  canceled: 'ملغي',
  paused: 'مجمد',
  pending: 'قيد الانتظار',
  draft: 'مسودة',
};

export function getTechrarCityNameAr(cityId: number | null | undefined): string {
  if (cityId === null || cityId === undefined || !Number.isFinite(Number(cityId))) {
    return '—';
  }
  const numericId = Number(cityId);
  return TECHRAR_CITY_ID_TO_NAME_AR[numericId] ?? `مدينة #${numericId}`;
}

export function getTechrarStatusLabelAr(status: string | null | undefined): string {
  const raw = String(status ?? '').trim();
  if (!raw) return '—';
  const normalized = raw.toLowerCase();
  return STATUS_LABELS_AR[normalized] ?? raw;
}

export function getRiyadhTodayIso(now: Date = new Date()): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Riyadh',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(now);
}

export function subtractDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

export function toRiyadhDateIso(isoTimestamp: string | null | undefined): string | null {
  if (!isoTimestamp) return null;
  const raw = String(isoTimestamp).trim();
  if (!raw) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return raw.length >= 10 ? raw.slice(0, 10) : null;
  }
  return getRiyadhTodayIso(parsed);
}

export function getRiyadhMonthBoundaries(todayIso: string): {
  currentMonthEnd: string;
  nextMonthStart: string;
  nextMonthEnd: string;
} {
  const [yStr, mStr] = todayIso.split('-');
  const year = Number(yStr);
  const month = Number(mStr);

  const lastDayCurrent = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const currentMonthEnd = `${year}-${String(month).padStart(2, '0')}-${String(lastDayCurrent).padStart(2, '0')}`;

  const nextYear = month === 12 ? year + 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const lastDayNext = new Date(Date.UTC(nextYear, nextMonth, 0)).getUTCDate();

  const nextMonthStart = `${nextYear}-${String(nextMonth).padStart(2, '0')}-01`;
  const nextMonthEnd = `${nextYear}-${String(nextMonth).padStart(2, '0')}-${String(lastDayNext).padStart(2, '0')}`;

  return { currentMonthEnd, nextMonthStart, nextMonthEnd };
}

export function isActiveOrConfirmedStatus(status: string | null | undefined): boolean {
  const s = String(status ?? '').trim().toLowerCase();
  return s === 'confirmed' || s === 'active';
}

export function isSubscriptionActive(
  row: Pick<TechrarSubscriptionRow, 'status' | 'end_date' | 'num_of_remaining_days' | 'is_deleted'>,
  todayIso: string
): boolean {
  if (row.is_deleted) return false;
  if (!isActiveOrConfirmedStatus(row.status)) return false;
  if (row.end_date && row.end_date < todayIso) return false;
  if (
    row.num_of_remaining_days !== null &&
    row.num_of_remaining_days !== undefined &&
    row.num_of_remaining_days <= 0
  ) {
    return false;
  }
  return true;
}

function asRecord(val: unknown): Record<string, unknown> | null {
  return val && typeof val === 'object' && !Array.isArray(val)
    ? (val as Record<string, unknown>)
    : null;
}

function toNullableStr(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

function toNullableInt(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? Math.trunc(n) : null;
}

function toNullableNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

function extractPagePayload(raw: unknown): {
  items: Record<string, unknown>[];
  nextUrl: string | null;
  totalCount: number | null;
  topLevelKeys: string[];
} {
  if (Array.isArray(raw)) {
    return {
      items: raw.filter((x): x is Record<string, unknown> => Boolean(asRecord(x))),
      nextUrl: null,
      totalCount: raw.length,
      topLevelKeys: ['[root_array]'],
    };
  }

  const obj = asRecord(raw);
  if (!obj) {
    return { items: [], nextUrl: null, totalCount: null, topLevelKeys: [] };
  }

  const topLevelKeys = Object.keys(obj);

  const pickArray = (container: Record<string, unknown>): Record<string, unknown>[] | null => {
    for (const key of ['results', 'data', 'items', 'subscriptions']) {
      const candidate = container[key];
      if (Array.isArray(candidate)) {
        return candidate.filter((x): x is Record<string, unknown> => Boolean(asRecord(x)));
      }
    }
    return null;
  };

  let items = pickArray(obj);
  const nestedData = asRecord(obj.data);
  if (!items && nestedData) {
    items = pickArray(nestedData);
  }

  const nextCandidate =
    toNullableStr(obj.next) ?? (nestedData ? toNullableStr(nestedData.next) : null);

  const countCandidate =
    toNullableInt(obj.count) ??
    toNullableInt(obj.total) ??
    (nestedData ? toNullableInt(nestedData.count) ?? toNullableInt(nestedData.total) : null);

  return {
    items: items ?? [],
    nextUrl: nextCandidate,
    totalCount: countCandidate,
    topLevelKeys,
  };
}

function isSafeTechrarNextUrl(candidate: string, targetPageSize: number): string | null {
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (parsed.hostname.toLowerCase() !== ALLOWED_TECHRAR_HOSTNAME) return null;
    // Always upgrade http:// to https:// so Bearer tokens are never sent over plaintext HTTP
    parsed.protocol = 'https:';
    if (!parsed.searchParams.has('page_size')) {
      parsed.searchParams.set('page_size', String(targetPageSize));
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function mapTechrarSubscriptionItem(
  item: Record<string, unknown>,
  syncedAtIso: string
): TechrarSubscriptionRow | null {
  const techrarId = toNullableInt(item.id);
  if (techrarId === null) return null;

  const customerProfile = asRecord(item.customer_profile);
  const customerAccount = asRecord(customerProfile?.account);
  const plan = asRecord(item.plan);
  const planVersion = asRecord(item.plan_version);
  const restaurant = asRecord(plan?.restaurant);
  const orderDetails = asRecord(item.order_details);

  const rawStart = toNullableStr(item.start_date);
  const rawEnd = toNullableStr(item.end_date);

  return {
    techrar_id: techrarId,
    app_id: toNullableInt(item.app_id),
    order_id: toNullableInt(item.order_id),
    customer_id: toNullableInt(item.customer_id),

    customer_profile_id: toNullableInt(customerProfile?.id),
    customer_name: toNullableStr(customerAccount?.name),
    customer_username: toNullableStr(customerAccount?.username),

    plan_id: toNullableInt(plan?.id),
    plan_reference: toNullableStr(plan?.reference),
    plan_name_ar: toNullableStr(plan?.name_ar ?? item.name_ar),
    plan_name_en: toNullableStr(plan?.name_en ?? item.name_en),
    plan_subtitle_ar: toNullableStr(plan?.subtitle_ar),
    subscription_type: toNullableStr(plan?.subscription_type),
    daily_num_of_meals: toNullableInt(plan?.daily_num_of_meals),
    daily_num_of_items: toNullableInt(plan?.daily_num_of_items),

    plan_version_id: toNullableInt(planVersion?.id),
    purchased_days: toNullableInt(planVersion?.num_of_days),

    restaurant_id: toNullableInt(restaurant?.id),
    restaurant_name_ar: toNullableStr(restaurant?.name_ar),
    restaurant_name_en: toNullableStr(restaurant?.name_en),

    city_id: toNullableInt(item.city_id),
    delivery_window: toNullableStr(item.delivery_window),
    is_pickup: Boolean(item.is_pickup),

    is_first_subscription:
      typeof item.is_first_subscription === 'boolean' ? item.is_first_subscription : null,
    is_business: Boolean(item.is_business),
    auto_renew: Boolean(item.auto_renew),
    has_transferred: Boolean(item.has_transferred),
    is_saas: Boolean(item.is_saas),
    is_deleted: Boolean(item.is_deleted),
    is_archived: Boolean(item.is_archived),

    status: toNullableStr(item.status),
    voucher_code: toNullableStr(item.voucher_code ?? orderDetails?.voucher_code),
    source: toNullableStr(item.source),
    channel: toNullableStr(item.channel),

    start_date: rawStart ? rawStart.slice(0, 10) : null,
    end_date: rawEnd ? rawEnd.slice(0, 10) : null,

    num_of_days: toNullableInt(item.num_of_days),
    num_of_remaining_days: toNullableInt(item.num_of_remaining_days),
    paused_days: toNullableInt(item.paused_days) ?? 0,

    original_price: toNullableNumber(item.original_price),
    discount_percentage: toNullableNumber(item.discount_percentage),
    daily_meal_price: toNullableNumber(item.daily_meal_price),
    daily_delivery_price: toNullableNumber(item.daily_delivery_price),
    delivery_price: toNullableNumber(item.delivery_price),

    notes: toNullableStr(item.notes),
    service_switch_notes: toNullableStr(item.service_switch_notes),
    raw_order_details: orderDetails,

    techrar_created_at: toNullableStr(item.created_at),
    techrar_modified_at: toNullableStr(item.modified_at),
    synced_at: syncedAtIso,
  };
}

function buildValidatedTechrarPageUrl(
  baseUrl: string,
  pageNum: number,
  pageSize: number
): string {
  const parsed = new URL(baseUrl);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error('Invalid Techrar subscriptions URL protocol.');
  }
  if (parsed.hostname.toLowerCase() !== ALLOWED_TECHRAR_HOSTNAME) {
    throw new Error('Techrar subscriptions URL hostname is not allowed.');
  }
  parsed.protocol = 'https:';
  parsed.searchParams.set('page_size', String(pageSize));
  parsed.searchParams.set('page', String(pageNum));
  return parsed.toString();
}

async function fetchSinglePageWithRetry(
  url: string,
  headers: Record<string, string>,
  timeoutMs: number,
  pageNum: number
): Promise<ReturnType<typeof extractPagePayload>> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) {
        throw new Error(`Techrar subscriptions API returned HTTP ${res.status} on page ${pageNum}`);
      }
      const json: unknown = await res.json();
      return extractPagePayload(json);
    } catch (err) {
      lastError = err;
      if (attempt === 1) {
        await new Promise((resolve) => setTimeout(resolve, 600));
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error(`Failed fetching Techrar page ${pageNum}`);
}

export async function fetchTechrarSubscriptions(options?: {
  mode?: TechrarSyncMode;
}): Promise<TechrarSubscriptionsFetchResult> {
  const mode: TechrarSyncMode = options?.mode === 'incremental' ? 'incremental' : 'full';
  const targetPageSize = mode === 'incremental' ? INCREMENTAL_PAGE_SIZE : FULL_PAGE_SIZE;
  const timeoutMs =
    mode === 'incremental' ? INCREMENTAL_REQUEST_TIMEOUT_MS : FULL_REQUEST_TIMEOUT_MS;

  const baseUrl = (
    process.env.TECHRAR_SUBSCRIPTIONS_URL || DEFAULT_SUBSCRIPTIONS_URL
  ).trim();
  const appId = String(process.env.TECHRAR_APP_ID || '715').trim();
  const rawToken = (
    process.env.TECHRAR_API_TOKEN ||
    process.env.TECHRAR_TOKEN ||
    ''
  ).trim();
  const token = rawToken.replace(/^Bearer\s+/i, '').trim();

  if (!token) {
    throw new Error('TECHRAR_API_TOKEN is not configured on the server.');
  }

  const headers: Record<string, string> = {
    'app-id': appId,
    Authorization: `Bearer ${token}`,
    Accept: 'application/json',
  };

  const syncedAtIso = new Date().toISOString();
  const rowsById = new Map<number, TechrarSubscriptionRow>();

  // Step 1: Always fetch page 1 first (?page_size=1000&page=1 for full, ?page_size=500&page=1 for incremental)
  const page1Url = buildValidatedTechrarPageUrl(baseUrl, 1, targetPageSize);
  const page1 = await fetchSinglePageWithRetry(page1Url, headers, timeoutMs, 1);

  const topLevelKeys = page1.topLevelKeys;
  const reportedCount = page1.totalCount;

  for (const rawItem of page1.items) {
    const mapped = mapTechrarSubscriptionItem(rawItem, syncedAtIso);
    if (mapped) {
      rowsById.set(mapped.techrar_id, mapped);
    }
  }

  let totalPages = 1;
  let pagesSucceeded = 1;
  let pageErrors = 0;
  let reachedEnd = false;

  if (mode === 'full') {
    if (reportedCount !== null && reportedCount > 0) {
      totalPages = Math.min(MAX_PAGES, Math.max(1, Math.ceil(reportedCount / targetPageSize)));
    }

    if (totalPages > 1) {
      // Fetch pages 2..totalPages in parallel (safe concurrency batches of 6, with 1 retry per page)
      const remainingPageNums = Array.from({ length: totalPages - 1 }, (_, i) => i + 2);
      const CONCURRENCY = 6;

      for (let i = 0; i < remainingPageNums.length; i += CONCURRENCY) {
        const batchNums = remainingPageNums.slice(i, i + CONCURRENCY);
        const batchResults = await Promise.all(
          batchNums.map(async (pageNum) => {
            const pageUrl = buildValidatedTechrarPageUrl(baseUrl, pageNum, targetPageSize);
            try {
              const extracted = await fetchSinglePageWithRetry(pageUrl, headers, timeoutMs, pageNum);
              return { ok: true as const, extracted };
            } catch {
              return { ok: false as const, extracted: null };
            }
          })
        );

        for (const res of batchResults) {
          if (res.ok && res.extracted) {
            pagesSucceeded += 1;
            for (const rawItem of res.extracted.items) {
              const mapped = mapTechrarSubscriptionItem(rawItem, syncedAtIso);
              if (mapped) {
                rowsById.set(mapped.techrar_id, mapped);
              }
            }
          } else {
            pageErrors += 1;
          }
        }
      }

      reachedEnd = pageErrors === 0 && pagesSucceeded === totalPages;
    } else if (reportedCount === null && page1.nextUrl) {
      // Fallback if API ever omits count: follow validated next URLs sequentially
      const seenUrls = new Set<string>([page1Url]);
      let nextUrl = isSafeTechrarNextUrl(page1.nextUrl, targetPageSize);
      let seqPage = 2;

      while (nextUrl && seqPage <= MAX_PAGES) {
        if (seenUrls.has(nextUrl)) break;
        seenUrls.add(nextUrl);
        totalPages = seqPage;
        try {
          const extracted = await fetchSinglePageWithRetry(nextUrl, headers, timeoutMs, seqPage);
          pagesSucceeded += 1;
          for (const rawItem of extracted.items) {
            const mapped = mapTechrarSubscriptionItem(rawItem, syncedAtIso);
            if (mapped) {
              rowsById.set(mapped.techrar_id, mapped);
            }
          }
          if (!extracted.nextUrl || extracted.items.length === 0) {
            reachedEnd = true;
            break;
          }
          nextUrl = isSafeTechrarNextUrl(extracted.nextUrl, targetPageSize);
          seqPage += 1;
        } catch {
          pageErrors += 1;
          break;
        }
      }
    } else {
      reachedEnd = true;
    }
  }

  const rows = Array.from(rowsById.values());
  const statusSet = new Set<string>();
  const cityIdSet = new Set<number>();

  for (const r of rows) {
    if (r.status) statusSet.add(r.status);
    if (r.city_id !== null) cityIdSet.add(r.city_id);
  }

  return {
    mode,
    rows,
    totalPages,
    pagesFetched: pagesSucceeded,
    pagesSucceeded,
    reportedCount,
    reachedEnd,
    pageErrors,
    topLevelKeys,
    distinctStatuses: Array.from(statusSet).sort(),
    distinctCityIds: Array.from(cityIdSet).sort((a, b) => a - b),
  };
}

export async function fetchAllTechrarSubscriptions(): Promise<TechrarSubscriptionsFetchResult> {
  return fetchTechrarSubscriptions({ mode: 'full' });
}
