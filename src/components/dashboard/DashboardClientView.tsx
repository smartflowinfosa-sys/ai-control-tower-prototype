"use client";

import React from 'react';
import Link from 'next/link';
import dynamic from 'next/dynamic';
import {
  AlertTriangle,
  Truck,
  CreditCard,
  PackageMinus,
  Sparkles,
  Layers,
  ChevronRight
} from 'lucide-react';
import { useLanguage } from '@/components/common/LanguageContext';

export interface DashboardLiveKpis {
  shortageCount: number;
  activePOCount: number;
  openPaymentsTotal: number;
  lastDayConsumptionUnits: number;
  lastDayConsumptionDate: string | null;
}

export interface DashboardInventoryRow {
  item_code: string;
  item_name_ar: string;
  item_name_en?: string;
  current_stock: number;
  reorder_level: number | null;
  is_admin_only?: boolean;
}

export interface DashboardConsumptionRow {
  item_code: string;
  target_date: string;
  quantity_consumed: number;
}

const ControlTowerCharts = dynamic(
  () => import('@/components/dashboard/ControlTowerCharts'),
  {
    ssr: false,
    loading: () => (
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 animate-pulse">
        <div className="h-72 rounded-2xl bg-white/[0.03] backdrop-blur-md border border-white/10 p-5" />
        <div className="h-72 rounded-2xl bg-white/[0.03] backdrop-blur-md border border-white/10 p-5" />
      </div>
    ),
  }
);

const AIAutonomyControl = dynamic(
  () => import('@/components/dashboard/AIAutonomyControl'),
  {
    ssr: false,
    loading: () => (
      <div className="h-44 rounded-2xl bg-white/[0.03] backdrop-blur-md border border-white/10 p-5 animate-pulse" />
    ),
  }
);

const toEnglishDigits = (val: string | number): string => {
  if (val === null || val === undefined) return '';
  return String(val).replace(/[٠-٩]/g, d => '٠١٢٣٤٥٦٧٨٩'.indexOf(d).toString());
};

export default function DashboardClientView({
  initialKpis,
  inventoryItems = [],
  consumptionHistory = [],
}: {
  initialKpis?: DashboardLiveKpis;
  inventoryItems?: DashboardInventoryRow[];
  consumptionHistory?: DashboardConsumptionRow[];
}) {
  const { lang } = useLanguage();

  const kpis: DashboardLiveKpis = initialKpis ?? {
    shortageCount: 0,
    activePOCount: 0,
    openPaymentsTotal: 0,
    lastDayConsumptionUnits: 0,
    lastDayConsumptionDate: null,
  };

  const hasShortage = kpis.shortageCount > 0;

  return (
    <div className="page-shell w-full mx-auto space-y-8 font-sans">
      {/* 1. Executive Control Tower Header */}
      <header className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-emerald-500/15 border border-emerald-400/30 rounded-xl text-emerald-300 shadow-[0_0_15px_rgba(16,185,129,0.25)]">
              <Layers className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight drop-shadow-sm">
                <span>{lang === 'en' ? 'Dashboard' : 'لوحة التحكم'}</span>
              </h1>
            </div>
          </div>
        </div>
      </header>

      {/* 2. Four Live Operational KPI Glassmorphism Cards */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
        {/* Card 1: نواقص المخزون */}
        <Link
          href="/inventory"
          className={`bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:bg-white/[0.09] ${
            hasShortage ? 'hover:border-red-400/45' : 'hover:border-emerald-400/45'
          } rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between group cursor-pointer`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/75">
                {lang === 'en' ? 'Inventory Shortages' : 'نواقص المخزون'}
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-extrabold text-white font-mono" dir="ltr" lang="en">
                  {toEnglishDigits(kpis.shortageCount)}
                </span>
                <span className="text-xs font-medium text-white/60">
                  {lang === 'en' ? 'items' : 'أصناف'}
                </span>
              </div>
            </div>
            <div
              className={`p-3 rounded-xl border transition-transform group-hover:scale-105 ${
                hasShortage
                  ? 'bg-red-500/15 border-red-500/25 text-red-300'
                  : 'bg-emerald-500/15 border-emerald-400/30 text-emerald-300'
              }`}
            >
              <AlertTriangle className={`w-6 h-6 ${hasShortage ? 'animate-pulse' : ''}`} />
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 mt-4 flex items-center justify-between text-xs">
            <span
              className={`font-semibold flex items-center gap-1.5 ${
                hasShortage ? 'text-rose-300' : 'text-emerald-300'
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  hasShortage ? 'bg-rose-400' : 'bg-emerald-400'
                }`}
              />
              {lang === 'en' ? 'Reached reorder level' : 'وصلت لحد إعادة الطلب'}
            </span>
            <span className="text-white/55 group-hover:text-white font-mono font-bold flex items-center gap-0.5">
              {lang === 'en' ? 'Review' : 'معاينة'} <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>

        {/* Card 2: طلبات الموردين النشطة */}
        <Link
          href="/suppliers"
          className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:bg-white/[0.09] hover:border-emerald-400/50 rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between group cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/75">
                {lang === 'en' ? 'Active Purchase Orders' : 'طلبات الموردين النشطة'}
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-extrabold text-white font-mono" dir="ltr" lang="en">
                  {toEnglishDigits(kpis.activePOCount)}
                </span>
                <span className="text-xs font-medium text-white/60">
                  {lang === 'en' ? 'orders' : 'أوامر جارية'}
                </span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 group-hover:scale-105 transition-transform">
              <Truck className="w-6 h-6" />
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 mt-4 flex items-center justify-between text-xs">
            <span className="text-emerald-300 font-semibold flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
              {lang === 'en' ? 'In Supply & Delivery' : 'شحنات قيد التوريد والتوصيل'}
            </span>
            <span className="text-white/55 group-hover:text-white font-mono font-bold flex items-center gap-0.5">
              {lang === 'en' ? 'Track' : 'تتبع'} <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>

        {/* Card 3: مستحقات الموردين المفتوحة */}
        <Link
          href="/suppliers"
          className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:bg-white/[0.09] hover:border-red-400/40 rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between group cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/75">
                {lang === 'en' ? 'Open Supplier Payables' : 'مستحقات الموردين المفتوحة'}
              </span>
              <div className="flex items-baseline gap-1.5">
                <span className="text-2xl sm:text-3xl font-extrabold text-white font-mono" dir="ltr" lang="en">
                  {toEnglishDigits(kpis.openPaymentsTotal.toLocaleString('en-US'))}
                </span>
                <span className="text-xs font-medium text-white/60">
                  {lang === 'en' ? 'SAR' : 'ر.س'}
                </span>
              </div>
            </div>
            <div className="p-3 rounded-xl bg-red-500/15 border border-red-500/25 text-red-300 group-hover:scale-105 transition-transform">
              <CreditCard className="w-6 h-6" />
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 mt-4 flex items-center justify-between text-xs">
            <span className="text-rose-200 font-semibold flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-red-400" />
              {lang === 'en' ? 'Unpaid scheduled dues' : 'دفعات مجدولة غير مسددة'}
            </span>
            <span className="text-white/55 group-hover:text-white font-mono font-bold flex items-center gap-0.5">
              {lang === 'en' ? 'View' : 'عرض'} <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>

        {/* Card 4: استهلاك آخر يوم تشغيل */}
        <Link
          href="/inventory"
          className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] hover:bg-white/[0.09] hover:border-teal-400/50 rounded-2xl p-6 transition-all duration-200 flex flex-col justify-between group cursor-pointer"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/75">
                {lang === 'en' ? 'Last Operating Day Usage' : 'استهلاك آخر يوم تشغيل'}
              </span>
              <div className="flex items-baseline gap-2">
                <span className="text-3xl sm:text-4xl font-extrabold text-white font-mono" dir="ltr" lang="en">
                  {toEnglishDigits(kpis.lastDayConsumptionUnits.toLocaleString('en-US'))}
                </span>
                <span className="text-xs font-medium text-white/60">
                  {lang === 'en' ? 'units' : 'وحدة'}
                </span>
              </div>
              {kpis.lastDayConsumptionDate && (
                <div className="text-[11px] font-mono text-teal-200/85 pt-0.5" dir="ltr" lang="en">
                  {toEnglishDigits(kpis.lastDayConsumptionDate)}
                </div>
              )}
            </div>
            <div className="p-3 rounded-xl bg-teal-500/15 border border-teal-400/30 text-teal-300 group-hover:scale-105 transition-transform">
              <PackageMinus className="w-6 h-6" />
            </div>
          </div>

          <div className="pt-4 border-t border-white/10 mt-4 flex items-center justify-between text-xs">
            <span className="text-teal-200 font-semibold flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-teal-400" />
              {lang === 'en' ? 'Total deducted packaging' : 'إجمالي وحدات التغليف المخصومة'}
            </span>
            <span className="text-white/55 group-hover:text-white font-mono font-bold flex items-center gap-0.5">
              {lang === 'en' ? 'Log' : 'السجل'} <ChevronRight className="w-3.5 h-3.5" />
            </span>
          </div>
        </Link>
      </section>

      {/* 3. Recharts Visual Analytics Section */}
      <section className="space-y-3">
        <ControlTowerCharts
          inventoryItems={inventoryItems}
          consumptionHistory={consumptionHistory}
        />
      </section>

      {/* 4. AI Autonomy Control Section */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-teal-300" />
            <h2 className="text-lg font-bold text-white">
              {lang === 'en' ? 'AI Operations Dispatcher & Autonomy Controls' : 'وكيل التحكم الذاتي وإدارة العمليات'}
            </h2>
          </div>
        </div>
        <AIAutonomyControl />
      </section>
    </div>
  );
}
