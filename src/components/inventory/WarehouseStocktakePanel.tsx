"use client";

import React, { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useSession } from "next-auth/react";
import {
  ClipboardCheck,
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
  RotateCcw,
} from "lucide-react";
import { isAdminRole } from "@/lib/permissions";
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
  main_stock: number | null;
  production_stock: number | null;
  manual_additions: number | null;
  consumed_in_period: number | null;
  transfers_out: number | null;
  total_expected_stock: number | null;
  current_stock: number | null;
  is_admin_only?: boolean;
}

interface StocktakeHistoryItem {
  id: string;
  session_id: string;
  item_code: string;
  item_name_ar?: string;
  opening_stock: number | null;
  manual_additions: number | null;
  transfers_out: number | null;
  manual_deductions: number | null;
  expected_main_stock: number | null;
  actual_counted_stock: number;
  variance: number | null;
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
  total_expected_stock: number | null;
  actual_counted_stock: number;
  variance: number | null;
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
        className="inline-flex items-center justify-center min-w-[44px] px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-200 font-mono text-xs font-extrabold whitespace-nowrap"
        dir="ltr"
        style={englishNumericStyle}
      >
        0
      </span>
    );
  }
  if (variance < 0) {
    return (
      <span
        className="inline-flex items-center justify-center min-w-[44px] px-2.5 py-1 rounded-lg bg-rose-500/20 border border-rose-400/45 text-rose-200 font-mono text-xs font-extrabold whitespace-nowrap"
        dir="ltr"
        style={englishNumericStyle}
      >
        {fmtNum(variance)}
      </span>
    );
  }
  return (
    <span
      className="inline-flex items-center justify-center min-w-[44px] px-2.5 py-1 rounded-lg bg-amber-500/20 border border-amber-400/45 text-amber-200 font-mono text-xs font-extrabold whitespace-nowrap"
      dir="ltr"
      style={englishNumericStyle}
    >
      +{fmtNum(variance)}
    </span>
  );
}

interface StaffOptionItem {
  value: string;
  label: string;
}

function normalizeArToken(str: string): string {
  return str.trim().toLowerCase().replace(/[أإآ]/g, "ا");
}

function buildStaffOptionsAndDefault(
  rawUsers: Array<{
    id?: string;
    username?: string;
    name_ar?: string | null;
    name_en?: string | null;
  }>
): { options: StaffOptionItem[]; defaultValue: string } {
  const seen = new Set<string>();
  const options: StaffOptionItem[] = [];
  let matchedAymanValue: string | null = null;

  for (const u of rawUsers) {
    const username = String(u.username || "").trim();
    const rawDisplay = String(u.name_ar || u.name_en || username).trim();
    if (!rawDisplay) continue;

    const isAyman =
      normalizeArToken(rawDisplay).includes("ايمن") ||
      username.toLowerCase() === "ayman";

    const cleanLabel = isAyman ? "أيمن" : rawDisplay;
    const key = normalizeArToken(cleanLabel);
    if (seen.has(key)) continue;
    seen.add(key);

    if (isAyman) {
      matchedAymanValue = cleanLabel;
      options.unshift({ value: cleanLabel, label: cleanLabel });
    } else {
      options.push({ value: cleanLabel, label: cleanLabel });
    }
  }

  if (!matchedAymanValue) {
    options.unshift({ value: "أيمن", label: "أيمن" });
    matchedAymanValue = "أيمن";
  }

  return { options, defaultValue: matchedAymanValue };
}

export default function WarehouseStocktakePanel({
  onToast,
  onVisibilityChanged,
}: {
  onToast?: (message: string) => void;
  onVisibilityChanged?: () => void;
}) {
  const { data: session } = useSession();
  const [serverIsAdmin, setServerIsAdmin] = useState<boolean | null>(null);
  const sessionIsAdmin = isAdminRole(
    (session?.user as { role?: string } | undefined)?.role
  );
  const isAdmin = serverIsAdmin !== null ? serverIsAdmin : sessionIsAdmin;

  const [subTab, setSubTab] = useState<"current" | "history">("current");
  const [fromDate, setFromDate] = useState<string>("");
  const [toDate, setToDate] = useState<string>("");
  const [periodStartIso, setPeriodStartIso] = useState<string>("");
  const [periodEndIso, setPeriodEndIso] = useState<string>("");

  const [bookItems, setBookItems] = useState<StocktakeBookItem[]>([]);
  const [historySessions, setHistorySessions] = useState<StocktakeHistorySession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [staffOptions, setStaffOptions] = useState<StaffOptionItem[]>([
    { value: "أيمن", label: "أيمن" },
  ]);
  const [selectedPerformer, setSelectedPerformer] = useState<string>("أيمن");

  const [countInputs, setCountInputs] = useState<Record<string, CountEntry>>({});
  const [notes, setNotes] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const [isConfirmOpen, setIsConfirmOpen] = useState<boolean>(false);
  const [pendingRows, setPendingRows] = useState<PendingStocktakeRow[]>([]);
  const [isResetConfirmOpen, setIsResetConfirmOpen] = useState<boolean>(false);
  const [isResettingPeriod, setIsResettingPeriod] = useState<boolean>(false);
  const [activatingCode, setActivatingCode] = useState<string | null>(null);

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

        if (typeof json.is_admin === "boolean") {
          setServerIsAdmin(json.is_admin);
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

        if (Array.isArray(json.staffUsers)) {
          const { options, defaultValue } = buildStaffOptionsAndDefault(json.staffUsers);
          setStaffOptions(options);
          setSelectedPerformer((prev) =>
            prev && options.some((o) => o.value === prev) ? prev : defaultValue
          );
        }

        if (json.period_start) setPeriodStartIso(String(json.period_start));
        if (json.period_end) setPeriodEndIso(String(json.period_end));
        if (json.from_date && !customFrom) setFromDate(toEnglishDigits(String(json.from_date)));
        if (json.to_date && !customTo) setToDate(toEnglishDigits(String(json.to_date)));
      } catch (err: unknown) {
        setErrorMsg(err instanceof Error ? err.message : "تعذر تحميل بيانات الجرد.");
      } finally {
        setIsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    void loadStocktakeData();
  }, [loadStocktakeData]);

  const handleConfirmResetPeriod = async () => {
    setIsResettingPeriod(true);
    setErrorMsg(null);
    setSuccessBanner(null);

    try {
      const res = await fetch("/api/inventory/stocktake", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "reset_period" }),
      });

      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP error ${res.status}`);
      }

      setIsResetConfirmOpen(false);
      setSuccessBanner(
        json.message || "تم تصفير حركة الفترة بنجاح (+0 إدخال / -0 استهلاك)."
      );
      await loadStocktakeData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر تصفير حركة الفترة.");
    } finally {
      setIsResettingPeriod(false);
    }
  };

  const handleActivateItem = async (itemCode: string, itemNameAr: string) => {
    if (!isAdmin) return;
    const codeUpper = itemCode.trim().toUpperCase();
    setActivatingCode(codeUpper);
    setErrorMsg(null);
    setSuccessBanner(null);

    try {
      const res = await fetch("/api/inventory/visibility", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ item_code: codeUpper, is_admin_only: false }),
      });
      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        message?: string;
      } | null;

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `HTTP error ${res.status}`);
      }

      setBookItems((prev) =>
        prev.map((it) =>
          it.item_code.toUpperCase() === codeUpper ? { ...it, is_admin_only: false } : it
        )
      );
      const msg =
        json.message || `تم تفعيل وإظهار الصنف (${itemNameAr}) للفريق ودورة الاستهلاك بنجاح.`;
      setSuccessBanner(msg);
      if (onToast) onToast(msg);
      if (onVisibilityChanged) onVisibilityChanged();
      await loadStocktakeData();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : "تعذر تفعيل وإظهار الصنف.");
    } finally {
      setActivatingCode(null);
    }
  };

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

    for (const item of bookItems) {
      const entry = countInputs[item.item_code];
      if (!entry || (entry.cartons === "" && entry.loosePieces === "")) continue;

      countedCount += 1;
      if (!isAdmin || item.total_expected_stock === null) continue;

      const cartons = entry.cartons !== "" ? Number(entry.cartons) : 0;
      const loose = entry.loosePieces !== "" ? Number(entry.loosePieces) : 0;
      const actual = cartons * item.units_per_carton + loose;
      const variance = actual - item.total_expected_stock;

      if (variance === 0) {
        exactCount += 1;
      } else if (variance < 0) {
        shortageCount += 1;
      } else {
        surplusCount += 1;
      }
    }

    return {
      countedCount,
      exactCount,
      shortageCount,
      surplusCount,
    };
  }, [bookItems, countInputs, isAdmin]);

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
      const expectedTotal = isAdmin ? item.total_expected_stock : null;
      const variance = expectedTotal !== null ? actual - expectedTotal : null;

      counted.push({
        item_code: item.item_code,
        item_name_ar: item.item_name_ar,
        units_per_carton: item.units_per_carton,
        cartons,
        loose_pieces: loose,
        total_expected_stock: expectedTotal,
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
          period_start: periodStartIso || fromDate,
          period_end: periodEndIso || toDate,
          performed_by: selectedPerformer || "أيمن",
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
          <div className="flex items-center gap-3">
            <div className="p-2.5 rounded-2xl bg-cyan-500/15 border border-cyan-400/35 text-cyan-300 shrink-0">
              <ClipboardCheck className="w-6 h-6" />
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
              جرد المستودع الرئيسي
            </h2>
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
            {/* Clean Compact Live Counter Summary Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl bg-white/[0.03] border border-white/10 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-3 py-1.5 rounded-xl bg-white/[0.05] border border-white/15 text-xs font-bold text-slate-200">
                  تم جرد:{" "}
                  <strong className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                    {fmtNum(liveSummary.countedCount)}/{fmtNum(bookItems.length)}
                  </strong>
                </span>
                {isAdmin && (
                  <>
                    <span
                      className="inline-flex items-center justify-center min-w-[42px] px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-400/35 text-xs font-mono font-extrabold text-emerald-200"
                      dir="ltr"
                      style={englishNumericStyle}
                    >
                      {fmtNum(liveSummary.exactCount)}
                    </span>
                    <span
                      className="inline-flex items-center justify-center min-w-[42px] px-3 py-1.5 rounded-xl bg-rose-500/20 border border-rose-400/40 text-xs font-mono font-extrabold text-rose-200"
                      dir="ltr"
                      style={englishNumericStyle}
                    >
                      -{fmtNum(liveSummary.shortageCount)}
                    </span>
                    <span
                      className="inline-flex items-center justify-center min-w-[42px] px-3 py-1.5 rounded-xl bg-amber-500/20 border border-amber-400/40 text-xs font-mono font-extrabold text-amber-200"
                      dir="ltr"
                      style={englishNumericStyle}
                    >
                      +{fmtNum(liveSummary.surplusCount)}
                    </span>
                  </>
                )}
              </div>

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

            {isLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-300">
                <Loader2 className="w-7 h-7 animate-spin text-cyan-300" />
                <span className="text-sm font-bold">جاري تحميل أصناف المستودع الرئيسي...</span>
              </div>
            ) : (
              <form onSubmit={handlePrepareSave} className="space-y-5">
                <div className="overflow-x-auto rounded-2xl border border-white/15 bg-black/30">
                  <table className="w-full text-center border-collapse">
                    <thead>
                      <tr className="bg-white/[0.05] border-b border-white/15 text-slate-200 text-xs font-extrabold">
                        <th className="py-3.5 px-4 text-right whitespace-nowrap">الصنف</th>
                        {isAdmin && (
                          <>
                            <th className="py-3.5 px-3 whitespace-nowrap">المستودع الرئيسي</th>
                            <th className="py-3.5 px-3 whitespace-nowrap">مخزون الإنتاج</th>
                            <th className="py-3.5 px-3 whitespace-nowrap">حركة الفترة</th>
                            <th className="py-3.5 px-3 whitespace-nowrap text-white">إجمالي المخزون</th>
                          </>
                        )}
                        <th className="py-3.5 px-4 whitespace-nowrap min-w-[230px]">الجرد الفعلي (كراتين + حبات)</th>
                        {isAdmin && (
                          <th className="py-3.5 px-3 whitespace-nowrap">الفرق</th>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10 text-xs sm:text-sm">
                      {bookItems.map((item) => {
                        const entry = countInputs[item.item_code] || { cartons: "", loosePieces: "" };
                        const hasCount = entry.cartons !== "" || entry.loosePieces !== "";
                        const cartonsNum = entry.cartons !== "" ? Number(entry.cartons) : 0;
                        const looseNum = entry.loosePieces !== "" ? Number(entry.loosePieces) : 0;
                        const actualCounted = Math.round(cartonsNum * item.units_per_carton + looseNum);
                        const mainStock = item.main_stock ?? 0;
                        const prodStock = item.production_stock ?? 0;
                        const totalExpected =
                          item.total_expected_stock !== null && item.total_expected_stock !== undefined
                            ? item.total_expected_stock
                            : mainStock + prodStock;
                        const variance =
                          item.total_expected_stock !== null
                            ? actualCounted - item.total_expected_stock
                            : 0;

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
                                  <div className="flex flex-wrap items-center gap-1.5 font-bold text-white leading-snug">
                                    <span>{item.item_name_ar}</span>
                                    {isAdmin && item.is_admin_only === true && (
                                      <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 border border-amber-400/35 text-amber-200 whitespace-nowrap">
                                        قيد التجهيز (مخفي عن الفريق)
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-2">
                                    <span className="inline-flex items-center gap-1.5">
                                      <span>سعة الكرتون:</span>
                                      <span className="font-mono font-semibold text-slate-200" dir="ltr" style={englishNumericStyle}>
                                        {fmtNum(item.units_per_carton)}
                                      </span>
                                    </span>
                                    {isAdmin && item.is_admin_only === true && (
                                      <button
                                        type="button"
                                        disabled={activatingCode === item.item_code}
                                        onClick={() => void handleActivateItem(item.item_code, item.item_name_ar)}
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[10px] font-bold bg-emerald-500/20 hover:bg-emerald-500/35 border border-emerald-400/40 text-emerald-200 transition-all cursor-pointer disabled:opacity-50"
                                      >
                                        {activatingCode === item.item_code ? (
                                          <Loader2 className="w-3 h-3 animate-spin" />
                                        ) : null}
                                        <span>تفعيل وإظهار</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </div>
                            </td>

                            {isAdmin && (
                              <>
                                {/* 2. المستودع الرئيسي */}
                                <td className="py-3.5 px-3 font-mono font-bold text-slate-100" dir="ltr" style={englishNumericStyle}>
                                  {fmtNum(mainStock)}
                                </td>

                                {/* 3. مخزون الإنتاج */}
                                <td className="py-3.5 px-3">
                                  <span
                                    className={`inline-block px-2.5 py-1 rounded-xl border font-mono text-xs font-extrabold ${
                                      prodStock < 0
                                        ? "bg-rose-500/15 border-rose-400/35 text-rose-200"
                                        : "bg-cyan-500/12 border-cyan-400/30 text-cyan-200"
                                    }`}
                                    dir="ltr"
                                    style={englishNumericStyle}
                                  >
                                    {fmtNum(prodStock)}
                                  </span>
                                </td>

                                {/* 4. حركة الفترة (Compact Two-Line Stack) */}
                                <td className="py-3 px-3">
                                  <div className="flex flex-col items-center gap-0.5 text-[11px] font-bold">
                                    <span className="text-emerald-300 whitespace-nowrap">
                                      <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                                        +{fmtNum(item.manual_additions ?? 0)}
                                      </span>{" "}
                                      إدخال
                                    </span>
                                    <span className="text-amber-200/90 whitespace-nowrap">
                                      <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                                        -{fmtNum(item.consumed_in_period ?? 0)}
                                      </span>{" "}
                                      استهلاك
                                    </span>
                                  </div>
                                </td>

                                {/* 5. إجمالي المخزون (main_stock + production_stock) */}
                                <td className="py-3.5 px-3">
                                  <span
                                    className="inline-block px-3.5 py-1.5 rounded-xl bg-white/[0.08] border border-white/25 font-mono font-black text-white shadow-sm"
                                    dir="ltr"
                                    style={englishNumericStyle}
                                  >
                                    {fmtNum(totalExpected)}
                                  </span>
                                </td>
                              </>
                            )}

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
                                      كراتين (x{fmtNum(item.units_per_carton)})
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

                            {/* 9. الفرق (Color-Only Number, Admin Only) */}
                            {isAdmin && (
                              <td className="py-3.5 px-3">
                                {hasCount ? (
                                  <VarianceBadge variance={variance} />
                                ) : (
                                  <span className="text-xs text-slate-500 font-semibold">—</span>
                                )}
                              </td>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Bottom Footer Bar: Period Dates + Performer (Default: أيمن) + Notes + Save Button */}
                <div className="pt-4 border-t border-white/10 space-y-3.5">
                  {/* Row 1: Period Controls + القائم بالجرد */}
                  <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-white/[0.03] border border-white/10 p-3.5">
                    <div className="flex flex-wrap items-center gap-3">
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
                          className="px-3 py-2 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/50 text-xs font-mono text-white outline-none"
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
                          className="px-3 py-2 rounded-xl bg-black/45 border border-white/15 focus:border-cyan-400/50 text-xs font-mono text-white outline-none"
                        />
                      </div>

                      <button
                        type="button"
                        onClick={() => void loadStocktakeData(fromDate, toDate)}
                        disabled={isLoading || isResettingPeriod}
                        className="px-3.5 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.14] border border-white/15 text-xs font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-cyan-300 ${isLoading ? "animate-spin" : ""}`}
                        />
                        <span>تحديث الفترة</span>
                      </button>

                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setIsResetConfirmOpen(true)}
                          disabled={isLoading || isResettingPeriod || isSaving}
                          className="px-3.5 py-2 rounded-xl bg-amber-500/12 hover:bg-amber-500/22 border border-amber-400/30 text-xs font-bold text-amber-200 flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition-colors"
                        >
                          <RotateCcw
                            className={`w-3.5 h-3.5 text-amber-300 ${
                              isResettingPeriod ? "animate-spin" : ""
                            }`}
                          />
                          <span>تصفير حركة الفترة</span>
                        </button>
                      )}
                    </div>

                    {/* Performer Select (Default: أيمن) */}
                    <div className="flex items-center gap-2">
                      <label
                        htmlFor="stocktake-performer-select"
                        className="text-xs font-bold text-slate-300 flex items-center gap-1.5 shrink-0"
                      >
                        <User className="w-3.5 h-3.5 text-cyan-300 shrink-0" />
                        <span>القائم بالجرد:</span>
                      </label>
                      <select
                        id="stocktake-performer-select"
                        value={selectedPerformer}
                        onChange={(e) => setSelectedPerformer(e.target.value)}
                        disabled={isSaving}
                        className="min-w-[155px] px-3 py-2 rounded-xl bg-[#0d1a24] border border-white/20 focus:border-cyan-400/60 text-xs sm:text-sm font-extrabold text-white outline-none cursor-pointer"
                      >
                        {staffOptions.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Row 2: Notes + Save Button */}
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
                    <input
                      type="text"
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      disabled={isSaving}
                      placeholder="ملاحظات الجرد (اختياري)..."
                      aria-label="ملاحظات الجرد"
                      className="flex-1 bg-black/40 border border-white/15 focus:border-cyan-400/50 rounded-xl px-4 py-3 text-xs sm:text-sm text-white placeholder:text-slate-400 outline-none"
                    />

                    <button
                      type="submit"
                      disabled={isSaving}
                      className="px-7 py-3 rounded-xl bg-gradient-to-r from-cyan-600 to-emerald-500 hover:from-cyan-500 hover:to-emerald-400 text-white font-extrabold text-sm shadow-[0_0_22px_rgba(34,211,238,0.28)] border border-cyan-300/40 flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed shrink-0"
                    >
                      {isSaving ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          <span>جاري الحفظ...</span>
                        </>
                      ) : (
                        <>
                          <Save className="w-4 h-4" />
                          <span>حفظ الجرد</span>
                        </>
                      )}
                    </button>
                  </div>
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
            <div className="flex items-center justify-end gap-3">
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
                    const shortages = sess.items.filter(
                      (it) => it.variance !== null && it.variance < 0
                    ).length;
                    const surpluses = sess.items.filter(
                      (it) => it.variance !== null && it.variance > 0
                    ).length;
                    const exacts = sess.items.filter(
                      (it) => it.variance !== null && it.variance === 0
                    ).length;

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
                            القائم بالجرد: <strong className="text-white">{sess.performed_by}</strong>
                          </span>
                          <span className="font-mono text-white" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(sess.items.length)} أصناف
                          </span>
                        </div>

                        {isAdmin && (
                          <div
                            className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono font-bold"
                            dir="ltr"
                            style={englishNumericStyle}
                          >
                            <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-400/30 text-emerald-200">
                              {fmtNum(exacts)}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-rose-500/20 border border-rose-400/35 text-rose-200">
                              -{fmtNum(shortages)}
                            </span>
                            <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/35 text-amber-200">
                              +{fmtNum(surpluses)}
                            </span>
                          </div>
                        )}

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
                              {isAdmin && (
                                <>
                                  <th className="py-3 px-2">المستودع الرئيسي</th>
                                  <th className="py-3 px-2">حركة الفترة</th>
                                  <th className="py-3 px-2">إجمالي المخزون</th>
                                </>
                              )}
                              <th className="py-3 px-2">الجرد الفعلي</th>
                              {isAdmin && <th className="py-3 px-3">الفرق</th>}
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
                                {isAdmin && (
                                  <>
                                    <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                                      {fmtNum(row.opening_stock ?? 0)}
                                    </td>
                                    <td className="py-2.5 px-2">
                                      <div className="flex flex-col items-center gap-0.5 text-[10px] font-bold">
                                        <span className="text-emerald-300 whitespace-nowrap">
                                          <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                                            +{fmtNum(row.manual_additions ?? 0)}
                                          </span>{" "}
                                          إدخال
                                        </span>
                                        <span className="text-amber-200/90 whitespace-nowrap">
                                          <span className="font-mono" dir="ltr" style={englishNumericStyle}>
                                            -{fmtNum(row.manual_deductions ?? 0)}
                                          </span>{" "}
                                          استهلاك
                                        </span>
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-2 font-mono font-bold text-white" dir="ltr" style={englishNumericStyle}>
                                      {fmtNum(row.expected_main_stock ?? 0)}
                                    </td>
                                  </>
                                )}
                                <td className="py-2.5 px-2 font-mono font-extrabold text-cyan-200" dir="ltr" style={englishNumericStyle}>
                                  {fmtNum(row.actual_counted_stock)}
                                </td>
                                {isAdmin && (
                                  <td className="py-2.5 px-3">
                                    {row.variance !== null ? (
                                      <VarianceBadge variance={row.variance} />
                                    ) : (
                                      <span className="text-slate-500">—</span>
                                    )}
                                  </td>
                                )}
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
                  <ClipboardCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-lg font-extrabold text-white">تأكيد حفظ الجرد</h3>
                  <p className="text-xs text-slate-300 mt-0.5">
                    القائم بالجرد: <strong className="text-white">{selectedPerformer || "أيمن"}</strong>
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
                    {isAdmin ? (
                      <>
                        <th className="py-2.5 px-2">إجمالي المخزون</th>
                        <th className="py-2.5 px-2">الجرد الفعلي</th>
                        <th className="py-2.5 px-3">الفرق</th>
                      </>
                    ) : (
                      <>
                        <th className="py-2.5 px-2">الكراتين</th>
                        <th className="py-2.5 px-2">الحبات</th>
                        <th className="py-2.5 px-3">الجرد الفعلي</th>
                      </>
                    )}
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
                      {isAdmin ? (
                        <>
                          <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(row.total_expected_stock ?? 0)}
                          </td>
                          <td className="py-2.5 px-2 font-mono font-extrabold text-white" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(row.actual_counted_stock)}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.variance !== null ? (
                              <VarianceBadge variance={row.variance} />
                            ) : (
                              <span className="text-slate-500">—</span>
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(row.cartons)}
                          </td>
                          <td className="py-2.5 px-2 font-mono text-slate-200" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(row.loose_pieces)}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-extrabold text-cyan-200" dir="ltr" style={englishNumericStyle}>
                            {fmtNum(row.actual_counted_stock)}
                          </td>
                        </>
                      )}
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

      {/* ====================================================================
          PERIOD RESET CONFIRMATION MODAL (ADMIN ONLY)
         ==================================================================== */}
      {isAdmin && isResetConfirmOpen && (
        <div
          className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md"
          dir="rtl"
          onClick={() => {
            if (!isResettingPeriod) setIsResetConfirmOpen(false);
          }}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-white/20 bg-slate-900/95 backdrop-blur-2xl shadow-2xl p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center shrink-0">
                  <RotateCcw className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">تصفير حركة الفترة</h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    بدء فترة احتساب جديدة للإدخالات والاستهلاك قبل الجرد
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                disabled={isResettingPeriod}
                className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-slate-300 cursor-pointer disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="rounded-xl bg-amber-500/10 border border-amber-400/25 px-4 py-3 text-xs text-amber-100/95 leading-relaxed">
              سيتم ضبط نقطة بداية جديدة لحركة الفترة من هذه اللحظة بحيث تبدأ الإدخالات اليدوية بـ{" "}
              <span className="font-mono font-extrabold text-emerald-300" dir="ltr" style={englishNumericStyle}>
                +0
              </span>{" "}
              والاستهلاك بـ{" "}
              <span className="font-mono font-extrabold text-cyan-300" dir="ltr" style={englishNumericStyle}>
                -0
              </span>{" "}
              دون أي تعديل على أرصدة المخزون الحالية.
            </div>

            <div className="flex items-center justify-end gap-3 pt-2 border-t border-white/15">
              <button
                type="button"
                onClick={() => setIsResetConfirmOpen(false)}
                disabled={isResettingPeriod}
                className="px-4 py-2.5 rounded-xl text-xs font-bold bg-white/10 hover:bg-white/15 border border-white/20 text-slate-200 cursor-pointer disabled:opacity-50"
              >
                إلغاء
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmResetPeriod()}
                disabled={isResettingPeriod}
                className="px-5 py-2.5 rounded-xl text-xs font-extrabold bg-gradient-to-r from-amber-500 to-orange-500 hover:from-amber-400 hover:to-orange-400 text-slate-950 border border-amber-300/50 flex items-center gap-2 cursor-pointer disabled:opacity-50"
              >
                {isResettingPeriod ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري التصفير...</span>
                  </>
                ) : (
                  <>
                    <RotateCcw className="w-4 h-4" />
                    <span>تأكيد تصفير الحركة</span>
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
