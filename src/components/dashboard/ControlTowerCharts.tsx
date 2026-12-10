"use client";

import React, { useState, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  ComposedChart,
  Bar,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { TrendingUp, PieChart as PieIcon, Database, AlertCircle } from 'lucide-react';
import { useLanguage } from '@/components/common/LanguageContext';
import { compareItemCodes } from '@/constants/inventoryCodes';
import type {
  DashboardInventoryRow,
  DashboardConsumptionRow,
} from '@/components/dashboard/DashboardClientView';

const toEnglishDigits = (val?: string | number | null): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
};

const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function parseLocalDate(iso: string): Date | null {
  const match = String(iso || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  return new Date(y, m - 1, d);
}

function formatLocalIso(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDdMm(d: Date): string {
  const day = String(d.getDate()).padStart(2, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${m}`;
}

function formatDdMmYyyy(d: Date): string {
  const day = String(d.getDate()).padStart(2, '0');
  const m = String(d.getMonth() + 1).padStart(2, '0');
  return `${day}/${m}/${d.getFullYear()}`;
}

interface ConsumptionChartPoint {
  xKey: string;
  topLabel: string;
  subLabel: string;
  tooltipTitle: string;
  tooltipDateRange: string;
  consumed: number;
  averageValue: number;
}

function TwoLineXAxisTick({
  x = 0,
  y = 0,
  payload,
  pointsMap,
}: {
  x?: number;
  y?: number;
  payload?: { value?: string };
  pointsMap: Map<string, ConsumptionChartPoint>;
}) {
  const key = String(payload?.value || '');
  const point = pointsMap.get(key);
  const topLabel = point?.topLabel || key;
  const subLabel = point?.subLabel || '';

  return (
    <g transform={`translate(${x},${y})`}>
      <text
        x={0}
        y={0}
        dy={12}
        textAnchor="middle"
        fill="#e2e8f0"
        fontSize={12}
        fontWeight={600}
        fontFamily="monospace"
      >
        {toEnglishDigits(topLabel)}
      </text>
      <text
        x={0}
        y={12}
        dy={16}
        textAnchor="middle"
        fill="#94a3b8"
        fontSize={11}
        fontWeight={500}
        fontFamily="sans-serif"
      >
        {toEnglishDigits(subLabel)}
      </text>
    </g>
  );
}

export default function ControlTowerCharts({
  inventoryItems = [],
  consumptionHistory = [],
}: {
  inventoryItems?: DashboardInventoryRow[];
  consumptionHistory?: DashboardConsumptionRow[];
}) {
  const { lang } = useLanguage();
  const [mounted, setMounted] = useState(false);
  const [period, setPeriod] = useState<'7d' | 'month'>('month');
  const [selectedItemCode, setSelectedItemCode] = useState<string>('ALL');

  useEffect(() => {
    setMounted(true);
  }, []);

  const sortedInventoryOptions = useMemo(() => {
    return inventoryItems
      .filter((item) => item.is_admin_only !== true)
      .sort((a, b) => compareItemCodes(a.item_code, b.item_code));
  }, [inventoryItems]);

  const hiddenAdminCodes = useMemo(() => {
    return new Set(
      inventoryItems
        .filter((item) => item.is_admin_only === true)
        .map((item) => String(item.item_code || '').trim().toUpperCase())
        .filter(Boolean)
    );
  }, [inventoryItems]);

  const activeConsumptionHistory = useMemo(() => {
    if (hiddenAdminCodes.size === 0) return consumptionHistory;
    return consumptionHistory.filter(
      (row) => !hiddenAdminCodes.has(String(row.item_code || '').trim().toUpperCase())
    );
  }, [consumptionHistory, hiddenAdminCodes]);

  // 1. Daily (7d) or 4-Week Monthly Consumption Dataset
  const { consumptionChartData, chartPointsMap, activeAverage } = useMemo(() => {
    const totalsByDate = new Map<string, number>();
    let latestIso = '';

    for (const row of activeConsumptionHistory) {
      const dateStr = String(row.target_date || '').trim().slice(0, 10);
      if (!dateStr) continue;
      if (!latestIso || dateStr > latestIso) {
        latestIso = dateStr;
      }
      if (selectedItemCode !== 'ALL' && row.item_code !== selectedItemCode) {
        continue;
      }
      const prev = totalsByDate.get(dateStr) || 0;
      totalsByDate.set(dateStr, prev + (Number(row.quantity_consumed) || 0));
    }

    const endDate = (latestIso ? parseLocalDate(latestIso) : null) || new Date();
    const rawPoints: Array<Omit<ConsumptionChartPoint, 'averageValue'>> = [];

    if (period === '7d') {
      for (let offset = 6; offset >= 0; offset--) {
        const cur = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate() - offset);
        const iso = formatLocalIso(cur);
        const consumed = Math.round(totalsByDate.get(iso) || 0);
        const ddMm = formatDdMm(cur);
        const ddMmYyyy = formatDdMmYyyy(cur);
        const dayShort = WEEKDAY_SHORT[cur.getDay()];

        rawPoints.push({
          xKey: iso,
          topLabel: ddMm,
          subLabel: dayShort,
          tooltipTitle: `${ddMmYyyy} (${dayShort})`,
          tooltipDateRange: `${ddMmYyyy} (${dayShort})`,
          consumed,
        });
      }
    } else {
      const year = endDate.getFullYear();
      const monthIndex = endDate.getMonth();
      const monthShort = MONTH_SHORT[monthIndex];
      const lastDay = new Date(year, monthIndex + 1, 0).getDate();

      const buckets = [
        { idx: 1, start: 1, end: 7 },
        { idx: 2, start: 8, end: 14 },
        { idx: 3, start: 15, end: 21 },
        { idx: 4, start: 22, end: lastDay },
      ];

      const bucketTotals = [0, 0, 0, 0];
      for (const [dateStr, qty] of totalsByDate.entries()) {
        const dObj = parseLocalDate(dateStr);
        if (!dObj) continue;
        if (dObj.getFullYear() !== year || dObj.getMonth() !== monthIndex) continue;
        const dayNum = dObj.getDate();
        if (dayNum <= 7) bucketTotals[0] += qty;
        else if (dayNum <= 14) bucketTotals[1] += qty;
        else if (dayNum <= 21) bucketTotals[2] += qty;
        else bucketTotals[3] += qty;
      }

      for (let i = 0; i < buckets.length; i++) {
        const b = buckets[i];
        const rangeLabel = `${b.start} - ${b.end} ${monthShort}`;
        rawPoints.push({
          xKey: `Week ${b.idx}`,
          topLabel: `Week ${b.idx}`,
          subLabel: rangeLabel,
          tooltipTitle: `Week ${b.idx}`,
          tooltipDateRange: `${rangeLabel} ${year}`,
          consumed: Math.round(bucketTotals[i]),
        });
      }
    }

    const activeBuckets = rawPoints.filter((p) => p.consumed > 0);
    const avg =
      activeBuckets.length > 0
        ? Math.round(activeBuckets.reduce((sum, p) => sum + p.consumed, 0) / activeBuckets.length)
        : 0;

    const fullData: ConsumptionChartPoint[] = rawPoints.map((p) => ({
      ...p,
      averageValue: avg,
    }));

    const pointsMap = new Map<string, ConsumptionChartPoint>();
    for (const pt of fullData) {
      pointsMap.set(pt.xKey, pt);
    }

    return {
      consumptionChartData: fullData,
      chartPointsMap: pointsMap,
      activeAverage: avg,
    };
  }, [activeConsumptionHistory, period, selectedItemCode]);

  // 2. Stock Health & Readiness Categorization (only items with reorder_level > 0)
  const stockHealth = useMemo(() => {
    const safeItems: DashboardInventoryRow[] = [];
    const warningItems: DashboardInventoryRow[] = [];
    const shortageItems: DashboardInventoryRow[] = [];

    for (const item of sortedInventoryOptions) {
      const reorder = item.reorder_level !== null && item.reorder_level !== undefined
        ? Number(item.reorder_level)
        : 0;
      if (!Number.isFinite(reorder) || reorder <= 0) continue;

      const stock = Number(item.current_stock ?? 0);
      if (stock <= reorder) {
        shortageItems.push(item);
      } else if (stock <= reorder * 1.2) {
        warningItems.push(item);
      } else {
        safeItems.push(item);
      }
    }

    const totalTracked = safeItems.length + warningItems.length + shortageItems.length;
    const readinessPct = totalTracked > 0 ? Math.round((safeItems.length / totalTracked) * 100) : 100;

    const tiers = [
      {
        key: 'safe',
        nameAr: 'آمن ومستقر',
        nameEn: 'Safe & Stable',
        value: safeItems.length,
        color: '#10b981',
      },
      {
        key: 'warning',
        nameAr: 'يقترب من حد الطلب',
        nameEn: 'Approaching Reorder',
        value: warningItems.length,
        color: '#f59e0b',
      },
      {
        key: 'shortage',
        nameAr: 'تحت حد الطلب (نواقص)',
        nameEn: 'Below Reorder (Shortage)',
        value: shortageItems.length,
        color: '#ef4444',
      },
    ];

    return {
      tiers,
      totalTracked,
      readinessPct,
      shortageItems,
      warningItems,
    };
  }, [sortedInventoryOptions]);

  if (!mounted) {
    return (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 min-h-[380px]">
        <div className="lg:col-span-8 bg-white/[0.06] backdrop-blur-[2px] border border-white/[0.24] rounded-2xl p-6 animate-pulse" />
        <div className="lg:col-span-4 bg-white/[0.06] backdrop-blur-[2px] border border-white/[0.24] rounded-2xl p-6 animate-pulse" />
      </div>
    );
  }

  const pieRenderData =
    stockHealth.totalTracked > 0
      ? stockHealth.tiers
      : [{ key: 'empty', nameAr: 'لا توجد أصناف متتبعة', nameEn: 'No tracked items', value: 1, color: '#334155' }];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
      {/* 1. Wide Chart: مؤشر الاستهلاك اليومي للتغليف */}
      <div className="lg:col-span-8 bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:border-white/[0.32] rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between">
        {/* Chart Header */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 mb-6">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.25)] shrink-0">
              <TrendingUp className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-lg font-bold text-white tracking-wide">
                  {lang === 'en' ? 'Daily Packaging Consumption' : 'مؤشر الاستهلاك اليومي للتغليف'}
                </h3>
                <span className="text-[10px] font-bold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 px-2.5 py-0.5 rounded-full flex items-center gap-1.5">
                  <Database className="w-3 h-3 text-emerald-400" />
                  <span>{lang === 'en' ? 'Live History' : 'سجل الاستهلاك الحي'}</span>
                </span>
              </div>
              <p className="text-xs text-white/65 mt-0.5 font-medium">
                {lang === 'en'
                  ? 'Daily units deducted from packaging inventory with active-day baseline average'
                  : 'إجمالي وحدات التغليف المخصومة يومياً مقارنة بالمتوسط اليومي لأيام التشغيل'}
              </p>
            </div>
          </div>

          {/* Controls: Item Dropdown + Period Toggle Pills */}
          <div className="flex flex-wrap items-center gap-2.5 self-start xl:self-auto">
            <select
              value={selectedItemCode}
              onChange={(e) => setSelectedItemCode(e.target.value)}
              aria-label="تصفية حسب الصنف"
              className="bg-white/[0.06] hover:bg-white/[0.10] border border-white/20 rounded-xl px-3 py-1.5 text-xs font-bold text-white outline-none focus:border-emerald-400/60 cursor-pointer max-w-[230px]"
            >
              <option value="ALL" className="bg-slate-900 text-white">
                {lang === 'en' ? 'All Items' : 'جميع الأصناف'}
              </option>
              {sortedInventoryOptions.map((item) => (
                <option
                  key={item.item_code}
                  value={item.item_code}
                  className="bg-slate-900 text-white"
                >
                  {`${item.item_name_ar} (${item.item_code})`}
                </option>
              ))}
            </select>

            <div className="flex items-center bg-white/5 border border-white/20 p-1 rounded-xl">
              <button
                type="button"
                onClick={() => setPeriod('7d')}
                className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  period === '7d'
                    ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                {lang === 'en' ? 'Last 7 Days' : 'آخر 7 أيام'}
              </button>
              <button
                type="button"
                onClick={() => setPeriod('month')}
                className={`px-3 py-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  period === 'month'
                    ? 'bg-emerald-500/30 text-emerald-200 border border-emerald-400/40 shadow-sm'
                    : 'text-white/70 hover:text-white'
                }`}
              >
                {lang === 'en' ? 'Month (4 Weeks)' : 'الشهر (4 أسابيع)'}
              </button>
            </div>
          </div>
        </div>

        {/* Recharts Composed Chart (Bars + Cyan Trend Line + Dashed Average Line) */}
        <div className="w-full h-[300px] sm:h-[320px]" dir="ltr">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={consumptionChartData} margin={{ top: 15, right: 20, left: -10, bottom: 14 }}>
              <defs>
                <linearGradient id="emeraldBarGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#34d399" stopOpacity={0.95} />
                  <stop offset="100%" stopColor="#059669" stopOpacity={0.55} />
                </linearGradient>
              </defs>

              <XAxis
                dataKey="xKey"
                stroke="rgba(255,255,255,0.4)"
                axisLine={{ stroke: 'rgba(255,255,255,0.15)' }}
                tickLine={false}
                interval={0}
                height={48}
                padding={{ left: 16, right: 16 }}
                tick={(props: any) => <TwoLineXAxisTick {...props} pointsMap={chartPointsMap} />}
              />

              <YAxis
                stroke="rgba(255,255,255,0.4)"
                tick={{ fill: 'rgba(255,255,255,0.75)', fontSize: 11, fontFamily: 'monospace' }}
                axisLine={{ stroke: 'rgba(255,255,255,0.15)' }}
                tickLine={false}
                tickFormatter={(val) => toEnglishDigits(val)}
              />

              <Tooltip
                content={({ active, payload }) => {
                  if (active && payload && payload.length) {
                    const data = payload[0].payload as ConsumptionChartPoint;
                    const avgLabel =
                      period === 'month'
                        ? lang === 'en'
                          ? 'Weekly Average:'
                          : 'المتوسط الأسبوعي:'
                        : lang === 'en'
                        ? 'Daily Average:'
                        : 'المتوسط اليومي:';
                    return (
                      <div
                        className="bg-black/90 backdrop-blur-xl border border-white/20 p-3.5 rounded-xl shadow-2xl text-xs space-y-2 font-sans min-w-[220px]"
                        dir={lang === 'en' ? 'ltr' : 'rtl'}
                      >
                        <div className="border-b border-white/15 pb-1.5 flex items-center justify-between gap-3">
                          <span className="font-bold text-white/90">
                            {period === 'month'
                              ? toEnglishDigits(data.tooltipTitle)
                              : lang === 'en'
                              ? 'Operating Day:'
                              : 'تاريخ التشغيل:'}
                          </span>
                          <span className="font-mono text-emerald-300 font-bold" dir="ltr" lang="en">
                            {toEnglishDigits(data.tooltipDateRange)}
                          </span>
                        </div>

                        <div className="space-y-1 text-[11px]">
                          <div className="flex items-center justify-between gap-4 text-cyan-300 font-bold">
                            <span>
                              {period === 'month'
                                ? lang === 'en'
                                  ? 'Weekly Consumed:'
                                  : 'استهلاك الأسبوع:'
                                : lang === 'en'
                                ? 'Consumed Units:'
                                : 'الكمية المستهلكة:'}
                            </span>
                            <span className="font-mono" dir="ltr" lang="en">
                              {toEnglishDigits(data.consumed.toLocaleString('en-US'))}{' '}
                              {lang === 'en' ? 'units' : 'وحدة'}
                            </span>
                          </div>
                          <div className="flex items-center justify-between gap-4 text-amber-300 font-bold">
                            <span>{avgLabel}</span>
                            <span className="font-mono" dir="ltr" lang="en">
                              {toEnglishDigits(data.averageValue.toLocaleString('en-US'))}{' '}
                              {lang === 'en' ? 'units' : 'وحدة'}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  }
                  return null;
                }}
              />

              {/* Green Gradient Vertical Bars */}
              <Bar
                dataKey="consumed"
                fill="url(#emeraldBarGrad)"
                radius={[6, 6, 0, 0]}
                maxBarSize={period === 'month' ? 42 : 34}
              />

              {/* Smooth Cyan Trend Line with Dots */}
              <Line
                type="monotone"
                dataKey="consumed"
                stroke="#06b6d4"
                strokeWidth={2.5}
                dot={{ r: 4, fill: '#06b6d4', stroke: '#ffffff', strokeWidth: 1.5 }}
                activeDot={{ r: 6, fill: '#22d3ee', stroke: '#ffffff', strokeWidth: 2 }}
              />

              {/* Horizontal Dashed Average Reference Line */}
              <Line
                type="monotone"
                dataKey="averageValue"
                stroke="#f59e0b"
                strokeWidth={2}
                strokeDasharray="5 5"
                dot={false}
                activeDot={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        {/* Clean Bottom Legend */}
        <div className="flex flex-wrap items-center justify-center gap-6 pt-4 border-t border-white/10 text-xs">
          <div className="flex items-center gap-2 text-white/90 font-medium">
            <span className="w-3 h-3 rounded bg-emerald-400 shadow-[0_0_8px_#10b981]" />
            <span className="w-4 h-0.5 bg-cyan-400" />
            <span className="w-2 h-2 rounded-full bg-cyan-400 shadow-[0_0_8px_#06b6d4] -mr-1" />
            <span>
              {period === 'month'
                ? lang === 'en'
                  ? 'Weekly Consumption'
                  : 'الاستهلاك الأسبوعي'
                : lang === 'en'
                ? 'Daily Consumption'
                : 'الاستهلاك اليومي'}
            </span>
          </div>
          <div className="flex items-center gap-2 text-amber-300 font-medium">
            <span className="w-5 h-0 border-t-2 border-dashed border-amber-400" />
            <span>
              {period === 'month'
                ? lang === 'en'
                  ? 'Weekly Average'
                  : 'المتوسط الأسبوعي'
                : lang === 'en'
                ? 'Daily Average'
                : 'المتوسط اليومي'}{' '}
              <span className="font-mono text-white/85" dir="ltr" lang="en">
                ({toEnglishDigits(activeAverage.toLocaleString('en-US'))})
              </span>
            </span>
          </div>
        </div>
      </div>

      {/* 2. Donut Chart: مؤشر صحة المخزون وجاهزيته */}
      <div className="lg:col-span-4 bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:border-white/[0.32] rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between">
        <div>
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/15 border border-emerald-400/30 flex items-center justify-center text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.25)] shrink-0">
              <PieIcon className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-lg font-bold text-white tracking-wide">
                {lang === 'en' ? 'Stock Health & Readiness' : 'مؤشر صحة المخزون وجاهزيته'}
              </h3>
              <p className="text-xs text-white/65 mt-0.5 font-medium">
                {lang === 'en'
                  ? 'Live inventory status against reorder thresholds'
                  : 'تصنيف الأصناف حسب حد إعادة الطلب المعتمد'}
              </p>
            </div>
          </div>

          {/* Doughnut Chart with Readiness Percentage Center Label */}
          <div className="relative w-full h-[200px] flex items-center justify-center my-2">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={pieRenderData}
                  cx="50%"
                  cy="50%"
                  innerRadius={55}
                  outerRadius={80}
                  paddingAngle={stockHealth.totalTracked > 0 ? 4 : 0}
                  dataKey="value"
                >
                  {pieRenderData.map((entry) => (
                    <Cell
                      key={entry.key}
                      fill={entry.color}
                      stroke="rgba(255,255,255,0.2)"
                      strokeWidth={1}
                    />
                  ))}
                </Pie>
                <Tooltip
                  content={({ active, payload }) => {
                    if (active && payload && payload.length && stockHealth.totalTracked > 0) {
                      const data = payload[0].payload as {
                        nameAr: string;
                        nameEn: string;
                        value: number;
                      };
                      const percent = Math.round((data.value / stockHealth.totalTracked) * 100);
                      return (
                        <div className="bg-black/90 backdrop-blur-xl border border-white/20 p-2.5 rounded-xl shadow-xl text-xs space-y-1">
                          <div className="font-bold text-white">
                            {lang === 'en' ? data.nameEn : data.nameAr}
                          </div>
                          <div className="font-mono text-emerald-300 font-bold" dir="ltr" lang="en">
                            {toEnglishDigits(data.value)} {lang === 'en' ? 'items' : 'صنف'} ({toEnglishDigits(percent)}%)
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
              </PieChart>
            </ResponsiveContainer>

            {/* Center Readiness Label inside Doughnut */}
            <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span className="text-2xl font-extrabold text-white font-mono tracking-tight drop-shadow-md" dir="ltr" lang="en">
                {toEnglishDigits(stockHealth.readinessPct)}%
              </span>
              <span className="text-[10px] text-white/70 font-bold tracking-wider mt-0.5">
                {lang === 'en' ? 'Stock Readiness' : 'جاهزية المخزون'}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom 3-Tier Breakdown + Clickable Alert Pills */}
        <div className="space-y-3 pt-3 border-t border-white/10 text-xs">
          <div className="space-y-2">
            {stockHealth.tiers.map((tier) => {
              const pct =
                stockHealth.totalTracked > 0
                  ? Math.round((tier.value / stockHealth.totalTracked) * 100)
                  : 0;
              return (
                <div key={tier.key} className="flex items-center justify-between text-white/85">
                  <div className="flex items-center gap-2">
                    <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tier.color }} />
                    <span className="font-medium">{lang === 'en' ? tier.nameEn : tier.nameAr}</span>
                  </div>
                  <div className="flex items-center gap-2 font-mono">
                    <span className="text-white/60 text-[11px]" dir="ltr" lang="en">
                      ({toEnglishDigits(pct)}%)
                    </span>
                    <span className="font-bold text-white" dir="ltr" lang="en">
                      {toEnglishDigits(tier.value)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>

          {(stockHealth.shortageItems.length > 0 || stockHealth.warningItems.length > 0) && (
            <div className="pt-2.5 border-t border-white/10 space-y-1.5">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-white/70">
                <AlertCircle className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                <span>{lang === 'en' ? 'Items requiring attention:' : 'أصناف تحتاج متابعة:'}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {stockHealth.shortageItems.map((item) => (
                  <Link
                    key={`short-${item.item_code}`}
                    href="/inventory"
                    className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-rose-200 transition-colors"
                  >
                    {`${item.item_name_ar} ${item.item_code}`}
                  </Link>
                ))}
                {stockHealth.warningItems.map((item) => (
                  <Link
                    key={`warn-${item.item_code}`}
                    href="/inventory"
                    className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/30 text-amber-200 transition-colors"
                  >
                    {`${item.item_name_ar} ${item.item_code}`}
                  </Link>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
