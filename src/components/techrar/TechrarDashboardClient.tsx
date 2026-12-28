"use client";

import React, { useState, useEffect } from "react";
import Link from "next/link";
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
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
  Radio,
  RotateCcw,
} from "lucide-react";
import GlassSelect from "@/components/common/GlassSelect";
import EnglishDatePicker from "@/components/common/EnglishDatePicker";

const RESTAURANT_OPTIONS = [
  { value: "zahi_meals", label: "زاهي ميلز" },
];

const EMPTY_CHART_AXIS_PLACEHOLDER: Array<{ date: string; value: number | null }> = [
  { date: "01", value: null },
  { date: "05", value: null },
  { date: "10", value: null },
  { date: "15", value: null },
  { date: "20", value: null },
  { date: "25", value: null },
  { date: "30", value: null },
];

const glassCardClass =
  "bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:border-white/[0.32] rounded-2xl transition-all duration-200";

export default function TechrarDashboardClient() {
  const [mounted, setMounted] = useState(false);
  const [restaurant, setRestaurant] = useState<string>("zahi_meals");
  const [startDate, setStartDate] = useState<string>("");
  const [endDate, setEndDate] = useState<string>("");
  const [filterAppliedNote, setFilterAppliedNote] = useState<string | null>(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  const handleApplyFilter = (e: React.FormEvent) => {
    e.preventDefault();
    const parts: string[] = ["زاهي ميلز"];
    if (startDate || endDate) {
      parts.push(`${startDate || "—"} → ${endDate || "—"}`);
    }
    setFilterAppliedNote(`تم تجهيز معايير التصفية (${parts.join(" • ")}) — بانتظار ربط API تكرار`);
    setTimeout(() => setFilterAppliedNote(null), 3500);
  };

  const handleResetFilter = () => {
    setRestaurant("zahi_meals");
    setStartDate("");
    setEndDate("");
    setFilterAppliedNote(null);
  };

  return (
    <div className="space-y-6 pb-10" dir="rtl">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.2)] shrink-0">
            <BarChart3 className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-2xl md:text-3xl font-extrabold text-white tracking-tight">
              لوحة التحكم
            </h1>
            <p className="text-xs sm:text-sm text-white/65 font-medium mt-0.5">
              متابعة الحسابات الجديدة والعملاء والاشتراكات وطلبات الاشتراكات
            </p>
          </div>
        </div>
      </div>

      {/* Subtle API Readiness Status Banner */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-2xl bg-sky-500/10 border border-sky-400/30 text-sky-100 text-xs sm:text-sm font-bold backdrop-blur-sm">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-2.5 w-2.5 shrink-0">
            <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-sky-400 opacity-75" />
            <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-sky-400" />
          </span>
          <Radio className="w-4 h-4 text-sky-300 shrink-0" />
          <span>الواجهة جاهزة — في انتظار ربط API تكرار لسحب البيانات الحية</span>
        </div>
        <span className="text-[11px] font-mono text-sky-200/80 px-2.5 py-0.5 rounded-full bg-sky-500/15 border border-sky-400/25" dir="ltr" lang="en">
          Techrar API: Ready
        </span>
      </div>

      {/* Top Filter Bar */}
      <form onSubmit={handleApplyFilter} className={`${glassCardClass} p-4 sm:p-5`}>
        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-end">
          {/* Restaurant Dropdown */}
          <div className="md:col-span-3 space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-bold text-white/80">
              <Store className="w-3.5 h-3.5 text-emerald-300" />
              <span>المطعم</span>
            </label>
            <GlassSelect
              value={restaurant}
              onChange={(e) => setRestaurant(e.target.value)}
              options={RESTAURANT_OPTIONS}
              ariaLabel="المطعم"
              className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3.5 py-2 text-sm font-bold text-white"
            />
          </div>

          {/* Date Range Picker */}
          <div className="md:col-span-6 space-y-1.5">
            <label className="flex items-center gap-1.5 text-xs font-bold text-white/80">
              <CalendarRange className="w-3.5 h-3.5 text-emerald-300" />
              <span>التاريخ</span>
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <EnglishDatePicker
                value={startDate}
                onChange={setStartDate}
                placeholder="من dd/mm/yyyy"
                max={endDate || undefined}
                aria-label="من تاريخ"
              />
              <EnglishDatePicker
                value={endDate}
                onChange={setEndDate}
                placeholder="إلى dd/mm/yyyy"
                min={startDate || undefined}
                aria-label="إلى تاريخ"
              />
            </div>
          </div>

          {/* Filter & Reset Actions */}
          <div className="md:col-span-3 flex items-center gap-2">
            <button
              type="submit"
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/45 text-emerald-100 text-sm font-extrabold transition-all cursor-pointer shadow-[0_0_16px_rgba(16,185,129,0.18)]"
            >
              <Filter className="w-4 h-4 shrink-0" />
              <span>تصفية</span>
            </button>
            {(startDate || endDate) && (
              <button
                type="button"
                onClick={handleResetFilter}
                title="إعادة تعيين"
                aria-label="إعادة تعيين"
                className="p-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.14] border border-white/20 text-white/80 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>

        {filterAppliedNote && (
          <div className="mt-3 pt-3 border-t border-white/10 text-xs text-emerald-200 font-semibold">
            {filterAppliedNote}
          </div>
        )}
      </form>

      {/* KPI Summary Row (2 Cards) */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Card 1: الحسابات الجديدة */}
        <div className={`${glassCardClass} p-6 flex items-center justify-between gap-4`}>
          <div className="space-y-2">
            <span className="text-sm font-bold text-white/75 block">الحسابات الجديدة</span>
            <div
              className="text-3xl sm:text-4xl font-extrabold text-white font-mono tracking-tight tabular-nums"
              dir="ltr"
              lang="en"
            >
              —
            </div>
            <p className="text-[11px] text-white/50 font-medium">
              بانتظار مزامنة بيانات التسجيل من تكرار
            </p>
          </div>
          <div className="w-14 h-14 rounded-2xl bg-sky-500/15 border border-sky-400/30 flex items-center justify-center text-sky-300 shadow-[0_0_20px_rgba(56,189,248,0.18)] shrink-0">
            <UserPlus className="w-7 h-7" />
          </div>
        </div>

        {/* Card 2: العملاء */}
        <div className={`${glassCardClass} p-6 flex items-center justify-between gap-4`}>
          <div className="space-y-2">
            <span className="text-sm font-bold text-white/75 block">العملاء</span>
            <div className="flex items-center gap-3 flex-wrap">
              <span
                className="text-3xl sm:text-4xl font-extrabold text-white font-mono tracking-tight tabular-nums"
                dir="ltr"
                lang="en"
              >
                —
              </span>
              <span
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.08] border border-white/20 text-white/70 text-xs font-mono font-bold tabular-nums"
                dir="ltr"
                lang="en"
                title="مؤشر التغير"
              >
                <TrendingUp className="w-3.5 h-3.5 text-emerald-300/70" />
                <span>—%</span>
              </span>
            </div>
            <p className="text-[11px] text-white/50 font-medium">
              إجمالي العملاء ونسبة النمو للفترة المحددة
            </p>
          </div>
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.18)] shrink-0">
            <Users className="w-7 h-7" />
          </div>
        </div>
      </div>

      {/* Analytics Cards Row (2 Cards with Recharts Smooth Line/Area Charts) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Analytics Card 1: الإشتراكات */}
        <div className={`${glassCardClass} p-6 flex flex-col justify-between gap-5`}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shrink-0">
                <Repeat className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">الإشتراكات</h2>
                <p className="text-xs text-white/55 font-medium">
                  ملخص الاشتراكات المسجلة والنشطة
                </p>
              </div>
            </div>

            <Link
              href="/subscriptions"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/35 text-emerald-200 text-xs font-extrabold transition-colors shrink-0"
            >
              <span>عرض</span>
              <ChevronLeft className="w-4 h-4" />
            </Link>
          </div>

          {/* Metrics Row: المجموع & نشط */}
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
              <div className="text-xs font-bold text-emerald-200/85">نشط</div>
              <div
                className="text-2xl font-extrabold text-emerald-300 font-mono mt-1 tabular-nums"
                dir="ltr"
                lang="en"
              >
                —
              </div>
            </div>
          </div>

          {/* Empty / Ready Recharts Smooth Area Chart */}
          <div className="relative w-full h-[230px] rounded-xl bg-black/20 border border-white/10 p-3" dir="ltr">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={EMPTY_CHART_AXIS_PLACEHOLDER}
                  margin={{ top: 12, right: 14, left: -18, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="techrarSubGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#10b981" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#10b981" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis
                    dataKey="date"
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
                    dataKey="value"
                    stroke="#10b981"
                    strokeWidth={2.5}
                    fill="url(#techrarSubGrad)"
                    connectNulls={false}
                  />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="w-full h-full animate-pulse bg-white/[0.04] rounded-lg" />
            )}

            {/* Clean Empty Chart Overlay */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none" dir="rtl">
              <div className="px-4 py-2 rounded-xl bg-black/55 border border-white/15 backdrop-blur-sm text-xs font-bold text-white/75">
                في انتظار بيانات الاشتراكات الحية من API تكرار
              </div>
            </div>
          </div>
        </div>

        {/* Analytics Card 2: طلبات الاشتراكات */}
        <div className={`${glassCardClass} p-6 flex flex-col justify-between gap-5`}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-400/30 flex items-center justify-center text-cyan-300 shrink-0">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white">طلبات الاشتراكات</h2>
                <p className="text-xs text-white/55 font-medium">
                  حالة طلبات التوصيل اليومية للاشتراكات
                </p>
              </div>
            </div>

            <button
              type="button"
              disabled
              aria-disabled="true"
              title="قريباً بعد ربط API تكرار"
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/15 text-white/40 text-xs font-extrabold cursor-not-allowed shrink-0"
            >
              <span>عرض</span>
              <ChevronLeft className="w-4 h-4" />
            </button>
          </div>

          {/* Metrics Row: المجموع & تم التوصيل */}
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

          {/* Empty / Ready Recharts Smooth Area Chart */}
          <div className="relative w-full h-[230px] rounded-xl bg-black/20 border border-white/10 p-3" dir="ltr">
            {mounted ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart
                  data={EMPTY_CHART_AXIS_PLACEHOLDER}
                  margin={{ top: 12, right: 14, left: -18, bottom: 0 }}
                >
                  <defs>
                    <linearGradient id="techrarOrdersGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.08)" vertical={false} />
                  <XAxis
                    dataKey="date"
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
                    dataKey="value"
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

            {/* Clean Empty Chart Overlay */}
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none" dir="rtl">
              <div className="px-4 py-2 rounded-xl bg-black/55 border border-white/15 backdrop-blur-sm text-xs font-bold text-white/75">
                في انتظار بيانات طلبات الاشتراكات الحية من API تكرار
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
