"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  Scale,
  RefreshCw,
  Loader2,
  AlertTriangle,
  PackagePlus,
  History,
  Eraser,
  ShieldCheck,
  Filter,
  Box,
  Layers,
  ChevronDown,
} from 'lucide-react';
import { compareItemCodes } from '@/constants/inventoryCodes';
import { toEnglishDigits } from '@/lib/telegramLinking';
import type {
  InventoryStockEntryRow,
  StockReconciliationItem,
} from '@/app/api/inventory/stock-entries/route';

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: 'lining-nums tabular-nums',
  direction: 'ltr',
};

function fmtNum(val: number): string {
  return toEnglishDigits(Math.round(val).toLocaleString('en-US'));
}

function fmtCartons(units: number, unitsPerCarton: number): string {
  const upc = unitsPerCarton > 0 ? unitsPerCarton : 1;
  const cartons = units / upc;
  if (Math.abs(cartons - Math.round(cartons)) < 0.005) {
    return toEnglishDigits(Math.round(cartons).toLocaleString('en-US'));
  }
  return toEnglishDigits(
    cartons.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 2 })
  );
}

function fmtDateDisplay(isoDate: string): string {
  if (!isoDate) return '—';
  const clean = toEnglishDigits(isoDate).split('T')[0];
  const parts = clean.split('-');
  if (parts.length === 3 && parts[0].length === 4) {
    return `${parts[2]}/${parts[1]}/${parts[0]}`;
  }
  return clean;
}

function sanitizeDecimalInput(raw: string): string {
  const en = toEnglishDigits(raw);
  let cleaned = en.replace(/[^0-9.]/g, '');
  const parts = cleaned.split('.');
  if (parts.length > 2) {
    cleaned = `${parts[0]}.${parts.slice(1).join('')}`;
  }
  return cleaned;
}

export interface StockReconciliationViewProps {
  refreshKey?: number;
  onOpenIncomingModal: () => void;
}

export default function StockReconciliationView({
  refreshKey = 0,
  onOpenIncomingModal,
}: StockReconciliationViewProps) {
  const [entries, setEntries] = useState<InventoryStockEntryRow[]>([]);
  const [reconciliation, setReconciliation] = useState<StockReconciliationItem[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Interactive Local Physical Count state (NEVER mutates the database)
  const [countUnitMode, setCountUnitMode] = useState<'cartons' | 'units'>('cartons');
  const [physicalInputs, setPhysicalInputs] = useState<Record<string, string>>({});

  // History Log Item & Entry-Type Filters
  const [selectedHistoryItem, setSelectedHistoryItem] = useState<string>('ALL');
  const [selectedEntryType, setSelectedEntryType] = useState<'ALL' | 'incoming' | 'opening_balance'>('ALL');

  // Expandable Per-Item History Rows in Reconciliation Table
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});

  const toggleExpandItem = (itemCode: string) => {
    setExpandedItems((prev) => ({
      ...prev,
      [itemCode]: !prev[itemCode],
    }));
  };

  const fetchData = useCallback(async () => {
    setIsLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/inventory/stock-entries', { cache: 'no-store' });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        entries?: InventoryStockEntryRow[];
        reconciliation?: StockReconciliationItem[];
      } | null;

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `تعذر جلب بيانات المقارنة (HTTP ${res.status})`);
      }

      const sortedRec = [...(json.reconciliation || [])].sort((a, b) =>
        compareItemCodes(a.item_code, b.item_code)
      );
      setReconciliation(sortedRec);
      setEntries(json.entries || []);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء تحميل بيانات المقارنة.');
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData, refreshKey]);

  const itemFilterOptions = useMemo(() => {
    const codes = new Set<string>();
    for (const r of reconciliation) codes.add(r.item_code);
    for (const e of entries) codes.add(e.item_code);
    return Array.from(codes).sort(compareItemCodes);
  }, [reconciliation, entries]);

  const entriesByItem = useMemo(() => {
    const map = new Map<string, InventoryStockEntryRow[]>();
    for (const entry of entries) {
      const code = entry.item_code;
      if (!map.has(code)) map.set(code, []);
      map.get(code)!.push(entry);
    }
    return map;
  }, [entries]);

  const incomingCountByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of entries) {
      if (entry.entry_type === 'incoming') {
        map.set(entry.item_code, (map.get(entry.item_code) || 0) + 1);
      }
    }
    return map;
  }, [entries]);

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (selectedHistoryItem !== 'ALL' && e.item_code !== selectedHistoryItem) return false;
      if (selectedEntryType !== 'ALL' && e.entry_type !== selectedEntryType) return false;
      return true;
    });
  }, [entries, selectedHistoryItem, selectedEntryType]);

  const handlePhysicalChange = (itemCode: string, rawVal: string) => {
    const clean = sanitizeDecimalInput(rawVal);
    setPhysicalInputs((prev) => ({
      ...prev,
      [itemCode]: clean,
    }));
  };

  const hasAnyPhysicalCount = useMemo(
    () => Object.values(physicalInputs).some((v) => v.trim() !== ''),
    [physicalInputs]
  );

  // Summary metrics
  const summaryStats = useMemo(() => {
    let totalOpening = 0;
    let totalIncoming = 0;
    let totalEntered = 0;
    let totalConsumed = 0;
    let totalExpected = 0;
    let countedItems = 0;
    let totalVarianceUnits = 0;

    for (const row of reconciliation) {
      totalOpening += row.opening_units;
      totalIncoming += row.incoming_units;
      totalEntered += row.total_entered_units;
      totalConsumed += row.total_consumed_units;
      totalExpected += row.expected_remaining_units;

      const raw = (physicalInputs[row.item_code] || '').trim();
      if (raw !== '') {
        const parsed = Number(raw);
        if (Number.isFinite(parsed) && parsed >= 0) {
          const actualUnits =
            countUnitMode === 'cartons'
              ? Math.round(parsed * row.units_per_carton)
              : Math.round(parsed);
          countedItems += 1;
          totalVarianceUnits += actualUnits - row.expected_remaining_units;
        }
      }
    }

    return {
      totalOpening,
      totalIncoming,
      totalEntered,
      totalConsumed,
      totalExpected,
      countedItems,
      totalVarianceUnits,
    };
  }, [reconciliation, physicalInputs, countUnitMode]);

  return (
    <div className="space-y-6" dir="rtl">
      {/* Top Action & Status Banner */}
      <div className="bg-white/[0.06] backdrop-blur-md border border-emerald-400/25 rounded-2xl p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 shadow-[0_8px_30px_rgba(0,0,0,0.2)]">
        <div className="flex items-start gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shrink-0">
            <Scale className="w-5 h-5" />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
                مقارنة المدخلات بالاستهلاك
              </h2>
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-500/15 border border-emerald-400/35 text-emerald-200">
                <ShieldCheck className="w-3 h-3" />
                <span>للإدارة فقط</span>
              </span>
            </div>
            <p className="text-xs text-slate-200/80 mt-1">
              مطابقة تراكمية من الرصيد الافتتاحي (24/12) + الوارد الفعلي مقابل الاستهلاك المسجل — مع حاسبة جرد محلية فورية لا تعدّل قاعدة البيانات.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onOpenIncomingModal}
            className="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white border border-emerald-300/40 shadow-[0_0_18px_rgba(16,185,129,0.3)] transition-all flex items-center gap-2 cursor-pointer active:scale-95"
          >
            <PackagePlus className="w-4 h-4" />
            <span>إدخال مخزون وارد</span>
          </button>

          <button
            type="button"
            onClick={() => void fetchData()}
            disabled={isLoading}
            className="px-3.5 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-white/8 hover:bg-white/15 border border-white/20 text-white transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
            <span>تحديث</span>
          </button>
        </div>
      </div>

      {/* Error State */}
      {errorMsg && (
        <div className="bg-rose-500/15 border border-rose-400/40 rounded-2xl p-4 flex items-center justify-between gap-3 text-rose-100">
          <div className="flex items-center gap-2.5 text-sm font-bold">
            <AlertTriangle className="w-5 h-5 text-rose-300 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void fetchData()}
            className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-xs font-bold text-white cursor-pointer"
          >
            إعادة المحاولة
          </button>
        </div>
      )}

      {/* KPI Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white/[0.05] border border-white/15 rounded-2xl p-4">
          <div className="text-xs font-bold text-slate-300">إجمالي المدخل الكلي (افتتاحي + وارد)</div>
          <div
            className="text-2xl font-extrabold font-mono text-white mt-1.5"
            dir="ltr"
            style={englishNumericStyle}
          >
            {fmtNum(summaryStats.totalEntered)}
          </div>
          <div className="text-[11px] text-emerald-200/80 mt-1">
            افتتاحي: <span className="font-mono">{fmtNum(summaryStats.totalOpening)}</span> • وارد:{' '}
            <span className="font-mono">+{fmtNum(summaryStats.totalIncoming)}</span>
          </div>
        </div>

        <div className="bg-white/[0.05] border border-white/15 rounded-2xl p-4">
          <div className="text-xs font-bold text-slate-300">إجمالي الاستهلاك التراكمي</div>
          <div
            className="text-2xl font-extrabold font-mono text-amber-200 mt-1.5"
            dir="ltr"
            style={englishNumericStyle}
          >
            {fmtNum(summaryStats.totalConsumed)}
          </div>
          <div className="text-[11px] text-white/60 mt-1">
            الاستهلاك بعد جرد 24/12 (بدءاً من وجبات T+2: 26/12)
          </div>
        </div>

        <div className="bg-white/[0.05] border border-white/15 rounded-2xl p-4">
          <div className="text-xs font-bold text-slate-300">إجمالي المتبقي المفترض</div>
          <div
            className="text-2xl font-extrabold font-mono text-teal-200 mt-1.5"
            dir="ltr"
            style={englishNumericStyle}
          >
            {fmtNum(summaryStats.totalExpected)}
          </div>
          <div className="text-[11px] text-white/60 mt-1">المدخل الكلي − الاستهلاك</div>
        </div>

        <div className="bg-white/[0.05] border border-white/15 rounded-2xl p-4">
          <div className="text-xs font-bold text-slate-300">صافي فرق الجرد المحلي</div>
          <div
            className={`text-2xl font-extrabold font-mono mt-1.5 ${
              summaryStats.countedItems === 0
                ? 'text-white/50'
                : summaryStats.totalVarianceUnits < 0
                ? 'text-rose-300'
                : summaryStats.totalVarianceUnits > 0
                ? 'text-amber-300'
                : 'text-emerald-300'
            }`}
            dir="ltr"
            style={englishNumericStyle}
          >
            {summaryStats.countedItems === 0
              ? '—'
              : `${summaryStats.totalVarianceUnits > 0 ? '+' : ''}${fmtNum(
                  summaryStats.totalVarianceUnits
                )}`}
          </div>
          <div className="text-[11px] text-white/60 mt-1">
            {summaryStats.countedItems === 0
              ? 'أدخل الجرد الفعلي في الجدول للحساب'
              : `تم جرد ${fmtNum(summaryStats.countedItems)} صنف محلياً`}
          </div>
        </div>
      </div>

      {/* ========================================================================
          PART A: Cumulative Reconciliation Table (P1 to P13)
         ======================================================================== */}
      <section className="bg-white/[0.05] backdrop-blur-md border border-white/15 rounded-2xl overflow-hidden shadow-[0_10px_35px_rgba(0,0,0,0.25)]">
        <div className="px-5 py-4 border-b border-white/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/[0.03]">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-emerald-300" />
              <span>جدول المطابقة التراكمية (P1 – P13)</span>
            </h3>
            <p className="text-[11px] text-white/65 mt-0.5">
              إدخال «الجرد الفعلي الآن» حساب محلي فوري فقط ولا يغيّر أرصدة قاعدة البيانات.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Cartons vs Units Toggle */}
            <div className="inline-flex items-center bg-black/40 border border-white/15 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setCountUnitMode('cartons')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  countUnitMode === 'cartons'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                <Box className="w-3.5 h-3.5" />
                <span>إدخال بالكراتين</span>
              </button>
              <button
                type="button"
                onClick={() => setCountUnitMode('units')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  countUnitMode === 'units'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                إدخال بالوحدات
              </button>
            </div>

            {hasAnyPhysicalCount && (
              <button
                type="button"
                onClick={() => setPhysicalInputs({})}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white/8 hover:bg-rose-500/20 border border-white/15 hover:border-rose-400/40 text-white/80 hover:text-rose-200 transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>مسح الجرد المحلي</span>
              </button>
            )}
          </div>
        </div>

        <div className="overflow-x-auto">
          {isLoading && reconciliation.length === 0 ? (
            <div className="p-12 flex flex-col items-center justify-center gap-3 text-white/70">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-300" />
              <span className="text-sm font-bold">جاري تحميل جدول المطابقة...</span>
            </div>
          ) : (
            <table className="w-full text-right border-collapse min-w-[1050px]">
              <thead>
                <tr className="bg-black/35 border-b border-white/15 text-[11px] font-extrabold text-emerald-100/90 uppercase tracking-wide">
                  <th className="py-3.5 px-4">الرمز والصنف</th>
                  <th className="py-3.5 px-3 text-center">الرصيد الافتتاحي (24/12)</th>
                  <th className="py-3.5 px-3 text-center">إجمالي الوارد الفعلي</th>
                  <th className="py-3.5 px-3 text-center">إجمالي المدخل الكلي</th>
                  <th className="py-3.5 px-3 text-center">
                    <div>إجمالي الاستهلاك</div>
                    <div className="text-[10px] font-medium text-amber-200/75 normal-case tracking-normal mt-0.5">
                      بدءاً من وجبات T+2: 26/12
                    </div>
                  </th>
                  <th className="py-3.5 px-3 text-center">المتبقي المفترض</th>
                  <th className="py-3.5 px-3 text-center">
                    الجرد الفعلي الآن ({countUnitMode === 'cartons' ? 'كرتون' : 'وحدة'})
                  </th>
                  <th className="py-3.5 px-4 text-center">الفرق / الهدر</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-xs">
                {reconciliation.map((row) => {
                  const rawInput = (physicalInputs[row.item_code] || '').trim();
                  const hasInput = rawInput !== '' && Number.isFinite(Number(rawInput));
                  const parsedInput = hasInput ? Number(rawInput) : 0;
                  const actualUnits = hasInput
                    ? countUnitMode === 'cartons'
                      ? Math.round(parsedInput * row.units_per_carton)
                      : Math.round(parsedInput)
                    : null;

                  const varianceUnits =
                    actualUnits !== null ? actualUnits - row.expected_remaining_units : null;

                  const variancePct =
                    varianceUnits !== null && row.expected_remaining_units > 0
                      ? (varianceUnits / row.expected_remaining_units) * 100
                      : varianceUnits !== null && varianceUnits === 0
                      ? 0
                      : null;

                  const isExpanded = Boolean(expandedItems[row.item_code]);
                  const itemEntries = entriesByItem.get(row.item_code) || [];
                  const incomingShipmentsCount = incomingCountByItem.get(row.item_code) || 0;

                  return (
                    <React.Fragment key={row.item_code}>
                    <tr
                      className={`transition-colors ${
                        isExpanded ? 'bg-emerald-500/[0.07]' : 'hover:bg-white/[0.04]'
                      }`}
                    >
                      {/* 1. الرمز والصنف + زر التوسيع */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => toggleExpandItem(row.item_code)}
                            aria-expanded={isExpanded}
                            aria-label={`عرض سجل الشحنات للصنف ${row.item_code}`}
                            title={isExpanded ? 'إخفاء سجل الشحنات' : 'عرض سجل الشحنات لهذا الصنف'}
                            className={`w-7 h-7 rounded-lg border flex items-center justify-center transition-all cursor-pointer shrink-0 ${
                              isExpanded
                                ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                                : 'bg-white/5 hover:bg-white/15 border-white/15 text-white/70 hover:text-white'
                            }`}
                          >
                            <ChevronDown
                              className={`w-4 h-4 transition-transform duration-200 ${
                                isExpanded ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleExpandItem(row.item_code)}
                            className="flex items-center gap-2.5 text-right cursor-pointer group"
                          >
                            <span
                              className="inline-flex items-center justify-center min-w-[40px] px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 font-mono text-xs font-extrabold group-hover:border-emerald-300/60 transition-colors"
                              dir="ltr"
                              style={englishNumericStyle}
                            >
                              {row.item_code}
                            </span>
                            <div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-bold text-white text-xs sm:text-sm group-hover:text-emerald-200 transition-colors">
                                  {row.item_name_ar}
                                </span>
                                <span
                                  className={`inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-bold border ${
                                    incomingShipmentsCount > 0
                                      ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-200'
                                      : 'bg-white/5 border-white/10 text-white/50'
                                  }`}
                                >
                                  <span className="font-mono me-1" dir="ltr" style={englishNumericStyle}>
                                    {fmtNum(incomingShipmentsCount)}
                                  </span>
                                  <span>{incomingShipmentsCount === 1 ? 'شحنة واردة' : 'شحنات واردة'}</span>
                                </span>
                              </div>
                              <div className="text-[10px] text-white/55 mt-0.5">
                                سعة الكرتون:{' '}
                                <span className="font-mono" style={englishNumericStyle}>
                                  {fmtNum(row.units_per_carton)}
                                </span>{' '}
                                وحدة
                              </div>
                            </div>
                          </button>
                        </div>
                      </td>

                      {/* 2. الرصيد الافتتاحي (24/12) */}
                      <td className="py-3.5 px-3 text-center">
                        <div
                          className="font-mono font-extrabold text-white text-sm"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtNum(row.opening_units)}
                        </div>
                        <div className="text-[10px] text-white/55">
                          <span className="font-mono" style={englishNumericStyle}>
                            {fmtCartons(row.opening_units, row.units_per_carton)}
                          </span>{' '}
                          كرتون
                        </div>
                      </td>

                      {/* 3. إجمالي الوارد الفعلي */}
                      <td className="py-3.5 px-3 text-center">
                        <div
                          className={`font-mono font-extrabold text-sm ${
                            row.incoming_units > 0 ? 'text-emerald-300' : 'text-white/50'
                          }`}
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {row.incoming_units > 0 ? `+${fmtNum(row.incoming_units)}` : '0'}
                        </div>
                        <div className="text-[10px] text-white/55">
                          <span className="font-mono" style={englishNumericStyle}>
                            {fmtCartons(row.incoming_units, row.units_per_carton)}
                          </span>{' '}
                          كرتون
                        </div>
                      </td>

                      {/* 4. إجمالي المدخل الكلي */}
                      <td className="py-3.5 px-3 text-center">
                        <div
                          className="font-mono font-extrabold text-sky-200 text-sm"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtNum(row.total_entered_units)}
                        </div>
                        <div className="text-[10px] text-white/55">
                          <span className="font-mono" style={englishNumericStyle}>
                            {fmtCartons(row.total_entered_units, row.units_per_carton)}
                          </span>{' '}
                          كرتون
                        </div>
                      </td>

                      {/* 5. إجمالي الاستهلاك */}
                      <td className="py-3.5 px-3 text-center">
                        <div
                          className={`font-mono font-extrabold text-sm ${
                            row.total_consumed_units > 0 ? 'text-amber-200' : 'text-white/50'
                          }`}
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {row.total_consumed_units > 0
                            ? `-${fmtNum(row.total_consumed_units)}`
                            : '0'}
                        </div>
                        <div className="text-[10px] text-white/55">
                          <span className="font-mono" style={englishNumericStyle}>
                            {fmtCartons(row.total_consumed_units, row.units_per_carton)}
                          </span>{' '}
                          كرتون
                        </div>
                      </td>

                      {/* 6. المتبقي المفترض */}
                      <td className="py-3.5 px-3 text-center">
                        <div
                          className="font-mono font-extrabold text-teal-200 text-sm"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtNum(row.expected_remaining_units)}
                        </div>
                        <div className="text-[10px] text-teal-200/70">
                          <span className="font-mono" style={englishNumericStyle}>
                            {fmtCartons(row.expected_remaining_units, row.units_per_carton)}
                          </span>{' '}
                          كرتون
                        </div>
                      </td>

                      {/* 7. الجرد الفعلي الآن (Interactive Local Input) */}
                      <td className="py-3.5 px-3 text-center">
                        <div className="flex flex-col items-center gap-1">
                          <input
                            type="text"
                            inputMode="decimal"
                            dir="ltr"
                            style={englishNumericStyle}
                            value={physicalInputs[row.item_code] || ''}
                            onChange={(e) => handlePhysicalChange(row.item_code, e.target.value)}
                            placeholder={countUnitMode === 'cartons' ? 'كرتون...' : 'وحدة...'}
                            aria-label={`الجرد الفعلي للصنف ${row.item_code}`}
                            className="w-28 bg-black/50 hover:bg-black/65 border border-emerald-400/35 focus:border-emerald-300 rounded-xl px-2.5 py-1.5 text-center font-mono text-xs sm:text-sm font-extrabold text-white placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-emerald-400/40"
                          />
                          {actualUnits !== null && (
                            <span className="text-[10px] text-white/60">
                              {countUnitMode === 'cartons' ? (
                                <>
                                  ={' '}
                                  <span className="font-mono text-emerald-200" style={englishNumericStyle}>
                                    {fmtNum(actualUnits)}
                                  </span>{' '}
                                  وحدة
                                </>
                              ) : (
                                <>
                                  ={' '}
                                  <span className="font-mono text-emerald-200" style={englishNumericStyle}>
                                    {fmtCartons(actualUnits, row.units_per_carton)}
                                  </span>{' '}
                                  كرتون
                                </>
                              )}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 8. الفرق / الهدر */}
                      <td className="py-3.5 px-4 text-center">
                        {varianceUnits === null ? (
                          <span className="text-white/35 font-mono text-xs">—</span>
                        ) : (
                          <div className="inline-flex flex-col items-center gap-1">
                            <span
                              className={`inline-flex items-center justify-center min-w-[68px] px-2.5 py-1 rounded-lg border font-mono text-xs font-extrabold whitespace-nowrap ${
                                varianceUnits === 0
                                  ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-200'
                                  : varianceUnits < 0
                                  ? 'bg-rose-500/20 border-rose-400/45 text-rose-200'
                                  : 'bg-amber-500/20 border-amber-400/45 text-amber-200'
                              }`}
                              dir="ltr"
                              style={englishNumericStyle}
                            >
                              {varianceUnits > 0 ? `+${fmtNum(varianceUnits)}` : fmtNum(varianceUnits)}
                            </span>
                            {variancePct !== null && (
                              <span
                                className={`text-[10px] font-mono font-bold ${
                                  varianceUnits === 0
                                    ? 'text-emerald-300/90'
                                    : varianceUnits < 0
                                    ? 'text-rose-300'
                                    : 'text-amber-300'
                                }`}
                                dir="ltr"
                                style={englishNumericStyle}
                              >
                                {variancePct > 0 ? '+' : ''}
                                {toEnglishDigits(variancePct.toFixed(1))}%
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                    {isExpanded && (
                      <tr className="bg-black/40 border-b border-emerald-400/20">
                        <td colSpan={8} className="p-4">
                          <div className="rounded-xl bg-[#061613]/90 border border-emerald-400/25 overflow-hidden">
                            <div className="px-4 py-2.5 border-b border-white/10 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 text-xs font-extrabold text-emerald-200">
                                <History className="w-3.5 h-3.5" />
                                <span>
                                  سجل شحنات وإدخالات الصنف {row.item_code} — {row.item_name_ar}
                                </span>
                                <span
                                  className="px-2 py-0.5 rounded-full bg-white/10 text-[10px] font-mono text-white/85"
                                  dir="ltr"
                                  style={englishNumericStyle}
                                >
                                  {fmtNum(itemEntries.length)}
                                </span>
                              </div>
                              <span className="text-[10px] text-white/60">
                                مرتّب زمنياً من الأحدث إلى الأقدم
                              </span>
                            </div>

                            {itemEntries.length === 0 ? (
                              <div className="p-4 text-center text-xs text-white/55">
                                لا توجد إدخالات مسجلة لهذا الصنف حتى الآن.
                              </div>
                            ) : (
                              <div className="overflow-x-auto">
                                <table className="w-full text-right border-collapse min-w-[760px]">
                                  <thead>
                                    <tr className="bg-black/30 border-b border-white/10 text-[10px] font-extrabold text-white/75">
                                      <th className="py-2 px-3">التاريخ</th>
                                      <th className="py-2 px-3 text-center">النوع</th>
                                      <th className="py-2 px-3">المورد / المرجع</th>
                                      <th className="py-2 px-3 text-center">الكراتين</th>
                                      <th className="py-2 px-3 text-center">الحبات الإضافية</th>
                                      <th className="py-2 px-3 text-center">الإجمالي</th>
                                      <th className="py-2 px-3 text-center">بواسطة</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-white/10 text-[11px]">
                                    {itemEntries.map((entry) => {
                                      const isOpening = entry.entry_type === 'opening_balance';
                                      return (
                                        <tr
                                          key={entry.id}
                                          className="hover:bg-white/[0.03] transition-colors"
                                        >
                                          <td className="py-2.5 px-3 whitespace-nowrap">
                                            <span
                                              className="font-mono font-bold text-white/90"
                                              dir="ltr"
                                              style={englishNumericStyle}
                                            >
                                              {fmtDateDisplay(entry.entry_date)}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                            {isOpening ? (
                                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-500/20 border border-indigo-400/40 text-indigo-200">
                                                رصيد افتتاحي
                                              </span>
                                            ) : (
                                              <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
                                                وارد فعلي
                                              </span>
                                            )}
                                          </td>
                                          <td className="py-2.5 px-3 max-w-[260px]">
                                            <div className="flex flex-col gap-0.5">
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                {entry.supplier_name && (
                                                  <span className="font-bold text-white">
                                                    {entry.supplier_name}
                                                  </span>
                                                )}
                                                {entry.reference_no && (
                                                  <span
                                                    className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-teal-200"
                                                    dir="ltr"
                                                    style={englishNumericStyle}
                                                  >
                                                    {entry.reference_no}
                                                  </span>
                                                )}
                                                {!entry.supplier_name && !entry.reference_no && (
                                                  <span className="text-white/40">—</span>
                                                )}
                                              </div>
                                              {entry.notes && (
                                                <span
                                                  className="text-[10px] text-white/55 truncate"
                                                  title={entry.notes}
                                                >
                                                  {entry.notes}
                                                </span>
                                              )}
                                            </div>
                                          </td>
                                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                            <span
                                              className="font-mono font-bold text-white"
                                              dir="ltr"
                                              style={englishNumericStyle}
                                            >
                                              {toEnglishDigits(
                                                Number(entry.cartons_count).toLocaleString('en-US', {
                                                  maximumFractionDigits: 2,
                                                })
                                              )}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                            <span
                                              className="font-mono font-bold text-white/80"
                                              dir="ltr"
                                              style={englishNumericStyle}
                                            >
                                              {fmtNum(entry.loose_units)}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                            <span
                                              className={`font-mono font-extrabold ${
                                                isOpening ? 'text-indigo-200' : 'text-emerald-300'
                                              }`}
                                              dir="ltr"
                                              style={englishNumericStyle}
                                            >
                                              +{fmtNum(entry.total_units)}
                                            </span>
                                          </td>
                                          <td className="py-2.5 px-3 text-center whitespace-nowrap">
                                            <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-white/8 border border-white/15 text-white/90 font-bold text-[10px]">
                                              {entry.created_by || '—'}
                                            </span>
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                              </div>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>

      {/* ========================================================================
          PART B: Permanent Incoming Entries History Log (سجل إدخالات المخزون الدائم)
         ======================================================================== */}
      <section className="bg-white/[0.05] backdrop-blur-md border border-white/15 rounded-2xl overflow-hidden shadow-[0_10px_35px_rgba(0,0,0,0.25)]">
        <div className="px-5 py-4 border-b border-white/15 flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-white/[0.03]">
          <div>
            <h3 className="text-base font-extrabold text-white flex items-center gap-2">
              <History className="w-4 h-4 text-teal-300" />
              <span>سجل إدخالات المخزون الدائم</span>
              <span
                className="inline-flex items-center justify-center px-2 py-0.5 rounded-full text-[11px] font-mono font-bold bg-white/10 text-white/80"
                dir="ltr"
                style={englishNumericStyle}
              >
                {fmtNum(filteredEntries.length)}
              </span>
            </h3>
            <p className="text-[11px] text-white/65 mt-0.5">
              سجل تدقيق دائم للقراءة فقط — لا يمكن حذف أو تعديل السجلات المعتمدة.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {/* Quick Entry-Type Filter Toggle */}
            <div className="inline-flex items-center bg-black/40 border border-white/15 rounded-xl p-1">
              <button
                type="button"
                onClick={() => setSelectedEntryType('ALL')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  selectedEntryType === 'ALL'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                الكل
              </button>
              <button
                type="button"
                onClick={() => setSelectedEntryType('incoming')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  selectedEntryType === 'incoming'
                    ? 'bg-emerald-500/25 text-emerald-200 border border-emerald-400/40'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                وارد فعلي فقط
              </button>
              <button
                type="button"
                onClick={() => setSelectedEntryType('opening_balance')}
                className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                  selectedEntryType === 'opening_balance'
                    ? 'bg-indigo-500/25 text-indigo-200 border border-indigo-400/40'
                    : 'text-white/65 hover:text-white'
                }`}
              >
                رصيد افتتاحي
              </button>
            </div>

            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-emerald-300 shrink-0" />
              <label htmlFor="history-item-filter" className="text-xs font-bold text-white/80">
                تصفية حسب الصنف:
              </label>
              <select
                id="history-item-filter"
                value={selectedHistoryItem}
                onChange={(e) => setSelectedHistoryItem(e.target.value)}
                className="bg-black/45 hover:bg-black/60 border border-white/20 rounded-xl px-3 py-1.5 text-xs font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-400/50 cursor-pointer"
              >
                <option value="ALL" className="bg-[#071916] text-white">
                  الكل (P1 – P13)
                </option>
                {itemFilterOptions.map((code) => {
                  const match = reconciliation.find((r) => r.item_code === code);
                  return (
                    <option key={code} value={code} className="bg-[#071916] text-white">
                      {code} {match ? `— ${match.item_name_ar}` : ''}
                    </option>
                  );
                })}
              </select>
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          {filteredEntries.length === 0 ? (
            <div className="p-10 text-center text-sm text-white/60 font-semibold">
              لا توجد إدخالات مسجلة لهذا الفلتر حتى الآن.
            </div>
          ) : (
            <table className="w-full text-right border-collapse min-w-[960px]">
              <thead>
                <tr className="bg-black/35 border-b border-white/15 text-[11px] font-extrabold text-emerald-100/90">
                  <th className="py-3 px-4">التاريخ</th>
                  <th className="py-3 px-3">الصنف</th>
                  <th className="py-3 px-3 text-center">النوع</th>
                  <th className="py-3 px-3 text-center">الكراتين</th>
                  <th className="py-3 px-3 text-center">الحبات الإضافية</th>
                  <th className="py-3 px-3 text-center">الإجمالي</th>
                  <th className="py-3 px-3">المورد / المرجع</th>
                  <th className="py-3 px-4 text-center">بواسطة</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/10 text-xs">
                {filteredEntries.map((entry) => {
                  const isOpening = entry.entry_type === 'opening_balance';
                  return (
                    <tr
                      key={entry.id}
                      className="hover:bg-white/[0.04] transition-colors"
                    >
                      {/* التاريخ */}
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className="font-mono font-bold text-white/90"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtDateDisplay(entry.entry_date)}
                        </span>
                      </td>

                      {/* الصنف */}
                      <td className="py-3 px-3">
                        <div className="flex items-center gap-2">
                          <span
                            className="inline-flex items-center justify-center min-w-[36px] px-2 py-0.5 rounded-md bg-white/10 border border-white/15 text-emerald-200 font-mono text-[11px] font-extrabold"
                            dir="ltr"
                            style={englishNumericStyle}
                          >
                            {entry.item_code}
                          </span>
                          <span className="font-bold text-white">
                            {entry.item_name_ar || entry.item_code}
                          </span>
                        </div>
                      </td>

                      {/* النوع */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        {isOpening ? (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-indigo-500/20 border border-indigo-400/40 text-indigo-200">
                            رصيد افتتاحي
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/20 border border-emerald-400/40 text-emerald-200">
                            وارد فعلي
                          </span>
                        )}
                      </td>

                      {/* الكراتين */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <div
                          className="font-mono font-bold text-white"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {toEnglishDigits(
                            Number(entry.cartons_count).toLocaleString('en-US', {
                              maximumFractionDigits: 2,
                            })
                          )}
                        </div>
                        <div className="text-[10px] text-white/45" dir="ltr" style={englishNumericStyle}>
                          × {fmtNum(entry.units_per_carton)}
                        </div>
                      </td>

                      {/* الحبات الإضافية */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span
                          className="font-mono font-bold text-white/80"
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          {fmtNum(entry.loose_units)}
                        </span>
                      </td>

                      {/* الإجمالي */}
                      <td className="py-3 px-3 text-center whitespace-nowrap">
                        <span
                          className={`font-mono font-extrabold text-sm ${
                            isOpening ? 'text-indigo-200' : 'text-emerald-300'
                          }`}
                          dir="ltr"
                          style={englishNumericStyle}
                        >
                          +{fmtNum(entry.total_units)}
                        </span>
                      </td>

                      {/* المورد / المرجع */}
                      <td className="py-3 px-3 max-w-[260px]">
                        <div className="flex flex-col gap-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {entry.supplier_name && (
                              <span className="font-bold text-white">{entry.supplier_name}</span>
                            )}
                            {entry.reference_no && (
                              <span
                                className="px-1.5 py-0.5 rounded bg-white/10 text-[10px] font-mono text-teal-200"
                                dir="ltr"
                                style={englishNumericStyle}
                              >
                                {entry.reference_no}
                              </span>
                            )}
                            {!entry.supplier_name && !entry.reference_no && (
                              <span className="text-white/40">—</span>
                            )}
                          </div>
                          {entry.notes && (
                            <span className="text-[11px] text-white/60 truncate" title={entry.notes}>
                              {entry.notes}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* بواسطة */}
                      <td className="py-3 px-4 text-center whitespace-nowrap">
                        <span className="inline-flex items-center px-2.5 py-1 rounded-lg bg-white/8 border border-white/15 text-white/90 font-bold text-[11px]">
                          {entry.created_by || '—'}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </div>
  );
}
