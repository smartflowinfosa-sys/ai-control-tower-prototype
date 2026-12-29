"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Activity,
  Clock,
  AlertCircle,
  Snowflake,
  RefreshCw,
  Loader2,
  AlertTriangle,
  X,
} from "lucide-react";

const glassCardClass =
  "bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:border-white/[0.32] rounded-2xl transition-all duration-200";

interface OperationalBreakdown {
  allConfirmed: number;
  trulyRunningToday: number;
  notStartedYetFuture: number;
  confirmedZeroRemaining: number;
  confirmedWithPausedDays: number;
}

function fmtNum(val: number | null | undefined): string {
  if (val === null || val === undefined) return "—";
  return Number(val).toLocaleString("en-US");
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

export default function TechrarOperationalClient() {
  const [breakdown, setBreakdown] = useState<OperationalBreakdown | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [needsInitialSync, setNeedsInitialSync] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [warningMsg, setWarningMsg] = useState<string | null>(null);

  const loadOperational = useCallback(async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/subscriptions?summaryOnly=true", {
        cache: "no-store",
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || "تعذر تحميل بيانات الوضع التشغيلي");
      }

      setBreakdown(json.operationalBreakdown ?? null);
      setLastSyncedAt(json.summary?.lastSyncedAt ?? null);
      setNeedsInitialSync(Boolean(json.needsInitialSync));
    } catch (err: unknown) {
      setWarningMsg(err instanceof Error ? err.message : "تعذر تحميل بيانات الوضع التشغيلي");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadOperational();
  }, [loadOperational]);

  const handleRefresh = async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    setWarningMsg(null);
    try {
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
      await loadOperational();
      setIsRefreshing(false);
    }
  };

  const hasLive = Boolean(breakdown && !needsInitialSync);
  const lastSyncedFormatted = formatTimestampRiyadhEn(lastSyncedAt);

  return (
    <div className="space-y-6 pb-10" dir="rtl">
      {/* Page Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pt-2 md:pt-0">
        <div className="flex items-center gap-3.5 pr-16 md:pr-0">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.2)] shrink-0">
            <Activity className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              الوضع الفعلي للاشتراكات
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start lg:self-auto">
          <div
            className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500/10 border border-sky-400/30 text-sky-100 text-xs font-mono font-bold tabular-nums"
            dir="ltr"
            lang="en"
          >
            <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
            <span>last syn: {lastSyncedFormatted || "—"}</span>
          </div>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={isRefreshing}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-60 border border-emerald-400/40 text-emerald-100 text-xs sm:text-sm font-extrabold transition-all cursor-pointer disabled:cursor-wait shadow-[0_0_14px_rgba(16,185,129,0.18)]"
          >
            {isRefreshing ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <RefreshCw className="w-4 h-4 shrink-0" />
            )}
            <span>{isRefreshing ? "جاري التحديث..." : "تحديث"}</span>
          </button>
        </div>
      </div>

      {/* Non-blocking Warning Banner */}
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

      {/* 4 Operational KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* 1. ساري فعلياً اليوم (Primary Operational Metric) */}
        <div className="bg-emerald-500/[0.10] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-emerald-400/45 shadow-[0_6px_24px_rgba(16,185,129,0.16),inset_0_1px_0_rgba(16,185,129,0.28)] hover:border-emerald-300/60 rounded-2xl transition-all duration-200 px-5 py-5 flex items-center justify-between gap-3">
          <div>
            <div className="text-xs sm:text-sm font-extrabold text-emerald-200">
              ساري فعلياً اليوم
            </div>
            <div
              className="text-3xl sm:text-4xl font-extrabold text-emerald-300 font-mono mt-1.5 tabular-nums"
              dir="ltr"
              lang="en"
            >
              {isLoading ? "..." : hasLive ? fmtNum(breakdown?.trulyRunningToday) : "—"}
            </div>
            <div className="text-[11px] text-emerald-200/75 font-semibold mt-1">
              المؤشر التشغيلي الأساسي
            </div>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/20 border border-emerald-400/45 flex items-center justify-center text-emerald-300 shrink-0">
            <Activity className="w-6 h-6" />
          </div>
        </div>

        {/* 2. لم تبدأ بعد (مستقبلية) */}
        <div className={`${glassCardClass} px-5 py-5 flex items-center justify-between gap-3`}>
          <div>
            <div className="text-xs sm:text-sm font-bold text-teal-200/90">
              لم تبدأ بعد (مستقبلية)
            </div>
            <div
              className="text-2xl sm:text-3xl font-extrabold text-teal-200 font-mono mt-1.5 tabular-nums"
              dir="ltr"
              lang="en"
            >
              {isLoading ? "..." : hasLive ? fmtNum(breakdown?.notStartedYetFuture) : "—"}
            </div>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-teal-500/15 border border-teal-400/30 flex items-center justify-center text-teal-300 shrink-0">
            <Clock className="w-6 h-6" />
          </div>
        </div>

        {/* 3. مؤكد بدون رصيد (0 أيام) */}
        <div className={`${glassCardClass} px-5 py-5 flex items-center justify-between gap-3`}>
          <div>
            <div className="text-xs sm:text-sm font-bold text-amber-200/90">
              مؤكد بدون رصيد (0 أيام)
            </div>
            <div
              className="text-2xl sm:text-3xl font-extrabold text-amber-200 font-mono mt-1.5 tabular-nums"
              dir="ltr"
              lang="en"
            >
              {isLoading ? "..." : hasLive ? fmtNum(breakdown?.confirmedZeroRemaining) : "—"}
            </div>
            <div className="text-[11px] text-amber-200/70 font-medium mt-1">
              سبب فرق أرقام تكرار
            </div>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-300 shrink-0">
            <AlertCircle className="w-6 h-6" />
          </div>
        </div>

        {/* 4. لديها أيام تجميد */}
        <div className={`${glassCardClass} px-5 py-5 flex items-center justify-between gap-3`}>
          <div>
            <div className="text-xs sm:text-sm font-bold text-purple-200/90">
              لديها أيام تجميد
            </div>
            <div
              className="text-2xl sm:text-3xl font-extrabold text-purple-200 font-mono mt-1.5 tabular-nums"
              dir="ltr"
              lang="en"
            >
              {isLoading ? "..." : hasLive ? fmtNum(breakdown?.confirmedWithPausedDays) : "—"}
            </div>
            <div className="text-[11px] text-purple-200/70 font-medium mt-1">
              مشمولة ضمن الإجمالي (لا تُجمع منفصلة)
            </div>
          </div>
          <div className="w-12 h-12 rounded-2xl bg-purple-500/15 border border-purple-400/30 flex items-center justify-center text-purple-300 shrink-0">
            <Snowflake className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* Footnote */}
      <div className={`${glassCardClass} px-5 py-3.5 flex items-center justify-between gap-3`}>
        <span className="text-xs sm:text-sm text-white/75 font-bold">
          الإجمالي في تكرار:
        </span>
        <span
          className="text-base sm:text-lg font-mono font-extrabold text-white tabular-nums"
          dir="ltr"
          lang="en"
        >
          {isLoading ? "..." : hasLive ? fmtNum(breakdown?.allConfirmed) : "—"}
        </span>
      </div>
    </div>
  );
}
