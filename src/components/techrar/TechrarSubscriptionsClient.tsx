"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import {
  Repeat,
  Search,
  Filter,
  ChevronRight,
  ChevronLeft,
  ChevronDown,
  Radio,
  Inbox,
  X,
  RotateCcw,
  Loader2,
  AlertCircle,
  Clock,
} from "lucide-react";
import GlassSelect from "@/components/common/GlassSelect";
import EnglishDatePicker from "@/components/common/EnglishDatePicker";
import {
  getTechrarCityNameAr,
  getTechrarStatusLabelAr,
  type TechrarSubscriptionRow,
} from "@/lib/techrar-subscriptions";

const SUBSCRIPTION_COLUMNS = [
  { key: "id", label: "الرقم" },
  { key: "categories", label: "التصنيفات" },
  { key: "package_name", label: "اسم الباقة" },
  { key: "customer_phone", label: "رقم العميل" },
  { key: "restaurant", label: "المطعم" },
  { key: "city", label: "المدينة" },
  { key: "customers", label: "العملاء" },
  { key: "created_at", label: "تاريخ الإنشاء" },
  { key: "start_date", label: "تاريخ البداية" },
  { key: "end_date", label: "تاريخ الانتهاء" },
  { key: "service_type", label: "نوع الخدمة" },
  { key: "coupon", label: "القسيمة" },
  { key: "status", label: "الحالة" },
  { key: "purchased_days", label: "عدد الأيام المشتراه" },
  { key: "total_days", label: "مجموع الأيام" },
  { key: "remaining_days", label: "الأيام المتبقية" },
  { key: "frozen_days", label: "الأيام المجمدة" },
  { key: "notes", label: "ملاحظات" },
] as const;

const ITEMS_PER_PAGE_OPTIONS = [
  { value: "50", label: "50" },
  { value: "100", label: "100" },
  { value: "1000", label: "1000" },
  { value: "2000", label: "2000" },
];

const SERVICE_TYPE_OPTIONS = [
  { value: "all", label: "الكل" },
  { value: "delivery", label: "توصيل" },
  { value: "pickup", label: "استلام" },
];

const YES_NO_OPTIONS = [
  { value: "all", label: "الكل" },
  { value: "true", label: "نعم" },
  { value: "false", label: "لا" },
];

const PAUSED_DAYS_OPTIONS = [
  { value: "all", label: "الكل" },
  { value: "has_paused", label: "لديها أيام مجمدة" },
  { value: "none", label: "بدون أيام مجمدة (0)" },
];

const glassCardClass =
  "bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl transition-all duration-200";

interface CustomFiltersState {
  restaurant: string;
  cityId: string;
  appSource: string;
  createdDate: string;
  startFrom: string;
  startTo: string;
  endFrom: string;
  endTo: string;
  source: string;
  status: string;
  autoExpired: string;
  serviceType: string;
  isFirst: string;
  hasTransferred: string;
  pausedDays: string;
  channel: string;
  plan: string;
}

const DEFAULT_CUSTOM_FILTERS: CustomFiltersState = {
  restaurant: "all",
  cityId: "all",
  appSource: "all",
  createdDate: "",
  startFrom: "",
  startTo: "",
  endFrom: "",
  endTo: "",
  source: "all",
  status: "all",
  autoExpired: "all",
  serviceType: "all",
  isFirst: "all",
  hasTransferred: "all",
  pausedDays: "all",
  channel: "all",
  plan: "all",
};

interface SubscriptionsApiResponse {
  success: boolean;
  items: TechrarSubscriptionRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  filters: {
    statuses: string[];
    plans: string[];
    cityIds: number[];
    restaurants?: string[];
    appIds?: number[];
    sources?: string[];
    channels?: string[];
  };
  summary: {
    totalSubscriptions: number;
    activeSubscriptions: number;
    pausedSubscriptions: number;
    expiringThisMonth: number;
    expiringNextMonth: number;
    firstTimeCount: number;
    renewalCount: number;
    autoRenewCount: number;
    lastSyncedAt: string | null;
  };
  needsInitialSync?: boolean;
  error?: string;
}

function formatIsoDateDdMmYyyy(iso: string | null | undefined): string {
  if (!iso) return "—";
  const clean = String(iso).trim();
  const match = clean.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (match) {
    return `${match[3]}/${match[2]}/${match[1]}`;
  }
  const d = new Date(clean);
  if (Number.isNaN(d.getTime())) return clean;
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

function formatTimestampRiyadhEn(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const datePart = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
  const timePart = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Asia/Riyadh",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(d);
  return `${datePart} ${timePart}`;
}

function getStatusPillClass(status: string | null | undefined): string {
  const s = String(status ?? "").trim().toLowerCase();
  if (s === "active" || s === "confirmed") {
    return "bg-emerald-500/15 border-emerald-400/35 text-emerald-200";
  }
  if (s === "paused") {
    return "bg-amber-500/15 border-amber-400/35 text-amber-200";
  }
  if (s === "finished" || s === "expired" || s === "ended") {
    return "bg-slate-500/20 border-slate-400/30 text-slate-200";
  }
  if (s === "cancelled_by_operation" || s === "cancelled" || s === "canceled") {
    return "bg-rose-500/15 border-rose-400/35 text-rose-200";
  }
  if (s === "pending" || s === "draft") {
    return "bg-sky-500/15 border-sky-400/35 text-sky-200";
  }
  return "bg-white/10 border-white/20 text-white/85";
}

function mergeNotes(notes: string | null, switchNotes: string | null): string {
  const parts = [notes, switchNotes]
    .map((s) => (s ? String(s).trim() : ""))
    .filter(Boolean);
  return parts.length > 0 ? parts.join(" • ") : "—";
}

function countActiveCustomFilters(f: CustomFiltersState): number {
  let count = 0;
  if (f.restaurant !== "all") count++;
  if (f.cityId !== "all") count++;
  if (f.appSource !== "all") count++;
  if (f.createdDate) count++;
  if (f.startFrom || f.startTo) count++;
  if (f.endFrom || f.endTo) count++;
  if (f.source !== "all") count++;
  if (f.status !== "all") count++;
  if (f.autoExpired !== "all") count++;
  if (f.serviceType !== "all") count++;
  if (f.isFirst !== "all") count++;
  if (f.hasTransferred !== "all") count++;
  if (f.pausedDays !== "all") count++;
  if (f.channel !== "all") count++;
  if (f.plan !== "all") count++;
  return count;
}

export default function TechrarSubscriptionsClient() {
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState("50");
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  // Draft & applied custom filters
  const [draftFilters, setDraftFilters] = useState<CustomFiltersState>(DEFAULT_CUSTOM_FILTERS);
  const [appliedFilters, setAppliedFilters] = useState<CustomFiltersState>(DEFAULT_CUSTOM_FILTERS);
  const [refreshSeq, setRefreshSeq] = useState(0);

  // Live API state
  const [items, setItems] = useState<TechrarSubscriptionRow[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [filterOptions, setFilterOptions] = useState<{
    statuses: string[];
    plans: string[];
    cityIds: number[];
    restaurants: string[];
    appIds: number[];
    sources: string[];
    channels: string[];
  }>({
    statuses: [],
    plans: [],
    cityIds: [],
    restaurants: [],
    appIds: [],
    sources: [],
    channels: [],
  });
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [needsInitialSync, setNeedsInitialSync] = useState(false);

  const [isLoading, setIsLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "success" | "error"; text: string } | null>(
    null
  );

  const abortRef = useRef<AbortController | null>(null);

  // Debounce search input (reads directly from Supabase without triggering Techrar sync)
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const loadSubscriptions = useCallback(async () => {
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("page", String(page));
      params.set("pageSize", itemsPerPage);
      if (debouncedSearch) params.set("search", debouncedSearch);

      if (appliedFilters.restaurant !== "all") params.set("restaurant", appliedFilters.restaurant);
      if (appliedFilters.cityId !== "all") params.set("cityId", appliedFilters.cityId);
      if (appliedFilters.appSource !== "all") params.set("appSource", appliedFilters.appSource);
      if (appliedFilters.createdDate) params.set("createdDate", appliedFilters.createdDate);
      if (appliedFilters.startFrom) params.set("startFrom", appliedFilters.startFrom);
      if (appliedFilters.startTo) params.set("startTo", appliedFilters.startTo);
      if (appliedFilters.endFrom) params.set("endFrom", appliedFilters.endFrom);
      if (appliedFilters.endTo) params.set("endTo", appliedFilters.endTo);
      if (appliedFilters.source !== "all") params.set("source", appliedFilters.source);
      if (appliedFilters.status !== "all") params.set("status", appliedFilters.status);
      if (appliedFilters.autoExpired !== "all") params.set("autoExpired", appliedFilters.autoExpired);
      if (appliedFilters.serviceType !== "all") params.set("serviceType", appliedFilters.serviceType);
      if (appliedFilters.isFirst !== "all") params.set("isFirst", appliedFilters.isFirst);
      if (appliedFilters.hasTransferred !== "all") {
        params.set("hasTransferred", appliedFilters.hasTransferred);
      }
      if (appliedFilters.pausedDays !== "all") params.set("pausedDays", appliedFilters.pausedDays);
      if (appliedFilters.channel !== "all") params.set("channel", appliedFilters.channel);
      if (appliedFilters.plan !== "all") params.set("plan", appliedFilters.plan);

      const res = await fetch(`/api/subscriptions?${params.toString()}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      const json = (await res.json().catch(() => ({}))) as SubscriptionsApiResponse;

      if (!res.ok || !json.success) {
        throw new Error(json.error || "تعذر تحميل بيانات الاشتراكات");
      }

      setItems(Array.isArray(json.items) ? json.items : []);
      setTotal(Number(json.total || 0));
      setTotalPages(Number(json.totalPages || 0));
      if (json.filters) {
        setFilterOptions({
          statuses: json.filters.statuses ?? [],
          plans: json.filters.plans ?? [],
          cityIds: json.filters.cityIds ?? [],
          restaurants: json.filters.restaurants ?? [],
          appIds: json.filters.appIds ?? [],
          sources: json.filters.sources ?? [],
          channels: json.filters.channels ?? [],
        });
      }
      setLastSyncedAt(json.summary?.lastSyncedAt ?? null);
      setNeedsInitialSync(Boolean(json.needsInitialSync));
    } catch (err: unknown) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setFeedback({
        type: "error",
        text: err instanceof Error ? err.message : "تعذر تحميل بيانات الاشتراكات",
      });
    } finally {
      if (!controller.signal.aborted) {
        setIsLoading(false);
      }
    }
  }, [page, itemsPerPage, debouncedSearch, appliedFilters, refreshSeq]);

  // Immediate load on mount and whenever query/page/filters change
  useEffect(() => {
    void loadSubscriptions();
    return () => {
      abortRef.current?.abort();
    };
  }, [loadSubscriptions]);

  const handleFilterSyncAndApply = async () => {
    if (isSyncing) return;
    setIsSyncing(true);
    setFeedback(null);
    try {
      const res = await fetch("/api/subscriptions/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "incremental" }),
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        setFeedback({
          type: "error",
          text: "تعذر التحديث المباشر من تكرار — يتم عرض آخر بيانات محفوظة في قاعدة البيانات.",
        });
      }
    } catch {
      setFeedback({
        type: "error",
        text: "انتهت مهلة التحديث المباشر من تكرار — يتم عرض آخر بيانات محفوظة في قاعدة البيانات.",
      });
    } finally {
      setAppliedFilters({ ...draftFilters });
      setPage(1);
      setRefreshSeq((s) => s + 1);
      setIsSyncing(false);
    }
  };

  const handleClearFilters = () => {
    setDraftFilters(DEFAULT_CUSTOM_FILTERS);
    setAppliedFilters(DEFAULT_CUSTOM_FILTERS);
    setPage(1);
  };

  const activeFilterCount = countActiveCustomFilters(appliedFilters);

  const restaurantSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.restaurants.map((r) => ({ value: r, label: r })),
  ];

  const citySelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.cityIds.map((cid) => ({
      value: String(cid),
      label: getTechrarCityNameAr(cid),
    })),
  ];

  const appSourceSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.appIds.map((id) => ({ value: String(id), label: String(id) })),
  ];

  const sourceSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.sources.map((s) => ({ value: s, label: s })),
  ];

  const channelSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.channels.map((c) => ({ value: c, label: c })),
  ];

  const statusSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.statuses.map((st) => ({
      value: st,
      label: getTechrarStatusLabelAr(st),
    })),
  ];

  const planSelectOptions = [
    { value: "all", label: "الكل" },
    ...filterOptions.plans.map((pl) => ({ value: pl, label: pl })),
  ];

  const pageSizeNum = Number(itemsPerPage) || 50;
  const startRow = total === 0 ? 0 : (page - 1) * pageSizeNum + 1;
  const endRow = total === 0 ? 0 : Math.min(page * pageSizeNum, total);
  const paginationLabel =
    total === 0
      ? "0 of 0"
      : `${startRow.toLocaleString("en-US")}-${endRow.toLocaleString("en-US")} of ${total.toLocaleString("en-US")}`;

  const lastSyncedFormatted = formatTimestampRiyadhEn(lastSyncedAt);

  return (
    <div className="space-y-6 pb-10" dir="rtl">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 md:pt-0">
        <div className="flex items-center gap-3.5 pr-16 md:pr-0">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.2)] shrink-0">
            <Repeat className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              الإشتراكات
            </h1>
            <p className="text-xs sm:text-sm text-white/65 font-medium mt-0.5">
              إدارة ومتابعة جميع اشتراكات العملاء وحالاتها وتواريخها
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          {/* Last Sync Status Badge (last syn: DD/MM/YYYY HH:mm) */}
          <div
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500/10 border border-sky-400/30 text-sky-100 text-xs font-mono font-bold tabular-nums"
            dir="ltr"
            lang="en"
          >
            {lastSyncedFormatted ? (
              <>
                <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>last syn: {lastSyncedFormatted}</span>
              </>
            ) : (
              <>
                <Radio className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>last syn: —</span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Non-blocking Warning Feedback Banner */}
      {feedback && (
        <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-2xl border text-xs sm:text-sm font-bold bg-amber-500/15 border-amber-400/35 text-amber-100">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="إغلاق التنبيه"
            className="p-1 rounded-lg hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Controls Bar */}
      <div className={`${glassCardClass} p-4 space-y-4`}>
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Search Input + تصفية + Collapsible تصفية مخصصة */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-white/50 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="البحث باسم الباقة، أو اسم العميل، أو رقم العميل، أو رقم الاشتراك"
                className="w-full bg-black/40 hover:bg-black/50 focus:bg-black/55 border border-white/20 focus:border-emerald-400/60 rounded-xl pr-10 pl-9 py-2.5 text-xs sm:text-sm text-white placeholder:text-white/45 outline-none transition-colors"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput("");
                    setDebouncedSearch("");
                    setPage(1);
                  }}
                  aria-label="مسح البحث"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleFilterSyncAndApply}
                disabled={isSyncing}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-extrabold transition-all cursor-pointer disabled:cursor-wait disabled:opacity-70 bg-emerald-500/25 hover:bg-emerald-500/35 border-emerald-400/45 text-emerald-100 shadow-[0_0_14px_rgba(16,185,129,0.16)]"
              >
                {isSyncing ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Filter className="w-4 h-4 shrink-0" />
                )}
                <span>{isSyncing ? "جاري التحديث..." : "تصفية"}</span>
              </button>

              <button
                type="button"
                onClick={() => setIsFilterOpen((prev) => !prev)}
                aria-expanded={isFilterOpen}
                className={`inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-bold transition-all cursor-pointer ${
                  isFilterOpen || activeFilterCount > 0
                    ? "bg-white/15 border-white/35 text-white"
                    : "bg-white/[0.06] hover:bg-white/[0.12] border-white/20 text-white/85"
                }`}
              >
                <span>تصفية مخصصة</span>
                {activeFilterCount > 0 && (
                  <span
                    className="px-1.5 py-0.5 rounded-full bg-emerald-500/30 border border-emerald-400/40 text-emerald-100 text-[10px] font-mono font-bold tabular-nums"
                    dir="ltr"
                    lang="en"
                  >
                    {activeFilterCount}
                  </span>
                )}
                <ChevronDown
                  className={`w-4 h-4 text-white/70 transition-transform duration-200 shrink-0 ${
                    isFilterOpen ? "rotate-180" : ""
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Items Per Page & Pagination Controls (English 0-9 numerals) */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 pt-2 xl:pt-0 border-t xl:border-t-0 border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-white/70 whitespace-nowrap" dir="ltr" lang="en">
                Items per page:
              </span>
              <div className="w-24" dir="ltr">
                <GlassSelect
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(e.target.value);
                    setPage(1);
                  }}
                  options={ITEMS_PER_PAGE_OPTIONS}
                  ariaLabel="Items per page"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-2.5 py-1.5 text-xs font-mono font-bold text-white tabular-nums"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span
                className="text-xs font-mono font-bold text-white/75 px-2.5 py-1.5 rounded-xl bg-white/[0.04] border border-white/15 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {paginationLabel}
              </span>

              <div className="flex items-center gap-1" dir="ltr">
                <button
                  type="button"
                  disabled={page <= 1 || isLoading}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  aria-label="Previous page"
                  className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] disabled:hover:bg-white/[0.04] border border-white/15 text-white disabled:text-white/35 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={totalPages === 0 || page >= totalPages || isLoading}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  aria-label="Next page"
                  className="p-1.5 rounded-lg bg-white/[0.04] hover:bg-white/[0.12] disabled:hover:bg-white/[0.04] border border-white/15 text-white disabled:text-white/35 cursor-pointer disabled:cursor-not-allowed transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Collapsible Custom Filters Panel (Default: Collapsed) */}
        {isFilterOpen && (
          <div className="pt-4 border-t border-white/15 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {/* 1. المطعم */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">المطعم</label>
                <GlassSelect
                  value={draftFilters.restaurant}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, restaurant: e.target.value }))
                  }
                  options={restaurantSelectOptions}
                  ariaLabel="المطعم"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 2. المدينة */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">المدينة</label>
                <GlassSelect
                  value={draftFilters.cityId}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, cityId: e.target.value }))}
                  options={citySelectOptions}
                  ariaLabel="المدينة"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 3. مصدر التطبيق */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">مصدر التطبيق</label>
                <GlassSelect
                  value={draftFilters.appSource}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, appSource: e.target.value }))
                  }
                  options={appSourceSelectOptions}
                  ariaLabel="مصدر التطبيق"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 4. الحالة */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">الحالة</label>
                <GlassSelect
                  value={draftFilters.status}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, status: e.target.value }))}
                  options={statusSelectOptions}
                  ariaLabel="الحالة"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 5. الباقة (existing) */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">الباقة</label>
                <GlassSelect
                  value={draftFilters.plan}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, plan: e.target.value }))}
                  options={planSelectOptions}
                  ariaLabel="الباقة"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 6. المصدر */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">المصدر</label>
                <GlassSelect
                  value={draftFilters.source}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, source: e.target.value }))}
                  options={sourceSelectOptions}
                  ariaLabel="المصدر"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 7. قناة مبيعات */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">قناة مبيعات</label>
                <GlassSelect
                  value={draftFilters.channel}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, channel: e.target.value }))}
                  options={channelSelectOptions}
                  ariaLabel="قناة مبيعات"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 8. نوع الخدمة */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">نوع الخدمة</label>
                <GlassSelect
                  value={draftFilters.serviceType}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, serviceType: e.target.value }))
                  }
                  options={SERVICE_TYPE_OPTIONS}
                  ariaLabel="نوع الخدمة"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 9. الإشتراك الأول */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">الإشتراك الأول</label>
                <GlassSelect
                  value={draftFilters.isFirst}
                  onChange={(e) => setDraftFilters((p) => ({ ...p, isFirst: e.target.value }))}
                  options={YES_NO_OPTIONS}
                  ariaLabel="الإشتراك الأول"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 10. الاشتراكات التي تم نقلها */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">
                  الاشتراكات التي تم نقلها
                </label>
                <GlassSelect
                  value={draftFilters.hasTransferred}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, hasTransferred: e.target.value }))
                  }
                  options={YES_NO_OPTIONS}
                  ariaLabel="الاشتراكات التي تم نقلها"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 11. الأيام المجمدة */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">الأيام المجمدة</label>
                <GlassSelect
                  value={draftFilters.pausedDays}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, pausedDays: e.target.value }))
                  }
                  options={PAUSED_DAYS_OPTIONS}
                  ariaLabel="الأيام المجمدة"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 12. منتهٍ تلقائياً */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">منتهٍ تلقائياً</label>
                <GlassSelect
                  value={draftFilters.autoExpired}
                  onChange={(e) =>
                    setDraftFilters((p) => ({ ...p, autoExpired: e.target.value }))
                  }
                  options={YES_NO_OPTIONS}
                  ariaLabel="منتهٍ تلقائياً"
                  className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
                />
              </div>

              {/* 13. تاريخ الإنشاء */}
              <div className="space-y-1">
                <label className="text-xs font-bold text-white/75 block">تاريخ الإنشاء</label>
                <EnglishDatePicker
                  value={draftFilters.createdDate}
                  onChange={(val) => setDraftFilters((p) => ({ ...p, createdDate: val }))}
                  placeholder="dd/mm/yyyy"
                />
              </div>

              {/* 14. تاريخ البدء في النطاق */}
              <div className="space-y-1 sm:col-span-2 lg:col-span-2 xl:col-span-1">
                <label className="text-xs font-bold text-white/75 block">
                  تاريخ البدء في النطاق
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <EnglishDatePicker
                    value={draftFilters.startFrom}
                    onChange={(val) => setDraftFilters((p) => ({ ...p, startFrom: val }))}
                    placeholder="من"
                    max={draftFilters.startTo || undefined}
                  />
                  <EnglishDatePicker
                    value={draftFilters.startTo}
                    onChange={(val) => setDraftFilters((p) => ({ ...p, startTo: val }))}
                    placeholder="إلى"
                    min={draftFilters.startFrom || undefined}
                  />
                </div>
              </div>

              {/* 15. تاريخ الانتهاء في النطاق */}
              <div className="space-y-1 sm:col-span-2 lg:col-span-2 xl:col-span-2">
                <label className="text-xs font-bold text-white/75 block">
                  تاريخ الانتهاء في النطاق
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <EnglishDatePicker
                    value={draftFilters.endFrom}
                    onChange={(val) => setDraftFilters((p) => ({ ...p, endFrom: val }))}
                    placeholder="من dd/mm/yyyy"
                    max={draftFilters.endTo || undefined}
                  />
                  <EnglishDatePicker
                    value={draftFilters.endTo}
                    onChange={(val) => setDraftFilters((p) => ({ ...p, endTo: val }))}
                    placeholder="إلى dd/mm/yyyy"
                    min={draftFilters.endFrom || undefined}
                  />
                </div>
              </div>
            </div>

            {/* Panel Actions: مسح & تصفية */}
            <div className="flex items-center justify-end gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={handleClearFilters}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/20 text-white/85 hover:text-white text-xs font-bold transition-colors cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>مسح</span>
              </button>
              <button
                type="button"
                onClick={handleFilterSyncAndApply}
                disabled={isSyncing}
                className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 disabled:opacity-70 border border-emerald-400/45 text-emerald-100 text-xs font-extrabold transition-colors cursor-pointer disabled:cursor-wait"
              >
                {isSyncing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Filter className="w-3.5 h-3.5" />
                )}
                <span>{isSyncing ? "جاري التحديث..." : "تصفية"}</span>
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Horizontally Scrollable Data Table (18 Techrar Columns in RTL Order) */}
      <div className={`${glassCardClass} overflow-hidden`}>
        <div className="overflow-x-auto glass-scrollbar">
          <table className="w-full min-w-[2000px] text-right border-collapse">
            <thead>
              <tr className="bg-white/[0.05] border-b border-white/15">
                {SUBSCRIPTION_COLUMNS.map((col) => (
                  <th
                    key={col.key}
                    scope="col"
                    className="px-4 py-3.5 text-xs font-extrabold text-white/85 whitespace-nowrap tracking-wide"
                  >
                    {col.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {isLoading ? (
                <tr>
                  <td colSpan={SUBSCRIPTION_COLUMNS.length} className="px-6 py-20 text-center">
                    <div className="flex flex-col items-center justify-center gap-3 text-white/75">
                      <Loader2 className="w-7 h-7 animate-spin text-emerald-300" />
                      <span className="text-sm font-bold">جاري تحميل الاشتراكات...</span>
                    </div>
                  </td>
                </tr>
              ) : items.length === 0 ? (
                <tr>
                  <td colSpan={SUBSCRIPTION_COLUMNS.length} className="px-6 py-20 text-center">
                    <div className="flex flex-col items-center justify-center gap-3 max-w-md mx-auto">
                      <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/15 flex items-center justify-center text-white/45">
                        <Inbox className="w-7 h-7" />
                      </div>
                      <p className="text-sm sm:text-base font-extrabold text-white/90">
                        {needsInitialSync
                          ? "لا توجد اشتراكات مسحوبة بعد — اضغط «تصفية» لسحب البيانات الحية"
                          : "لا توجد اشتراكات مطابقة لمعايير البحث أو التصفية"}
                      </p>
                    </div>
                  </td>
                </tr>
              ) : (
                items.map((row) => {
                  const notesCombined = mergeNotes(row.notes, row.service_switch_notes);
                  return (
                    <tr
                      key={row.techrar_id}
                      className="border-b border-white/10 hover:bg-white/[0.04] transition-colors text-xs text-white/90"
                    >
                      {/* 1. الرقم */}
                      <td className="px-4 py-3 font-mono font-bold text-white whitespace-nowrap" dir="ltr" lang="en">
                        {row.techrar_id}
                      </td>

                      {/* 2. التصنيفات */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {row.is_first_subscription === true && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-bold">
                              جديد
                            </span>
                          )}
                          {row.is_first_subscription === false && (
                            <span className="px-2 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/35 text-sky-200 text-[11px] font-bold">
                              تجديد
                            </span>
                          )}
                          {row.auto_renew && (
                            <span className="px-2 py-0.5 rounded-full bg-violet-500/15 border border-violet-400/35 text-violet-200 text-[11px] font-bold">
                              تجديد تلقائي
                            </span>
                          )}
                          {row.is_business && (
                            <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-400/35 text-amber-200 text-[11px] font-bold">
                              أعمال
                            </span>
                          )}
                          {row.is_first_subscription === null && !row.auto_renew && !row.is_business && (
                            <span className="text-white/40">—</span>
                          )}
                        </div>
                      </td>

                      {/* 3. اسم الباقة */}
                      <td className="px-4 py-3 font-bold text-white max-w-[240px] truncate" title={row.plan_name_ar || row.plan_name_en || ""}>
                        {row.plan_name_ar || row.plan_name_en || "—"}
                      </td>

                      {/* 4. رقم العميل */}
                      <td className="px-4 py-3 font-mono text-white/85 whitespace-nowrap" dir="ltr" lang="en">
                        {row.customer_username || row.customer_id || "—"}
                      </td>

                      {/* 5. المطعم */}
                      <td className="px-4 py-3 whitespace-nowrap text-white/85">
                        {row.restaurant_name_ar || row.restaurant_name_en || "—"}
                      </td>

                      {/* 6. المدينة */}
                      <td className="px-4 py-3 whitespace-nowrap text-white/85">
                        {getTechrarCityNameAr(row.city_id)}
                      </td>

                      {/* 7. العملاء */}
                      <td className="px-4 py-3 font-semibold text-white whitespace-nowrap">
                        {row.customer_name || "—"}
                      </td>

                      {/* 8. تاريخ الإنشاء */}
                      <td className="px-4 py-3 font-mono text-white/80 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {formatIsoDateDdMmYyyy(row.techrar_created_at)}
                      </td>

                      {/* 9. تاريخ البداية */}
                      <td className="px-4 py-3 font-mono text-white/80 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {formatIsoDateDdMmYyyy(row.start_date)}
                      </td>

                      {/* 10. تاريخ الانتهاء */}
                      <td className="px-4 py-3 font-mono text-white/80 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {formatIsoDateDdMmYyyy(row.end_date)}
                      </td>

                      {/* 11. نوع الخدمة */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                            row.is_pickup
                              ? "bg-amber-500/15 border-amber-400/35 text-amber-200"
                              : "bg-cyan-500/15 border-cyan-400/35 text-cyan-200"
                          }`}
                        >
                          {row.is_pickup ? "استلام" : "توصيل"}
                        </span>
                      </td>

                      {/* 12. القسيمة */}
                      <td className="px-4 py-3 font-mono text-white/80 whitespace-nowrap" dir="ltr" lang="en">
                        {row.voucher_code || "—"}
                      </td>

                      {/* 13. الحالة */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span
                          className={`inline-flex items-center px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${getStatusPillClass(
                            row.status
                          )}`}
                        >
                          {getTechrarStatusLabelAr(row.status)}
                        </span>
                      </td>

                      {/* 14. عدد الأيام المشتراه */}
                      <td className="px-4 py-3 font-mono font-bold text-white/85 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {row.purchased_days ?? "—"}
                      </td>

                      {/* 15. مجموع الأيام */}
                      <td className="px-4 py-3 font-mono font-bold text-white/85 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {row.num_of_days ?? "—"}
                      </td>

                      {/* 16. الأيام المتبقية */}
                      <td className="px-4 py-3 font-mono font-bold text-emerald-300 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {row.num_of_remaining_days ?? "—"}
                      </td>

                      {/* 17. الأيام المجمدة */}
                      <td className="px-4 py-3 font-mono font-bold text-amber-200 whitespace-nowrap tabular-nums" dir="ltr" lang="en">
                        {row.paused_days ?? 0}
                      </td>

                      {/* 18. ملاحظات */}
                      <td
                        className="px-4 py-3 text-white/75 max-w-[260px] truncate"
                        title={notesCombined !== "—" ? notesCombined : undefined}
                      >
                        {notesCombined}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
