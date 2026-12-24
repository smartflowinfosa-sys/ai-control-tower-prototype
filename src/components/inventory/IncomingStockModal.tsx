"use client";

import React, { useEffect, useMemo, useState, type CSSProperties } from 'react';
import {
  X,
  PackagePlus,
  Loader2,
  AlertTriangle,
  Info,
  Calculator,
  CheckCircle2,
} from 'lucide-react';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import EnglishDatePicker from '@/components/common/EnglishDatePicker';
import { compareItemCodes, CARTON_SIZES } from '@/constants/inventoryCodes';
import { toEnglishDigits } from '@/lib/telegramLinking';
import type { SupabaseInventoryItem } from '@/lib/supabaseService';

dayjs.extend(utc);
dayjs.extend(timezone);

const SAUDI_TZ = 'Asia/Riyadh';

const englishNumericStyle: CSSProperties = {
  fontFamily:
    'var(--font-inter), system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif',
  fontFeatureSettings: '"locl" 0, "lnum" 1, "tnum" 1',
  fontVariantNumeric: 'lining-nums tabular-nums',
  direction: 'ltr',
};

function fmtNum(val: number): string {
  return toEnglishDigits(Number(val).toLocaleString('en-US'));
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

function sanitizePositiveIntInput(raw: string): string {
  return toEnglishDigits(raw).replace(/[^\d]/g, '');
}

export interface IncomingStockModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: SupabaseInventoryItem[];
  onSuccess: (payload: {
    item_code: string;
    main_stock: number;
    current_stock: number;
    production_stock: number;
    message: string;
  }) => void;
}

export default function IncomingStockModal({
  isOpen,
  onClose,
  items,
  onSuccess,
}: IncomingStockModalProps) {
  const sortedItems = useMemo(
    () =>
      [...items].sort((a, b) => compareItemCodes(a.item_code, b.item_code)),
    [items]
  );

  const todayRiyadh = useMemo(() => dayjs().tz(SAUDI_TZ).format('YYYY-MM-DD'), []);

  const [itemCode, setItemCode] = useState<string>('');
  const [entryDate, setEntryDate] = useState<string>(todayRiyadh);
  const [cartonsInput, setCartonsInput] = useState<string>('');
  const [looseInput, setLooseInput] = useState<string>('0');
  const [supplierName, setSupplierName] = useState<string>('');
  const [referenceNo, setReferenceNo] = useState<string>('');
  const [notes, setNotes] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (isOpen) {
      setItemCode((prev) =>
        prev && sortedItems.some((i) => i.item_code.toUpperCase() === prev)
          ? prev
          : sortedItems[0]?.item_code?.toUpperCase() || 'P1'
      );
      setEntryDate(dayjs().tz(SAUDI_TZ).format('YYYY-MM-DD'));
      setCartonsInput('');
      setLooseInput('0');
      setSupplierName('');
      setReferenceNo('');
      setNotes('');
      setErrorMsg(null);
    }
  }, [isOpen, sortedItems]);

  const selectedItem = useMemo(() => {
    const upper = itemCode.trim().toUpperCase();
    return sortedItems.find((i) => i.item_code.toUpperCase() === upper) || null;
  }, [itemCode, sortedItems]);

  const unitsPerCarton = useMemo(() => {
    if (!selectedItem) return CARTON_SIZES[itemCode.toUpperCase()] || 1;
    const raw = Number(selectedItem.units_per_carton);
    return Number.isFinite(raw) && raw > 0
      ? Math.round(raw)
      : CARTON_SIZES[selectedItem.item_code.toUpperCase()] || 1;
  }, [selectedItem, itemCode]);

  const cartonsNum = useMemo(() => {
    const n = Number(cartonsInput.trim() || '0');
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [cartonsInput]);

  const looseNum = useMemo(() => {
    const n = parseInt(looseInput.trim() || '0', 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
  }, [looseInput]);

  const totalUnitsAdded = useMemo(
    () => Math.round(cartonsNum * unitsPerCarton + looseNum),
    [cartonsNum, unitsPerCarton, looseNum]
  );

  if (!isOpen) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSubmitting) return;

    if (!itemCode.trim()) {
      setErrorMsg('يرجى اختيار الصنف.');
      return;
    }
    if (!entryDate || !/^\d{4}-\d{2}-\d{2}$/.test(entryDate)) {
      setErrorMsg('يرجى تحديد تاريخ الإدخال بشكل صحيح.');
      return;
    }
    if (totalUnitsAdded <= 0) {
      setErrorMsg('يجب إدخال عدد الكراتين أو الحبات الإضافية بحيث يكون الإجمالي أكبر من صفر.');
      return;
    }

    setIsSubmitting(true);
    setErrorMsg(null);

    try {
      const res = await fetch('/api/inventory/stock-entries', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item_code: itemCode.trim().toUpperCase(),
          entry_date: entryDate,
          cartons_count: cartonsNum,
          loose_units: looseNum,
          supplier_name: supplierName.trim() || null,
          reference_no: referenceNo.trim() || null,
          notes: notes.trim() || null,
        }),
      });

      const json = (await res.json().catch(() => null)) as {
        success?: boolean;
        error?: string;
        message?: string;
        main_stock?: number;
        current_stock?: number;
        production_stock?: number;
      } | null;

      if (!res.ok || !json?.success) {
        throw new Error(json?.error || `فشل اعتماد الإدخال (HTTP ${res.status})`);
      }

      onSuccess({
        item_code: itemCode.trim().toUpperCase(),
        main_stock: Number(json.main_stock ?? 0),
        current_stock: Number(json.current_stock ?? 0),
        production_stock: Number(json.production_stock ?? 0),
        message:
          json.message ||
          `تم اعتماد إدخال ${fmtNum(totalUnitsAdded)} وحدة للصنف ${itemCode} وتحديث المستودع الرئيسي بنجاح.`,
      });
      onClose();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'حدث خطأ أثناء حفظ الإدخال.');
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-labelledby="incoming-stock-modal-title"
      dir="rtl"
    >
      <div className="relative w-full max-w-xl bg-[#071916]/95 border border-emerald-400/30 rounded-3xl shadow-[0_24px_80px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.12)] overflow-hidden max-h-[92vh] flex flex-col">
        {/* Header */}
        <div className="px-6 py-5 border-b border-white/15 bg-gradient-to-l from-emerald-500/15 via-teal-500/10 to-transparent flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center text-emerald-300 shadow-[0_0_20px_rgba(16,185,129,0.25)]">
              <PackagePlus className="w-5 h-5" />
            </div>
            <div>
              <h2
                id="incoming-stock-modal-title"
                className="text-lg font-extrabold text-white tracking-tight"
              >
                إدخال مخزون وارد
              </h2>
              <p className="text-xs text-emerald-200/80 font-medium mt-0.5">
                تسجيل استلام شحنة فعلية في السجل الدائم وتحديث المستودع الرئيسي
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={isSubmitting}
            className="p-2 rounded-xl bg-white/5 hover:bg-white/15 border border-white/10 text-white/70 hover:text-white transition-all cursor-pointer disabled:opacity-50"
            aria-label="إغلاق"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto">
          {/* Mandatory Operational Notice */}
          <div className="rounded-2xl bg-emerald-500/10 border border-emerald-400/30 p-3.5 flex items-start gap-3">
            <Info className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            <p className="text-xs font-semibold text-emerald-100 leading-relaxed">
              يُعتمد هذا الإدخال بعد وصول الشحنة وعدّها فعلياً — يُحفظ في السجل الدائم ويزيد المستودع الرئيسي تلقائياً
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-2xl bg-rose-500/15 border border-rose-400/40 p-3.5 flex items-start gap-2.5 text-rose-100 text-xs font-bold">
              <AlertTriangle className="w-4 h-4 text-rose-300 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Row 1: Item Dropdown + Entry Date */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="incoming-item-select"
                className="block text-xs font-bold text-white/90"
              >
                الصنف <span className="text-rose-400">*</span>
              </label>
              <select
                id="incoming-item-select"
                value={itemCode}
                onChange={(e) => setItemCode(e.target.value)}
                disabled={isSubmitting}
                className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-white focus:outline-none focus:ring-2 focus:ring-emerald-400/50 cursor-pointer"
              >
                {sortedItems.map((it) => {
                  const code = it.item_code.toUpperCase();
                  const upc =
                    Number(it.units_per_carton) > 0
                      ? Math.round(Number(it.units_per_carton))
                      : CARTON_SIZES[code] || 1;
                  return (
                    <option
                      key={code}
                      value={code}
                      className="bg-[#071916] text-white"
                    >
                      {code} — {it.item_name_ar} ({fmtNum(upc)} وحدة/كرتون)
                    </option>
                  );
                })}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="incoming-entry-date"
                className="block text-xs font-bold text-white/90"
              >
                تاريخ الإدخال <span className="text-rose-400">*</span>
              </label>
              <EnglishDatePicker
                id="incoming-entry-date"
                value={entryDate}
                onChange={(d) => setEntryDate(d)}
                allowClear={false}
                disabled={isSubmitting}
                className="py-2.5"
              />
            </div>
          </div>

          {/* Row 2: Cartons Count + Loose Units */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="incoming-cartons-input"
                className="block text-xs font-bold text-white/90"
              >
                عدد الكراتين الواصلة فعلياً <span className="text-rose-400">*</span>
              </label>
              <input
                id="incoming-cartons-input"
                type="text"
                inputMode="decimal"
                dir="ltr"
                style={englishNumericStyle}
                value={cartonsInput}
                onChange={(e) => setCartonsInput(sanitizeDecimalInput(e.target.value))}
                disabled={isSubmitting}
                placeholder="0"
                className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold text-white placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
              />
              <p className="text-[11px] text-white/60">
                سعة الكرتون:{' '}
                <span className="font-mono font-bold text-emerald-300" style={englishNumericStyle}>
                  {fmtNum(unitsPerCarton)}
                </span>{' '}
                وحدة
              </p>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="incoming-loose-input"
                className="block text-xs font-bold text-white/90"
              >
                حبات إضافية - اختياري
              </label>
              <input
                id="incoming-loose-input"
                type="text"
                inputMode="numeric"
                dir="ltr"
                style={englishNumericStyle}
                value={looseInput}
                onChange={(e) => setLooseInput(sanitizePositiveIntInput(e.target.value))}
                disabled={isSubmitting}
                placeholder="0"
                className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2.5 text-sm font-mono font-bold text-white placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
              />
              <p className="text-[11px] text-white/60">الافتراضي 0 (تُضاف كحبات مفردة)</p>
            </div>
          </div>

          {/* Live Auto-Calculated Summary Box */}
          <div className="rounded-2xl bg-gradient-to-l from-emerald-500/15 via-teal-500/10 to-black/30 border border-emerald-400/35 p-4 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-bold text-emerald-200">
                <Calculator className="w-4 h-4 text-emerald-300" />
                <span>إجمالي الوحدات المضافة = (الكراتين × سعة الكرتون) + الحبات الإضافية</span>
              </div>
            </div>
            <div className="flex flex-wrap items-baseline justify-between gap-3 pt-1">
              <div
                className="text-xs font-mono text-white/75"
                dir="ltr"
                style={englishNumericStyle}
              >
                ({fmtNum(cartonsNum)} × {fmtNum(unitsPerCarton)}) + {fmtNum(looseNum)}
              </div>
              <div className="flex items-baseline gap-1.5">
                <span
                  className="text-2xl font-extrabold font-mono text-emerald-300 tracking-wide"
                  dir="ltr"
                  style={englishNumericStyle}
                >
                  +{fmtNum(totalUnitsAdded)}
                </span>
                <span className="text-xs font-bold text-emerald-100/80">وحدة</span>
              </div>
            </div>
          </div>

          {/* Row 3: Optional Supplier + Reference */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label
                htmlFor="incoming-supplier-input"
                className="block text-xs font-bold text-white/90"
              >
                المورد (اختياري)
              </label>
              <input
                id="incoming-supplier-input"
                type="text"
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                disabled={isSubmitting}
                placeholder="مثال: الصندوق المناسب"
                className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm text-white placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="incoming-reference-input"
                className="block text-xs font-bold text-white/90"
              >
                رقم الفاتورة / المرجع (اختياري)
              </label>
              <input
                id="incoming-reference-input"
                type="text"
                dir="ltr"
                style={englishNumericStyle}
                value={referenceNo}
                onChange={(e) => setReferenceNo(toEnglishDigits(e.target.value))}
                disabled={isSubmitting}
                placeholder="INV-2026-001 / PO-..."
                className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-mono text-white placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-emerald-400/50"
              />
            </div>
          </div>

          {/* Row 4: Optional Notes */}
          <div className="space-y-1.5">
            <label
              htmlFor="incoming-notes-input"
              className="block text-xs font-bold text-white/90"
            >
              ملاحظات (اختياري)
            </label>
            <textarea
              id="incoming-notes-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              disabled={isSubmitting}
              placeholder="أي تفاصيل إضافية عن الشحنة أو حالة الاستلام..."
              className="w-full bg-black/45 hover:bg-black/55 border border-white/20 rounded-xl px-3.5 py-2 text-xs sm:text-sm text-white placeholder:text-white/35 focus:outline-none focus:ring-2 focus:ring-emerald-400/50 resize-none"
            />
          </div>

          {/* Footer Buttons */}
          <div className="flex items-center justify-end gap-2.5 pt-3 border-t border-white/15">
            <button
              type="button"
              onClick={onClose}
              disabled={isSubmitting}
              className="px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-white/8 hover:bg-white/15 border border-white/20 text-white/80 transition-all cursor-pointer disabled:opacity-50"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={isSubmitting || totalUnitsAdded <= 0}
              className="px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold bg-gradient-to-r from-emerald-600 to-teal-500 hover:from-emerald-500 hover:to-teal-400 text-white border border-emerald-300/40 shadow-[0_0_22px_rgba(16,185,129,0.35)] transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed active:scale-95"
            >
              {isSubmitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>جاري الاعتماد...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="w-4 h-4" />
                  <span>اعتماد الإدخال</span>
                </>
              )}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
