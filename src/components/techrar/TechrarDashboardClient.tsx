"use client";

import React, { useState, useEffect, useCallback } from "react";
import Link from "next/link";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import {
  BarChart3,
  Store,
  CalendarRange,
  Filter,
  UserPlus,
  Users,
  TrendingUp,
  Repeat,
  ShoppingBag,
  ChevronLeft,
  RotateCcw,
  Loader2,
  AlertTriangle,
  X,
  Trophy,
  Award,
  CalendarClock,
  CalendarDays,
  Sparkles,
  RefreshCcw,
  Boxes,
  Info,
} from "lucide-react";
import GlassSelect from "@/components/common/GlassSelect";
import EnglishDatePicker from "@/components/common/EnglishDatePicker";
import { getRiyadhTodayIso, subtractDaysIso } from "@/lib/techrar-subscriptions";

const RESTAURANT_OPTIONS = [{ value: "zahi_meals", label: "زاهي ميلز" }];

const EMPTY_CHART_AXIS_PLACEHOLDER: Array<{ label: string; total: number | null; active: number | null }> = [
  { label: "01", total: null, active: null },
  { label: "05", total: null, active: null },
  { label: "10", total: null, active: null },
  { label: "15", total: null, active: null },
  { label: "20", total: null, active: null },
  { label: "25", total: null, active: null },
  { label: "30", total: null, active: null },
];

const glassCardClass =
  "bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:border-white/[0.32] rounded-2xl transition-all duration-200";

interface SubscriptionsSummary {
  totalSubscriptions: number;
  activeSubscriptions: number;
  activePercentage: number;
  pausedSubscriptions: number;
  expiringThisMonth: number;
  expiringNextMonth: number;
  firstTimeCount: number;
  renewalCount: number;
  autoRenewCount: number;
  lastSyncedAt: string | null;
}

interface TopPlanItem {
  name: string;
  days: number | null;
  count: number;
}

interface ChartSeriesPoint {
  key: string;
  label: string;
  total: number;
  active: number;
}

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return Number(val).toLocaleString("en-US");
}

function getDefault90DayRange(): { fromDate: string; toDate: string } {
  const today = getRiyadhTodayIso();
  return {
    fromDate: subtractDaysIso(today, 89),
    toDate: today,
  };
}

function getPresetRanges(): Array<{
  id: string;
  label: string;
  fromDate: string;
  toDate: string;
}> {
  const today = getRiyadhTodayIso();
  const [yStr, mStr] = today.split("-");
  const year = Number(yStr);
  const month = Number(mStr);

  const thisMonthStart = `${year}-${String(month).padStart(2, "0")}-01`;

  const prevYear = month === 1 ? year - 1 : year;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevLastDay = new Date(Date.UTC(prevYear, prevMonth, 0)).getUTCDate();
  const prevMonthStart = `${prevYear}-${String(prevMonth).padStart(2, "0")}-01`;
  const prevMonthEnd = `${prevYear}-${String(prevMonth).padStart(2, "0")}-${String(prevLastDay).padStart(2, "0")}`;

  return [
    { id: "this_month", label: "هذا الشهر", fromDate: thisMonthStart, toDate: today },
    { id: "last_month", label: "الشهر الماضي", fromDate: prevMonthStart, toDate: prevMonthEnd },
    { id: "last_30", label: "آخر 30 يوماً", fromDate: subtractDaysIso(today, 29), toDate: today },
    { id: "last_90", label: "آخر 90 يوماً", fromDate: subtractDaysIso(today, 89), toDate: today },
  ];
}

function getDaysBetweenIso(fromDate: string, toDate: string): number {
  if (!fromDate || !toDate) return 0;
  const a = Date.parse(`${fromDate}T00:00:00Z`);
  const b = Date.parse(`${toDate}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 0;
  return Math.max(0, Math.round((b - a) / 86_400_000));
}

export default function TechrarDashboardClient() {
  const [mounted, setMounted] = useState(false);
  const [restaurant, setRestaurant] = useState<string>("zahi_meals");

  // Default single date-range field: last 90 days in Asia/Riyadh
  const [startDate, setStartDate] = useState<string>(() => getDefault90DayRange().fromDate);
  const [endDate, setEndDate] = useState<string>(() => getDefault90DayRange().toDate);
  const [appliedRange, setAppliedRange] = useState<{
    fromDate: string;
    toDate: string;
    seq: number;
  }>(() => {
    const def = getDefault90DayRange();
    return { fromDate: def.fromDate, toDate: def.toDate, seq: 0 };
  });

  const [summary, setSummary] = useState<SubscriptionsSummary | null>(null);
  const [topPlans, setTopPlans] = useState<TopPlanItem[]>([]);
  const [chartSeries, setChartSeries] = useState<ChartSeriesPoint[]>([]);
  const [needsInitialSync, setNeedsInitialSync] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshingLive, setIsRefreshingLive] = useState(false);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const loadSummary = useCallback(async (fromDate: string, toDate: string) => {
    setIsLoading(true);
    try {
      const params = new URLSearchParams();
      params.set("summaryOnly", "true");
      if (fromDate) params.set("fromDate", fromDate);
      if (toDate) params.set("toDate", toDate);

      const res = await fetch(`/api/subscriptions?${params.toString()}`, {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر تحميل ملخص الاشتراكات");
      }

      setSummary(json.summary ?? null);
      setTopPlans(Array.isArray(json.topPlans) ? json.topPlans : []);
      setChartSeries(Array.isArray(json.chartSeries) ? json.chartSeries : []);
      setNeedsInitialSync(Boolean(json.needsInitialSync));
    } catch (err: unknown) {
      setWarningMsg(err instanceof Error ? err.message : "تعذر تحميل ملخص الاشتراكات");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSummary(appliedRange.fromDate, appliedRange.toDate);
  }, [appliedRange, loadSummary]);

  const handleApplyFilter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRefreshingLive) return;

    setWarningMsg(null);
    setIsRefreshingLive(true);

    try {
      // Fast live incremental refresh (1 page, page_size=500, ~4.6s)
      const syncRes = await fetch("/api/subscriptions/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "incremental" }),
        cache: "no-store",
      });
      const syncJson = await syncRes.json().catch(() => ({}));
      if (!syncRes.ok || !syncJson?.success) {
        setWarningMsg(
          "تعذر التحديث المباشر من تكرار — يتم عرض آخر بيانات محفوظة في قاعدة البيانات."
        );
      }
    } catch {
      setWarningMsg(
        "انتهت مهلة التحديث المباشر من تكرار — يتم عرض آخر بيانات محفوظة في قاعدة البيانات."
      );
    } finally {
      setIsRefreshingLive(false);
      // Always reload summary, interactive chart, and topPlans from Supabase
      setAppliedRange((prev) => ({
        fromDate: startDate,
        toDate: endDate,
        seq: prev.seq + 1,
      }));
    }
  };

  const handleResetFilter = () => {
    const def = getDefault90DayRange();
    setRestaurant("zahi_meals");
    setStartDate(def.fromDate);
    setEndDate(def.toDate);
    setWarningMsg(null);
    setAppliedRange((prev) => ({
      fromDate: def.fromDate,
      toDate: def.toDate,
      seq: prev.seq + 1,
    }));
  };

  const handleSelectPreset = (fromDate: string, toDate: string) => {
    setStartDate(fromDate);
    setEndDate(toDate);
    setWarningMsg(null);
    setAppliedRange((prev) => ({
      fromDate,
      toDate,
      seq: prev.seq + 1,
    }));
  };

  const presetRanges = getPresetRanges();
  const selectedRangeDays = getDaysBetweenIso(startDate, endDate);
  const exceeds90Days = selectedRangeDays > 90;

  const hasLiveSubscriptions = Boolean(summary && !needsInitialSync);
  const hasChartData = hasLiveSubscriptions && chartSeries.length > 0;

  return (
    <div className="space-y-4 pb-10" dir="rtl">
      {/* Header Row (No sync button / last sync controls on /techrar-dashboard) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pt-2 md:pt-0">
        <div className="flex items-center gap-3 pr-16 md:pr-0">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_18px_rgba(16,185,129,0.2)] shrink-0">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              لوحة التحكم
            </h1>
            <p className="text-xs text-white/60 font-medium">
              نظرة شاملة على مؤشرات تكرار والاشتراكات والباقات الأعلى مبيعاً
            </p>
          </div>
        </div>
      </div>

      {/* Subtle Non-Blocking Warning Banner (if live Techrar refresh timed out) */}
      {warningMsg && (
        <div className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-2xl border bg-amber-500/10 border-amber-400/30 text-amber-100 text-xs sm:text-sm font-bold">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0" />
            <span>{warningMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setWarningMsg(null)}
            aria-label="إغلاق التنبيه"
            className="p-1 rounded-lg hover:bg-white/10 text-white/70 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Filter Toolbar */}
      <form onSubmit={handleApplyFilter} className={`${glassCardClass} p-3.5 sm:p-4`}>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
          {/* Restaurant */}
          <div className="md:col-span-3 space-y-1">
            <label className="flex items-center gap-1.5 text-xs font-bold text-white/80">
              <Store className="w-3.5 h-3.5 text-emerald-300" />
              <span>المطعم</span>
            </label>
            <GlassSelect
              value={restaurant}
              onChange={(e) => setRestaurant(e.target.value)}
              options={RESTAURANT_OPTIONS}
              ariaLabel="المطعم"
              className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs sm:text-sm font-bold text-white"
            />
          </div>

          {/* Single Unified Date-Range Field (Defaults to last 90 days in Asia/Riyadh) */}
          <div className="md:col-span-6 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-xs font-bold text-white/80">
                <CalendarRange className="w-3.5 h-3.5 text-emerald-300" />
                <span>التاريخ</span>
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {presetRanges.map((preset) => {
                  const isActivePreset =
                    startDate === preset.fromDate && endDate === preset.toDate;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      disabled={isRefreshingLive}
                      onClick={() => handleSelectPreset(preset.fromDate, preset.toDate)}
                      className={`px-2 py-0.5 rounded-lg border text-[11px] font-bold transition-colors cursor-pointer ${
                        isActivePreset
                          ? "bg-emerald-500/25 border-emerald-400/45 text-emerald-100"
                          : "bg-white/[0.04] hover:bg-white/[0.12] border-white/15 text-white/75 hover:text-white"
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>
            <div
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5 bg-black/40 border border-white/20 rounded-xl p-1"
              dir="ltr"
              lang="en-GB"
            >
              <div className="flex-1 min-w-0">
                <EnglishDatePicker
                  value={startDate}
                  onChange={setStartDate}
                  placeholder="dd/mm/yyyy"
                  max={endDate || undefined}
                  allowClear={false}
                  className="!bg-transparent !border-transparent hover:!bg-white/[0.06] !py-1.5"
                />
              </div>
              <span className="hidden sm:inline-block text-white/45 font-mono text-xs px-1 select-none">
                —
              </span>
              <div className="flex-1 min-w-0">
                <EnglishDatePicker
                  value={endDate}
                  onChange={setEndDate}
                  placeholder="dd/mm/yyyy"
                  min={startDate || undefined}
                  allowClear={false}
                  className="!bg-transparent !border-transparent hover:!bg-white/[0.06] !py-1.5"
                />
              </div>
            </div>
          </div>

          {/* Filter & Reset */}
          <div className="md:col-span-3 flex items-center gap-2">
            <button
              type="submit"
              disabled={isRefreshingLive}
              className="flex-1 flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 disabled:opacity-60 border border-emerald-400/45 text-emerald-100 text-xs sm:text-sm font-extrabold transition-all cursor-pointer disabled:cursor-wait"
            >
              {isRefreshingLive ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Filter className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{isRefreshingLive ? "جاري التحديث..." : "تصفية"}</span>
            </button>
            <button
              type="button"
              onClick={handleResetFilter}
              disabled={isRefreshingLive}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/20 text-white/80 hover:text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5 shrink-0" />
              <span>إعادة ضبط</span>
            </button>
          </div>
        </div>

        {/* Subtle Non-Blocking Arabic Note when selected range exceeds 90 days */}
        {exceeds90Days && (
          <div className="mt-2.5 pt-2.5 border-t border-white/10 flex items-center gap-2 text-[11px] sm:text-xs text-sky-200/85 font-medium">
            <Info className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span>
              يعرض نظام زاهي كامل الفترة المختارة؛ بينما تقتصر لوحة تكرار عادةً على عرض نحو 90 يوماً.
            </span>
          </div>
        )}
      </form>

      {/* Row 1: Compact 2-Column Split Row (الحسابات الجديدة + العملاء) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Card 1 (Right): الحسابات الجديدة */}
        <div className={`${glassCardClass} px-5 py-4 flex items-center justify-between gap-4`}>
          <div className="space-y-1">
            <span className="text-xs sm:text-sm font-bold text-white/75 block">
              الحسابات الجديدة
            </span>
            <div
              className="text-2xl sm:text-3xl font-extrabold text-white font-mono tracking-tight tabular-nums"
              dir="ltr"
              lang="en"
            >
              —
            </div>
            <p className="text-[11px] text-white/50 font-medium">
              بانتظار ربط نقطة الحسابات الجديدة من تكرار
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
            <UserPlus className="w-5 h-5" />
          </div>
        </div>

        {/* Card 2 (Left): العملاء */}
        <div className={`${glassCardClass} px-5 py-4 flex items-center justify-between gap-4`}>
          <div className="space-y-1">
            <span className="text-xs sm:text-sm font-bold text-white/75 block">العملاء</span>
            <div className="flex items-center gap-2.5 flex-wrap">
              <span
                className="text-2xl sm:text-3xl font-extrabold text-white font-mono tracking-tight tabular-nums"
                dir="ltr"
                lang="en"
              >
                —
              </span>
              <span
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white/[0.08] border border-white/20 text-white/70 text-[11px] font-mono font-bold tabular-nums"
                dir="ltr"
                lang="en"
              >
                <TrendingUp className="w-3 h-3 text-emerald-300/70" />
                <span>-%</span>
              </span>
            </div>
            <p className="text-[11px] text-white/50 font-medium">
              بانتظار ربط نقطة العملاء من تكرار
            </p>
          </div>
          <div className="w-11 h-11 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
            <Users className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Row 2: 2-Column Equal Analytics Cards (الإشتراكات + طلبات الاشتراكات) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Right Card: الإشتراكات (Standalone & Clean like Techrar) */}
        <div className={`${glassCardClass} p-5 flex flex-col justify-between gap-4 h-full`}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                <Repeat className="w-4 h-4" />
              </div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">الإشتراكات</h2>
            </div>

            <Link
              href="/subscriptions"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-extrabold transition-colors shrink-0"
            >
              <span>عرض</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </Link>
          </div>

          {/* Metrics Row: المجموع (with active ratio pill) & نشط */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white/65">المجموع</span>
                {hasLiveSubscriptions && summary && (
                  <span
                    className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 text-[11px] font-mono font-bold tabular-nums"
                    dir="ltr"
                    lang="en"
                    title="نسبة النشط إلى المجموع"
                  >
                    {summary.activePercentage}%
                  </span>
                )}
              </div>
              <div
                className="text-2xl font-extrabold text-white font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.totalSubscriptions) : "—"}
              </div>
            </div>

            <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-3">
              <div className="text-xs font-bold text-emerald-200/85">نشط</div>
              <div
                className="text-2xl font-extrabold text-emerald-300 font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.activeSubscriptions) : "—"}
              </div>
            </div>
          </div>

          {/* Interactive Recharts Smooth Area Chart (Monthly > 45d, Daily <= 45d) */}
          <div className="relative w-full h-[210px] rounded-xl bg-black/20 border border-white/10 p-3" dir="ltr">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={hasChartData ? chartSeries : EMPTY_CHART_AXIS_PLACEHOLDER}
                  margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="techrarSubTotalGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#38bdf8" stopOpacity={0.28} />
                      <stop offset="95%" stopColor="#38bdf8" stopOpacity={0.0} />
                    </linearGradient>
                    <linearGradient id="techrarSubActiveGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.38} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    stroke="rgba(255,255,255,0.35)"
                    tick={{ fill: "rgba(255,255,255,0.6)", fontSize: 11, fontFamily: "monospace" }}
                    axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={hasChartData ? [0, "auto"] : [0, 100]}
                    stroke="rgba(255,255,255,0.35)"
                    tick={{ fill: "rgba(255,255,255,0.6)", fontSize: 11, fontFamily: "monospace" }}
                    axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                    tickLine={false}
                  />
                  {hasChartData && (
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload || payload.length === 0) return null;
                        const pt = payload[0].payload as ChartSeriesPoint;
                        return (
                          <div
                            className="bg-[#090d16]/95 backdrop-blur-xl border border-white/20 rounded-xl px-3.5 py-2.5 shadow-2xl text-xs space-y-1.5 min-w-[160px]"
                            dir="rtl"
                          >
                            <div
                              className="font-mono font-bold text-white/90 border-b border-white/15 pb-1 text-left"
                              dir="ltr"
                              lang="en"
                            >
                              {pt.label}
                            </div>
                            <div className="flex items-center justify-between gap-4 text-sky-200 font-bold">
                              <span>المجموع:</span>
                              <span className="font-mono tabular-nums" dir="ltr" lang="en">
                                {fmtNum(pt.total)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-4 text-emerald-300 font-bold">
                              <span>نشط:</span>
                              <span className="font-mono tabular-nums" dir="ltr" lang="en">
                                {fmtNum(pt.active)}
                              </span>
                            </div>
                          </div>
                        );
                      }}
                    />
                  )}
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#38bdf8"
                    strokeWidth={2}
                    fill="url(#techrarSubTotalGrad)"
                    connectNulls={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="active"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fill="url(#techrarSubActiveGrad)"
                    connectNulls={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="w-full h-full animate-pulse bg-white/[0.04] rounded-lg" />
            )}

            {!hasChartData && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none" dir="rtl">
                <div className="px-3.5 py-1.5 rounded-xl bg-black/55 border border-white/15 backdrop-blur-sm text-xs font-bold text-white/75">
                  {isLoading
                    ? "جاري تحميل المنحنى..."
                    : needsInitialSync
                    ? "في انتظار مزامنة الاشتراكات من API تكرار"
                    : "لا توجد اشتراكات ضمن نطاق التاريخ المحدد"}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Left Card: طلبات الاشتراكات (Matching Height & Layout — Clean Waiting State) */}
        <div className={`${glassCardClass} p-5 flex flex-col justify-between gap-4 h-full`}>
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <ShoppingBag className="w-4 h-4" />
              </div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">طلبات الاشتراكات</h2>
            </div>

            <button
              type="button"
              disabled
              aria-disabled="true"
              title="قريباً بعد ربط نقطة طلبات الاشتراكات"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/15 text-white/40 text-xs font-extrabold cursor-not-allowed shrink-0"
            >
              <span>عرض</span>
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-3">
              <div className="text-xs font-bold text-white/65">المجموع</div>
              <div
                className="text-2xl font-extrabold text-white font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                —
              </div>
            </div>
            <div className="rounded-xl bg-white/[0.04] border border-white/15 px-4 py-3">
              <div className="text-xs font-bold text-cyan-200/85">تم التوصيل</div>
              <div
                className="text-2xl font-extrabold text-cyan-300 font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                —
              </div>
            </div>
          </div>

          <div className="relative w-full h-[210px] rounded-xl bg-black/20 border border-white/10 p-3" dir="ltr">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={EMPTY_CHART_AXIS_PLACEHOLDER}
                  margin={{ top: 10, right: 12, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="techrarOrdersGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis
                    dataKey="label"
                    stroke="rgba(255,255,255,0.35)"
                    tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 11, fontFamily: "monospace" }}
                    axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                    tickLine={false}
                  />
                  <YAxis
                    domain={[0, 100]}
                    stroke="rgba(255,255,255,0.35)"
                    tick={{ fill: "rgba(255,255,255,0.5)", fontSize: 11, fontFamily: "monospace" }}
                    axisLine={{ stroke: "rgba(255,255,255,0.14)" }}
                    tickLine={false}
                  />
                  <Area
                    type="monotone"
                    dataKey="total"
                    stroke="#06b6d4"
                    strokeWidth={2.5}
                    fill="url(#techrarOrdersGrad)"
                    connectNulls={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="w-full h-full animate-pulse bg-white/[0.04] rounded-lg" />
            )}

            <div className="absolute inset-0 flex items-center justify-center pointer-events-none" dir="rtl">
              <div className="px-3.5 py-1.5 rounded-xl bg-black/55 border border-white/15 backdrop-blur-sm text-xs font-bold text-white/75">
                في انتظار بيانات طلبات الاشتراكات الحية من API تكرار
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Row 3: 2-Column Equal Cards (الباقات الأعلى مبيعاً LIVE + أعلى عملاء التوصية مكسباً) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Right Card: الباقات الأعلى مبيعاً (LIVE Top 10 from Supabase) */}
        <div className={`${glassCardClass} p-5 flex flex-col gap-3 h-full`}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
                <Trophy className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-base sm:text-lg font-extrabold text-white">
                  الباقات الأعلى مبيعاً
                </h2>
                <p className="text-[11px] text-white/55 font-medium">
                  أعلى{" "}
                  <span className="font-mono" dir="ltr" lang="en">
                    10
                  </span>{" "}
                  باقات حسب عدد الاشتراكات
                </p>
              </div>
            </div>

            {hasLiveSubscriptions && topPlans.length > 0 && (
              <span className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
                بيانات حية
              </span>
            )}
          </div>

          <div className="rounded-xl border border-white/15 bg-black/20 overflow-hidden flex-1">
            <div className="overflow-x-auto max-h-[320px] overflow-y-auto glass-scrollbar">
              <table className="w-full text-right border-collapse">
                <thead className="sticky top-0 bg-[#0d141d]/95 backdrop-blur-md border-b border-white/15">
                  <tr>
                    <th className="px-4 py-2.5 text-xs font-extrabold text-white/80">الاسم</th>
                    <th className="px-3 py-2.5 text-xs font-extrabold text-white/80 text-center w-20">
                      أيام
                    </th>
                    <th className="px-4 py-2.5 text-xs font-extrabold text-white/80 text-left w-24">
                      العدد
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {isLoading ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-12 text-center text-xs text-white/65 font-bold">
                        <div className="flex items-center justify-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-emerald-300" />
                          <span>جاري تحميل الباقات...</span>
                        </div>
                      </td>
                    </tr>
                  ) : topPlans.length === 0 ? (
                    <tr>
                      <td colSpan={3} className="px-4 py-14 text-center text-xs text-white/60 font-bold">
                        {needsInitialSync
                          ? "لا توجد باقات مسحوبة بعد — اضغط «تصفية» لسحب البيانات"
                          : "لا توجد باقات ضمن نطاق التاريخ المحدد"}
                      </td>
                    </tr>
                  ) : (
                    topPlans.map((plan, idx) => (
                      <tr
                        key={`${plan.name}-${plan.days ?? "na"}-${idx}`}
                        className="border-b border-white/10 last:border-b-0 hover:bg-white/[0.04] transition-colors text-xs"
                      >
                        <td className="px-4 py-2.5 font-bold text-white/90 max-w-[260px] truncate" title={plan.name}>
                          {plan.name}
                        </td>
                        <td
                          className="px-3 py-2.5 text-center font-mono font-bold text-white/75 tabular-nums"
                          dir="ltr"
                          lang="en"
                        >
                          {plan.days !== null ? plan.days : "—"}
                        </td>
                        <td
                          className="px-4 py-2.5 text-left font-mono font-extrabold text-emerald-300 tabular-nums"
                          dir="ltr"
                          lang="en"
                        >
                          {fmtNum(plan.count)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Left Card: أعلى عملاء التوصية مكسباً (Waiting State) */}
        <div className={`${glassCardClass} p-5 flex flex-col gap-3 h-full`}>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
              <Award className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-white">
                أعلى عملاء التوصية مكسباً
              </h2>
              <p className="text-[11px] text-white/55 font-medium">
                أكثر العملاء تحقيقاً للمكافآت عبر برنامج التوصية
              </p>
            </div>
          </div>

          <div className="flex-1 min-h-[260px] rounded-xl border border-white/15 bg-black/20 flex flex-col items-center justify-center text-center p-6 gap-2.5">
            <div className="w-12 h-12 rounded-2xl bg-white/[0.05] border border-white/15 flex items-center justify-center text-white/40">
              <Award className="w-6 h-6" />
            </div>
            <p className="text-xs sm:text-sm font-bold text-white/75">
              بانتظار ربط برنامج التوصية من تكرار
            </p>
            <span className="text-[11px] text-white/45 font-medium">
              ستظهر قائمة أعلى عملاء التوصية تلقائياً فور توفر نقطة الربط
            </span>
          </div>
        </div>
      </div>

      {/* Row 4: Separate Standalone Strip — مؤشرات التنبؤ والتجديد (مخصصة لحساب المخزون) */}
      <section className="space-y-2.5 pt-2">
        <div className="flex items-center gap-2 px-1">
          <Boxes className="w-4 h-4 text-emerald-300 shrink-0" />
          <h3 className="text-sm font-extrabold text-white/90">
            مؤشرات التنبؤ والتجديد (مخصصة لحساب المخزون)
          </h3>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          {/* تنتهي هذا الشهر */}
          <div className={`${glassCardClass} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div>
              <div className="text-xs font-bold text-amber-200/85">تنتهي هذا الشهر</div>
              <div
                className="text-xl sm:text-2xl font-extrabold text-white font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.expiringThisMonth) : "—"}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
              <CalendarClock className="w-5 h-5" />
            </div>
          </div>

          {/* الشهر القادم */}
          <div className={`${glassCardClass} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div>
              <div className="text-xs font-bold text-sky-200/85">الشهر القادم</div>
              <div
                className="text-xl sm:text-2xl font-extrabold text-white font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.expiringNextMonth) : "—"}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shrink-0">
              <CalendarDays className="w-5 h-5" />
            </div>
          </div>

          {/* جديد */}
          <div className={`${glassCardClass} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div>
              <div className="text-xs font-bold text-emerald-200/85">جديد</div>
              <div
                className="text-xl sm:text-2xl font-extrabold text-emerald-300 font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.firstTimeCount) : "—"}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
          </div>

          {/* تجديد */}
          <div className={`${glassCardClass} px-4 py-3.5 flex items-center justify-between gap-3`}>
            <div>
              <div className="text-xs font-bold text-violet-200/85">تجديد</div>
              <div
                className="text-xl sm:text-2xl font-extrabold text-violet-200 font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                {isLoading ? "..." : hasLiveSubscriptions ? fmtNum(summary?.renewalCount) : "—"}
              </div>
            </div>
            <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-400/30 flex items-center justify-center text-violet-300 shrink-0">
              <RefreshCcw className="w-5 h-5" />
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
