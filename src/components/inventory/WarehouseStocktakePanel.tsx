"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useSession } from "next-auth/react";
import {
  ClipboardCheck,
  ShieldCheck,
  Calendar,
  RefreshCw,
  Loader2,
  AlertTriangle,
  CheckCircle2,
  Clock,
  User,
  Save,
  X,
  Eraser,
} from "lucide-react";
import { toEnglishDigits } from "@/lib/telegramLinking";
import { formatRiyadhDateTimeEn } from "@/components/common/UserAuditLogModal";

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: "lining-nums tabular-nums",
  direction: "ltr",
};

interface StocktakeBookItem {
  item_code: string;
  item_name_ar: string;
  item_name_en: string;
  units_per_carton: number;
  opening_stock: number;
  manual_additions: number;
  manual_deductions: number;
  transfers_out: number;
  expected_main_stock: number;
  production_stock: number;
  current_stock: number;
}

interface StocktakeHistoryItem {
  id: string;
  session_id: string;
  item_code: string;
  item_name_ar?: string;
  opening_stock: number;
  manual_additions: number;
  transfers_out: number;
  manual_deductions: number;
  expected_main_stock: number;
  actual_counted_stock: number;
  variance: number;
}

interface StocktakeHistorySession {
  id: string;
  session_code: string;
  period_start: string;
  period_end: string;
  performed_by: string;
  notes: string | null;
  created_at: string;
  items: StocktakeHistoryItem[];
}

interface CountEntry {
  cartons: string;
  loosePieces: string;
}

interface PendingStocktakeRow {
  item_code: string;
  item_name_ar: string;
  units_per_carton: number;
  cartons: number;
  loose_pieces: number;
  expected_main_stock: number;
  actual_counted_stock: number;
  variance: number;
}

function fmtNum(val: number): string {
  return toEnglishDigits(Number(val).toLocaleString("en-US"));
}

function sanitizePositiveIntInput(raw: string): string {
  const digitsOnly = toEnglishDigits(raw).replace(/[^\d]/g, "");
  return digitsOnly;
}

function VarianceBadge({ variance }: { variance: number }) {
  if (variance === 0) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 font-mono text-xs font-extrabold whitespace-nowrap"
        dir="ltr"
        style={englishNumericStyle}
      >
        0 · مطابق
      </span>
    );
  }
  if (variance < 0) {
    return (
      <span
        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/45 text-rose-200 font-mono text-xs font-extrabold whitespace-nowrap"
        dir="ltr"
        style={englishNumericStyle}
      >
        {fmtNum(variance)} · عجز/هدر
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 font-mono text-xs font-extrabold whitespace-nowrap"
      dir="ltr"
      style={englishNumericStyle}
    >
      +{fmtNum(variance)} · زيادة
    </span>
  );
}

export default function WarehouseStocktakePanel({
  onToast,
}: {
  onToast?: (message: string) => void;
}) {
  const { data: session } = useSession();

  const [subTab, setSubTab] = useState<"current" | "history">("current");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [periodStartIso, setPeriodStartIso] = useState<string>("");
  const [periodEndIso, setPeriodEndIso] = useState<string>("");

  const [bookItems, setBookItems] = useState<StocktakeBookItem[]>([]);
  const [historySessions, setHistorySessions] = useState<StocktakeHistorySession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);

  const [countInputs, setCountInputs] = useState<Record<string, CountEntry>>({});
  const [notes, setNotes] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [isConfirmOpen, setIsConfirmOpen] = useState<boolean>(false);
  const [pendingRows, setPendingRows] = useState<PendingStocktakeRow[]>([]);

  const performerName = useMemo(() => {
    const u = session?.user as
      | { name_ar?: string; name_en?: string; username?: string; name?: string }
      | undefined;
    return (u?.name_ar || u?.name_en || u?.username || u?.name || "أيمن").trim();
  }, [session?.user]);

  const loadStocktakeData = useCallback(
    async (customFrom?: string, customTo?: string) => {
      setIsLoading(true);
      setErrorMsg(null);
      try {
        const params = new URLSearchParams();
        if (customFrom) params.set("from", customFrom);
        if (customTo) params.set("to", customTo);
        const qs = params.toString();
        const url = qs ? `/api/inventory/stocktake?${qs}` : "/api/inventory/stocktake";

        const res = await fetch(url, { cache: "no-store" });
        const json = await res.json().catch(() => null);
        if (!res.ok || !json?.success) {
          throw new Error(json?.error || `HTTP error ${res.status}`);
        }

        setBookItems(Array.isArray(json.items) ? json.items : []);
        const sessionsList: StocktakeHistorySession[] = Array.isArray(json.sessions)
          ? json.sessions
          : [];
        setHistorySessions(sessionsList);
        if (sessionsList.length > 0) {
          setSelectedSessionId((prev) =>
            prev && sessionsList.some((s) => s.id === prev) ? prev : sessionsList[0].id
          );
        }

        if (json.period_start) setPeriodStartIso(String(json.period_start));
        if (json.period_end) setPeriodEndIso(String(json.period_end));
        if (json.from_date && !customFrom) setFromDate(toEnglishDigits(String(json.from_date)));
        if (json.to_date && !customTo) setToDate(toEnglishDigits(String(json.to_date)));
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "تعذر تحميل بيانات الجرد الرقابي.");
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadStocktakeData();
  }, [loadStocktakeData]);

  const handleInputChange = (
    itemCode: string,
    field: "cartons" | "loosePieces",
    rawValue: string
  ) => {
    const cleaned = sanitizePositiveIntInput(rawValue);
    setCountInputs((prev) => {
      const current = prev[itemCode] || { cartons: "", loosePieces: "" };
      return {
        ...prev,
        [itemCode]: {
          ...current,
          [field]: cleaned,
        },
      };
    });
    if (errorMsg) setErrorMsg(null);
    if (successBanner) setSuccessBanner(null);
  };

  // Compute live summary metrics across counted rows
  const liveSummary = useMemo(() => {
    let countedCount = 0;
    let exactCount = 0;
    let shortageCount = 0;
    let surplusCount = 0;
    let totalShortageUnits = 0;
    let totalSurplusUnits = 0;

    for (const item of bookItems) {
      const entry = countInputs[item.item_code];
      if (!entry || (entry.cartons === "" && entry.loosePieces === "")) continue;

      countedCount += 1;
      const cartons = entry.cartons !== "" ? Number(entry.cartons) : 0;
      const loose = entry.loosePieces !== "" ? Number(entry.loosePieces) : 0;
      const actual = cartons * item.units_per_carton + loose;
      const variance = actual - item.expected_main_stock;

      if (variance === 0) {
        exactCount += 1;
      } else if (variance < 0) {
        shortageCount += 1;
        totalShortageUnits += Math.abs(variance);
      } else {
        surplusCount += 1;
        totalSurplusUnits += variance;
      }
    }

    return {
      countedCount,
      exactCount,
      shortageCount,
      surplusCount,
      totalShortageUnits,
      totalSurplusUnits,
    };
  }, [bookItems, countInputs]);

  const handlePrepareSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setErrorMsg(null);
    setSuccessBanner(null);

    const counted: PendingStocktakeRow[] = [];
    for (const item of bookItems) {
      const entry = countInputs[item.item_code];
      if (!entry || (entry.cartons === "" && entry.loosePieces === "")) continue;

      const cartons = entry.cartons !== "" ? Math.max(0, Number(entry.cartons)) : 0;
      const loose = entry.loosePieces !== "" ? Math.max(0, Number(entry.loosePieces)) : 0;
      const actual = Math.round(cartons * item.units_per_carton + loose);
      const variance = actual - item.expected_main_stock;

      counted.push({
        item_code: item.item_code,
        item_name_ar: item.item_name_ar,
        units_per_carton: item.units_per_carton,
        cartons,
        loose_pieces: loose,
        expected_main_stock: item.expected_main_stock,
        actual_counted_stock: actual,
        variance,
      });
    }

    if (counted.length === 0) {
      setErrorMsg("يرجى إدخال الجرد الفعلي (كراتين أو حبات) لصنف واحد على الأقل قبل حفظ التقرير.");
      return;
    }

    setPendingRows(counted);
    setIsConfirmOpen(true);
  };

  const handleConfirmSaveReport = async () => {
    if (isSaving || pendingRows.length === 0) return;
    setIsSaving(true);
    setErrorMsg(null);
    try {
      const res = await fetch("/api/inventory/stocktake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          period_start: fromDate || periodStartIso,
          period_end: toDate || periodEndIso,
          performed_by: performerName,
          notes: notes.trim() || null,
          items: pendingRows.map((r) => ({
            item_code: r.item_code,
            cartons: r.cartons,
            loose_pieces: r.loose_pieces,
            actual_counted_stock: r.actual_counted_stock,
          })),
        }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP error ${res.status}`);
      }

      const savedSession: StocktakeHistorySession | undefined = json.session;
      const msg =
        json.message ||
        "تم حفظ تقرير الجرد بنجاح في سجل الرقابة دون تعديل أرصدة المخزون ✅";

      if (savedSession) {
        setHistorySessions((prev) => [
          savedSession,
          ...prev.filter((s) => s.id !== savedSession.id),
        ]);
        setSelectedSessionId(savedSession.id);
      } else {
        void loadStocktakeData(fromDate, toDate);
      }

      setIsConfirmOpen(false);
      setPendingRows([]);
      setCountInputs({});
      setNotes("");
      setSuccessBanner(msg);
      if (onToast) onToast(msg);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر حفظ تقرير الجرد.");
      setIsConfirmOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const selectedSession =
    historySessions.find((s) => s.id === selectedSessionId) || historySessions[0] || null;

  return (
    <div dir="rtl" className="space-y-6 animate-in fade-in duration-200">
      {/* Main Container */}
      <section
        aria-label="جرد المستودع الرئيسي"
        className="bg-[#0b171b]/70 backdrop-blur-2xl border border-white/15 rounded-3xl p-5 sm:p-7 space-y-5 shadow-[0_16px_48px_rgba(0,0,0,0.45)]"
      >
        {/* Top Header + Sub-tabs */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-white/10">
          <div className="space-y-2">
            <div className="flex items-center gap-3">
              <div className="p-2.5 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 shrink-0">
                <ClipboardCheck className="w-6 h-6" />
              </div>
              <div>
                <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                  جرد المستودع الرئيسي (الرقابة الدفترية)
                </h2>
                <p className="text-xs text-slate-300 mt-0.5">
                  مقارنة الرصيد الدفتري المتوقع (الافتتاحي + الإدخالات - التحويلات) بالجرد الفعلي بالكرتون والحبة
                </p>
              </div>
            </div>
          </div>

          {/* Sub-Tabs */}
          <div className="inline-flex items-center gap-1.5 p-1.5 rounded-2xl bg-white/[0.04] border border-white/15 self-start lg:self-auto">
            <button
              type="button"
              onClick={() => setSubTab("current")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center gap-2 cursor-pointer ${
                subTab === "current"
                  ? "bg-cyan-500/20 border border-cyan-400/45 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.2)]"
                  : "text-slate-300 hover:text-white border border-transparent hover:bg-white/[0.06]"
              }`}
            >
              <ClipboardCheck className="w-4 h-4" />
              <span>بطاقة الجرد</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab("history")}
              className={`px-4 py-2 rounded-xl text-xs sm:text-sm font-extrabold transition-all flex items-center gap-2 cursor-pointer ${
                subTab === "history"
                  ? "bg-cyan-500/20 border border-cyan-400/45 text-cyan-100 shadow-[0_0_16px_rgba(34,211,238,0.2)]"
                  : "text-slate-300 hover:text-white border border-transparent hover:bg-white/[0.06]"
              }`}
            >
              <Clock className="w-4 h-4" />
              <span>سجل الجرد السابق</span>
              <span
                className="px-2 py-0.5 rounded-full bg-white/10 border border-white/15 font-mono text-[11px] text-white"
                dir="ltr"
                style={englishNumericStyle}
              >
                {fmtNum(historySessions.length)}
              </span>
            </button>
          </div>
        </div>

        {/* Strict Read-Only Top Notice Badge */}
        <div className="flex items-center gap-3 px-4 py-3.5 rounded-2xl bg-cyan-500/[0.10] border border-cyan-400/35 text-cyan-100 shadow-[0_4px_20px_rgba(34,211,238,0.10)]">
          <ShieldCheck className="w-5 h-5 text-cyan-300 shrink-0" />
          <span className="text-xs sm:text-sm font-extrabold leading-relaxed">
            جرد رقابي للمستودع الرئيسي فقط — حفظ الجرد يسجل الفروقات ولا يعدّل أرصدة المخزون تلقائياً
          </span>
        </div>

        {errorMsg && (
          <div className="bg-rose-500/20 border border-rose-400/40 rounded-2xl p-4 flex items-center gap-3 text-xs sm:text-sm font-bold text-rose-100">
            <AlertTriangle className="w-5 h-5 text-rose-300 shrink-0" />
            <span>{errorMsg}</span>
          </div>
        )}

        {successBanner && (
          <div className="bg-emerald-500/15 border border-emerald-400/45 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3 text-xs sm:text-sm font-extrabold text-emerald-100">
            <div className="flex items-center gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-300 shrink-0" />
              <span>{successBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setSubTab("history")}
              className="px-3 py-1.5 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-300/40 text-xs font-extrabold text-white cursor-pointer"
            >
              عرض في سجل الجرد السابق
            </button>
          </div>
        )}

        {/* ================================================================
            SUB-TAB 1: بطاقة الجرد الحالية
           ================================================================ */}
        {subTab === "current" && (
          <div className="space-y-5">
            {/* Period Filter & Live Summary Bar */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-center rounded-2xl bg-white/[0.03] border border-white/10 p-4">
              <div className="xl:col-span-6 flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5 shrink-0">
                    <Calendar className="w-3.5 h-3.5 text-cyan-300" />
                    من:
                  </span>
                  <input
                    type="date"
                    lang="en"
                    dir="ltr"
                    style={englishNumericStyle}
                    value={fromDate}
                    onChange={(e) => setFromDate(toEnglishDigits(e.target.value))}
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/15 focus:border-cyan-400/50 text-xs font-mono text-white outline-none"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs font-bold text-slate-300 shrink-0">إلى:</span>
                  <input
                    type="date"
                    lang="en"
                    dir="ltr"
                    style={englishNumericStyle}
                    value={toDate}
                    onChange={(e) => setToDate(toEnglishDigits(e.target.value))}
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/15 focus:border-cyan-400/50 text-xs font-mono text-white outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => void loadStocktakeData(fromDate, toDate)}
                  disabled={isLoading}
                  className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 text-cyan-300 ${isLoading ? "animate-spin" : ""}`} />
                  <span>تحديث الفترة</span>
                </button>
              </div>

              <div className="xl:col-span-6 flex flex-wrap items-center justify-start xl:justify-end gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/15 text-xs font-bold text-slate-200">
                  تم جرد:{" "}
                  <strong className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(liveSummary.countedCount)}/{fmtNum(bookItems.length)}
                  </strong>
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/30 text-xs font-bold text-emerald-200">
                  مطابق:{" "}
                  <strong className="font-mono" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(liveSummary.exactCount)}
                  </strong>
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-400/35 text-xs font-bold text-rose-200">
                  عجز:{" "}
                  <strong className="font-mono" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(liveSummary.shortageCount)} (-{fmtNum(liveSummary.totalShortageUnits)})
                  </strong>
                </span>
                <span className="px-3 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/35 text-xs font-bold text-amber-200">
                  زيادة:{" "}
                  <strong className="font-mono" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(liveSummary.surplusCount)} (+{fmtNum(liveSummary.totalSurplusUnits)})
                  </strong>
                </span>
                {liveSummary.countedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setCountInputs({})}
                    className="px-2.5 py-1.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.12] border border-white/15 text-[11px] font-bold text-slate-300 flex items-center gap-1 cursor-pointer"
                  >
                    <Eraser className="w-3 h-3" />
                    <span>تفريغ</span>
                  </button>
                )}
              </div>
            </div>

            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300">
                <Loader2 className="w-7 h-7 animate-spin text-cyan-300" />
                <span className="text-sm font-bold">جاري احتساب الأرصدة الدفترية وحركات المستودع الرئيسي...</span>
              </div>
            ) : (
              <form onSubmit={handlePrepareSave} className="space-y-5">
                <div className="overflow-x-auto rounded-2xl border border-white/15 bg-black/30">
                  <table className="w-full text-center border-collapse">
                    <thead>
                      <tr className="bg-white/[0.05] border-b border-white/15 text-slate-200 text-xs font-extrabold">
                        <th className="py-3.5 px-4 text-right whitespace-nowrap">الصنف</th>
                        <th className="py-3.5 px-3 whitespace-nowrap">الرصيد الافتتاحي</th>
                        <th className="py-3.5 px-3 whitespace-nowrap text-emerald-200">+ الإدخالات اليدوية</th>
                        <th className="py-3.5 px-3 whitespace-nowrap text-cyan-200">- التحويلات للإنتاج</th>
                        <th className="py-3.5 px-3 whitespace-nowrap text-white">الرصيد المتوقع (الرئيسي)</th>
                        <th className="py-3.5 px-4 whitespace-nowrap min-w-[230px]">الجرد الفعلي (كراتين + حبات)</th>
                        <th className="py-3.5 px-3 whitespace-nowrap">الفرق (العجز / الزيادة)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10 text-xs sm:text-sm">
                      {bookItems.map((item) => {
                        const entry = countInputs[item.item_code] || { cartons: "", loosePieces: "" };
                        const hasCount = entry.cartons !== "" || entry.loosePieces !== "";
                        const cartonsNum = entry.cartons !== "" ? Number(entry.cartons) : 0;
                        const looseNum = entry.loosePieces !== "" ? Number(entry.loosePieces) : 0;
                        const actualCounted = Math.round(cartonsNum * item.units_per_carton + looseNum);
                        const variance = actualCounted - item.expected_main_stock;

                        return (
                          <tr
                            key={`stocktake-${item.item_code}`}
                            className="hover:bg-white/[0.04] transition-colors"
                          >
                            {/* 1. الصنف */}
                            <td className="py-3.5 px-4 text-right">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="font-mono font-extrabold text-xs text-cyan-200 bg-cyan-500/15 border border-cyan-400/30 px-2.5 py-1 rounded-lg shrink-0"
                                  dir="ltr"
                                  style={englishNumericStyle}
                                >
                                  {item.item_code}
                                </span>
                                <div>
                                  <div className="font-bold text-white leading-snug">
                                    {item.item_name_ar}
                                  </div>
                                  <div className="text-[11px] text-slate-400 mt-0.5 flex items-center gap-1.5">
                                    <span>سعة الكرتون:</span>
                                    <span className="font-mono font-semibold text-slate-200" dir="ltr" style={englishNumericStyle}>
                                      {fmtNum(item.units_per_carton)}
                                    </span>
                                  </div>
                                </div>
                              </div>
                            </td>

                            {/* 2. الرصيد الافتتاحي */}
                            <td className="py-3.5 px-3 font-mono font-bold text-slate-200" dir="ltr" style={englishNumericStyle}>
                              {fmtNum(item.opening_stock)}
                            </td>

                            {/* 3. + الإدخالات اليدوية */}
                            <td className="py-3.5 px-3">
                              <div
                                className={`font-mono font-extrabold ${
                                  item.manual_additions > 0 ? "text-emerald-300" : "text-slate-400"
                                }`}
                                dir="ltr"
                                style={englishNumericStyle}
                              >
                                +{fmtNum(item.manual_additions)}
                              </div>
                              {item.manual_deductions > 0 && (
                                <div
                                  className="text-[10px] font-mono text-rose-300 mt-0.5"
                                  dir="ltr"
                                  style={englishNumericStyle}
                                >
                                  خصم: -{fmtNum(item.manual_deductions)}
                                </div>
                              )}
                            </td>

                            {/* 4. - التحويلات للإنتاج */}
                            <td className="py-3.5 px-3">
                              <span
                                className={`font-mono font-extrabold ${
                                  item.transfers_out > 0 ? "text-cyan-300" : "text-slate-400"
                                }`}
                                dir="ltr"
                                style={englishNumericStyle}
                              >
                                -{fmtNum(item.transfers_out)}
                              </span>
                            </td>

                            {/* 5. الرصيد المتوقع (الرئيسي) */}
                            <td className="py-3.5 px-3">
                              <span
                                className="inline-block px-3 py-1 rounded-xl bg-white/[0.07] border border-white/15 font-mono font-black text-white"
                                dir="ltr"
                                style={englishNumericStyle}
                              >
                                {fmtNum(item.expected_main_stock)}
                              </span>
                            </td>

                            {/* 6. الجرد الفعلي (كراتين + حبات) */}
                            <td className="py-3 px-4">
                              <div className="flex flex-col items-center gap-1.5">
                                <div className="flex items-center gap-2" dir="ltr">
                                  <div className="flex flex-col items-center">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      dir="ltr"
                                      style={englishNumericStyle}
                                      value={entry.cartons}
                                      onChange={(e) =>
                                        handleInputChange(item.item_code, "cartons", e.target.value)
                                      }
                                      placeholder="0"
                                      aria-label={`عدد الكراتين الفعلي للصنف ${item.item_name_ar}`}
                                      className="w-20 px-2.5 py-1.5 rounded-xl bg-black/50 border border-white/20 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/50 text-center font-mono text-sm font-extrabold text-white placeholder:text-slate-500 outline-none"
                                    />
                                    <span className="text-[10px] text-slate-400 mt-0.5">
                                      كراتين (×{fmtNum(item.units_per_carton)})
                                    </span>
                                  </div>
                                  <span className="text-slate-400 font-bold pb-4">+</span>
                                  <div className="flex flex-col items-center">
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      dir="ltr"
                                      style={englishNumericStyle}
                                      value={entry.loosePieces}
                                      onChange={(e) =>
                                        handleInputChange(item.item_code, "loosePieces", e.target.value)
                                      }
                                      placeholder="0"
                                      aria-label={`عدد الحبات المفرّدة للصنف ${item.item_name_ar}`}
                                      className="w-20 px-2.5 py-1.5 rounded-xl bg-black/50 border border-white/20 focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/50 text-center font-mono text-sm font-extrabold text-white placeholder:text-slate-500 outline-none"
                                    />
                                    <span className="text-[10px] text-slate-400 mt-0.5">حبات</span>
                                  </div>
                                </div>
                                {hasCount && (
                                  <div
                                    className="text-xs font-mono font-black text-cyan-300"
                                    dir="ltr"
                                    style={englishNumericStyle}
                                  >
                                    = {fmtNum(actualCounted)} وحدة
                                  </div>
                                )}
                              </div>
                            </td>

                            {/* 7. الفرق (العجز / الزيادة) */}
                            <td className="py-3.5 px-3">
                              {hasCount ? (
                                <VarianceBadge variance={variance} />
                              ) : (
                                <span className="text-xs text-slate-500 font-semibold">—</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Footer Action Bar */}
                <div className="pt-4 border-t border-white/10 flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-4">
                  <div className="flex flex-col sm:flex-row sm:items-center gap-3 flex-1">
                    <div className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.04] border border-white/15 text-xs font-bold text-slate-200 shrink-0">
                      <User className="w-4 h-4 text-cyan-300 shrink-0" />
                      <span>القائم بالجرد:</span>
                      <span className="text-white font-extrabold">{performerName}</span>
                    </div>

                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      disabled={isSaving}
                      placeholder="ملاحظات الجرد الرقابي (اختياري)..."
                      aria-label="ملاحظات الجرد الرقابي"
                      className="flex-1 bg-black/40 border border-white/15 focus:border-cyan-400/50 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={isSaving}
                    className="px-7 py-3.5 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 text-white font-extrabold text-sm shadow-[0_0_22px_rgba(34,211,238,0.28)] border border-cyan-300/40 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                  >
                    {isSaving ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>جاري الحفظ...</span>
                      </>
                    ) : (
                      <>
                        <Save className="w-4 h-4" />
                        <span>حفظ تقرير الجرد</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        )}

        {/* ================================================================
            SUB-TAB 2: سجل الجرد السابق
           ================================================================ */}
        {subTab === "history" && (
          <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
              <p className="text-xs sm:text-sm text-slate-300 font-medium">
                تقارير الجرد الرقابية المحفوظة سابقاً (قراءة فقط — دون أي تعديل على الأرصدة).
              </p>
              <button
                type="button"
                onClick={() => void loadStocktakeData(fromDate, toDate)}
                disabled={isLoading}
                className="px-3.5 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-cyan-300 ${isLoading ? "animate-spin" : ""}`} />
                <span>تحديث السجل</span>
              </button>
            </div>

            {isLoading && historySessions.length === 0 ? (
              <div className="py-14 flex items-center justify-center gap-3 text-sm font-bold text-slate-300">
                <Loader2 className="w-5 h-5 animate-spin text-cyan-300" />
                <span>جاري تحميل سجل الجرد السابق...</span>
              </div>
            ) : historySessions.length === 0 ? (
              <div className="py-14 text-center rounded-2xl bg-black/25 border border-white/10 space-y-1.5">
                <Clock className="w-8 h-8 mx-auto text-slate-400" />
                <p className="text-sm font-bold text-white">لا توجد تقارير جرد محفوظة حتى الآن</p>
                <p className="text-xs text-slate-400">
                  عند الضغط على &quot;حفظ تقرير الجرد&quot; سيظهر التقرير والفروقات هنا تلقائياً.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {/* Left Column: Session Cards */}
                <div className="lg:col-span-4 space-y-2.5 max-h-[560px] overflow-y-auto pe-1">
                  {historySessions.map((sess) => {
                    const isSelected = selectedSession?.id === sess.id;
                    const shortages = sess.items.filter((it) => it.variance < 0).length;
                    const surpluses = sess.items.filter((it) => it.variance > 0).length;
                    const exacts = sess.items.filter((it) => it.variance === 0).length;

                    return (
                      <button
                        key={sess.id}
                        type="button"
                        onClick={() => setSelectedSessionId(sess.id)}
                        className={`w-full text-right p-4 rounded-2xl border transition-all cursor-pointer space-y-2 ${
                          isSelected
                            ? "bg-cyan-500/15 border-cyan-400/50 shadow-[0_0_20px_rgba(34,211,238,0.18)]"
                            : "bg-white/[0.03] hover:bg-white/[0.07] border-white/10"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className="font-mono font-extrabold text-xs text-cyan-200 bg-cyan-500/15 border border-cyan-400/30 px-2.5 py-0.5 rounded-lg"
                            dir="ltr"
                            style={englishNumericStyle}
                          >
                            {toEnglishDigits(sess.session_code)}
                          </span>
                          <span
                            className="text-[11px] font-mono text-slate-300"
                            dir="ltr"
                            style={englishNumericStyle}
                          >
                            {formatRiyadhDateTimeEn(sess.created_at)}
                          </span>
                        </div>

                        <div className="text-xs text-slate-300 flex items-center justify-between">
                          <span>
                            المسؤول: <strong className="text-white">{sess.performed_by}</strong>
                          </span>
                          <span className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(sess.items.length)} أصناف
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono font-bold" dir="ltr" style={englishNumericStyle}>
                          <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-200">
                            مطابق: {fmtNum(exacts)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200">
                            عجز: {fmtNum(shortages)}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-200">
                            زيادة: {fmtNum(surpluses)}
                          </span>
                        </div>

                        {sess.notes && (
                          <p className="text-[11px] text-slate-400 truncate">
                            {sess.notes}
                          </p>
                        )}
                      </button>
                    );
                  })}
                </div>

                {/* Right Column: Selected Session Detail Table */}
                <div className="lg:col-span-8">
                  {selectedSession && (
                    <div className="rounded-2xl border border-white/15 bg-black/30 p-4 sm:p-5 space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/10">
                        <div>
                          <div className="flex items-center gap-2 flex-wrap">
                            <h3 className="text-base font-extrabold text-white">
                              تفاصيل جلسة الجرد
                            </h3>
                            <span
                              className="font-mono font-bold text-xs text-cyan-200 bg-cyan-500/15 border border-cyan-400/30 px-2.5 py-0.5 rounded-lg"
                              dir="ltr"
                              style={englishNumericStyle}
                            >
                              {toEnglishDigits(selectedSession.session_code)}
                            </span>
                          </div>
                          <div className="text-xs text-slate-300 mt-1 flex flex-wrap items-center gap-2">
                            <span>
                              المسؤول: <strong className="text-white">{selectedSession.performed_by}</strong>
                            </span>
                            <span>•</span>
                            <span>الفترة:</span>
                            <span className="font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                              {formatRiyadhDateTimeEn(selectedSession.period_start)} →{" "}
                              {formatRiyadhDateTimeEn(selectedSession.period_end)}
                            </span>
                          </div>
                        </div>

                        {selectedSession.notes && (
                          <div className="text-xs bg-white/[0.05] border border-white/10 px-3 py-1.5 rounded-xl text-slate-200">
                            {selectedSession.notes}
                          </div>
                        )}
                      </div>

                      <div className="overflow-x-auto rounded-xl border border-white/15">
                        <table className="w-full text-center border-collapse text-xs">
                          <thead>
                            <tr className="bg-white/[0.05] border-b border-white/15 text-slate-200 font-extrabold">
                              <th className="py-3 px-3 text-right">الصنف</th>
                              <th className="py-3 px-2">الرصيد الافتتاحي</th>
                              <th className="py-3 px-2 text-emerald-200">+ الإدخالات اليدوية</th>
                              <th className="py-3 px-2 text-cyan-200">- التحويلات للإنتاج</th>
                              <th className="py-3 px-2">الرصيد المتوقع</th>
                              <th className="py-3 px-2">الجرد الفعلي</th>
                              <th className="py-3 px-3">الفرق (العجز / الزيادة)</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {selectedSession.items.map((row) => (
                              <tr key={`${selectedSession.id}-${row.item_code}`} className="hover:bg-white/[0.04]">
                                <td className="py-2.5 px-3 text-right">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="font-mono font-bold text-[11px] text-cyan-200 bg-cyan-500/15 px-2 py-0.5 rounded"
                                      dir="ltr"
                                      style={englishNumericStyle}
                                    >
                                      {row.item_code}
                                    </span>
                                    <span className="font-bold text-white">
                                      {row.item_name_ar || row.item_code}
                                    </span>
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                                  {fmtNum(row.opening_stock)}
                                </td>
                                <td className="py-2.5 px-2 font-mono text-emerald-300" dir="ltr" style={englishNumericStyle}>
                                  +{fmtNum(row.manual_additions)}
                                  {row.manual_deductions > 0 && (
                                    <span className="block text-[10px] text-rose-300">
                                      (-{fmtNum(row.manual_deductions)})
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-2 font-mono text-cyan-300" dir="ltr" style={englishNumericStyle}>
                                  -{fmtNum(row.transfers_out)}
                                </td>
                                <td className="py-2.5 px-2 font-mono font-bold text-white" dir="ltr" style={englishNumericStyle}>
                                  {fmtNum(row.expected_main_stock)}
                                </td>
                                <td className="py-2.5 px-2 font-mono font-extrabold text-cyan-200" dir="ltr" style={englishNumericStyle}>
                                  {fmtNum(row.actual_counted_stock)}
                                </td>
                                <td className="py-2.5 px-3">
                                  <VarianceBadge variance={row.variance} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Read-Only Confirmation Modal */}
      {isConfirmOpen && pendingRows.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isSaving) setIsConfirmOpen(false);
          }}
        >
          <div
            dir="rtl"
            className="bg-[#0b171b]/95 backdrop-blur-2xl rounded-3xl w-full max-w-2xl p-6 space-y-5 text-white border border-white/20 shadow-[0_24px_70px_rgba(0,0,0,0.85)]"
          >
            <div className="flex items-start justify-between gap-3 border-b border-white/15 pb-3.5">
              <div className="flex items-center gap-2.5">
                <div className="p-2.5 rounded-xl bg-cyan-500/20 border border-cyan-400/35 text-cyan-300 shrink-0">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-white">تأكيد حفظ تقرير الجرد</h3>
                  <p className="text-xs text-cyan-200 mt-0.5">
                    جرد رقابي للمستودع الرئيسي فقط — حفظ الجرد يسجل الفروقات ولا يعدّل أرصدة المخزون تلقائياً
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSaving && setIsConfirmOpen(false)}
                disabled={isSaving}
                className="text-white/60 hover:text-white bg-white/5 hover:bg-white/15 border border-white/15 p-1.5 rounded-full w-8 h-8 flex items-center justify-center cursor-pointer"
                aria-label="إغلاق"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-72 overflow-y-auto rounded-2xl border border-white/15 bg-black/35">
              <table className="w-full text-center border-collapse text-xs">
                <thead>
                  <tr className="bg-white/[0.05] border-b border-white/10 text-slate-300 font-bold">
                    <th className="py-2.5 px-3 text-right">الصنف</th>
                    <th className="py-2.5 px-2">المتوقع</th>
                    <th className="py-2.5 px-2">الجرد الفعلي</th>
                    <th className="py-2.5 px-3">الفرق</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/10">
                  {pendingRows.map((row) => (
                    <tr key={`confirm-st-${row.item_code}`}>
                      <td className="py-2.5 px-3 text-right">
                        <span className="font-mono font-bold text-cyan-200 me-2" dir="ltr" style={englishNumericStyle}>
                          {row.item_code}
                        </span>
                        <span className="font-bold text-white">{row.item_name_ar}</span>
                      </td>
                      <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                        {fmtNum(row.expected_main_stock)}
                      </td>
                      <td className="py-2.5 px-2 font-mono font-extrabold text-white" dir="ltr" style={englishNumericStyle}>
                        {fmtNum(row.actual_counted_stock)}
                      </td>
                      <td className="py-2.5 px-3">
                        <VarianceBadge variance={row.variance} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={() => setIsConfirmOpen(false)}
                disabled={isSaving}
                className="px-5 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 border border-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmSaveReport()}
                disabled={isSaving}
                className="px-6 py-2.5 rounded-xl text-xs font-extrabold bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 text-white border border-cyan-300/40 flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isSaving ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري الحفظ...</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="w-4 h-4" />
                    <span>تأكيد وحفظ تقرير الجرد</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
