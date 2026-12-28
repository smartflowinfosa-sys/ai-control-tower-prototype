"use client";

import React, { useState } from "react";
import {
  Repeat,
  Search,
  Filter,
  ChevronRight,
  ChevronLeft,
  Radio,
  Inbox,
  X,
  RotateCcw,
} from "lucide-react";
import GlassSelect from "@/components/common/GlassSelect";
import EnglishDatePicker from "@/components/common/EnglishDatePicker";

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
  { value: "25", label: "25" },
  { value: "50", label: "50" },
  { value: "100", label: "100" },
];

const STATUS_FILTER_OPTIONS = [
  { value: "all", label: "جميع الحالات" },
  { value: "active", label: "نشط" },
  { value: "frozen", label: "مجمد" },
  { value: "expired", label: "منتهي" },
  { value: "cancelled", label: "ملغي" },
];

const PACKAGE_FILTER_OPTIONS = [
  { value: "all", label: "جميع الباقات" },
];

const glassCardClass =
  "bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl transition-all duration-200";

export default function TechrarSubscriptionsClient() {
  const [searchQuery, setSearchQuery] = useState("");
  const [itemsPerPage, setItemsPerPage] = useState("50");
  const [isFilterOpen, setIsFilterOpen] = useState(false);

  // Filter panel placeholders
  const [statusFilter, setStatusFilter] = useState("all");
  const [packageFilter, setPackageFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const hasActiveFilters =
    statusFilter !== "all" || packageFilter !== "all" || Boolean(dateFrom) || Boolean(dateTo);

  const resetFilters = () => {
    setStatusFilter("all");
    setPackageFilter("all");
    setDateFrom("");
    setDateTo("");
  };

  return (
    <div className="space-y-6 pb-10" dir="rtl">
      {/* Page Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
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

        <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-500/10 border border-sky-400/30 text-sky-100 text-xs font-bold self-start md:self-auto">
          <Radio className="w-3.5 h-3.5 text-sky-300 shrink-0" />
          <span>جاهز للربط مع تكرار API</span>
        </div>
      </div>

      {/* Top Controls Bar */}
      <div className={`${glassCardClass} p-4 space-y-4`}>
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          {/* Search Input + Filter Button */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-white/50 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="البحث باسم الباقة، أو اسم العميل، أو رقم العميل، أو رقم الاشتراك"
                className="w-full bg-black/40 hover:bg-black/50 focus:bg-black/55 border border-white/20 focus:border-emerald-400/60 rounded-xl pr-10 pl-9 py-2.5 text-xs sm:text-sm text-white placeholder:text-white/45 outline-none transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label="مسح البحث"
                  className="absolute left-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-white/50 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={() => setIsFilterOpen((prev) => !prev)}
              aria-expanded={isFilterOpen}
              className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-extrabold transition-all cursor-pointer shrink-0 ${
                isFilterOpen || hasActiveFilters
                  ? "bg-emerald-500/25 border-emerald-400/45 text-emerald-100"
                  : "bg-white/[0.06] hover:bg-white/[0.12] border-white/20 text-white"
              }`}
            >
              <Filter className="w-4 h-4 shrink-0" />
              <span>تصفية</span>
              {hasActiveFilters && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              )}
            </button>
          </div>

          {/* Items Per Page & Pagination Controls (English 0-9 numerals) */}
          <div className="flex flex-wrap items-center justify-between sm:justify-end gap-3 pt-2 xl:pt-0 border-t xl:border-t-0 border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-xs font-bold text-white/70 whitespace-nowrap" dir="ltr" lang="en">
                Items per page:
              </span>
              <div className="w-20" dir="ltr">
                <GlassSelect
                  value={itemsPerPage}
                  onChange={(e) => setItemsPerPage(e.target.value)}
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
                0 of 0
              </span>

              <div className="flex items-center gap-1" dir="ltr">
                <button
                  type="button"
                  disabled
                  aria-label="Previous page"
                  className="p-1.5 rounded-lg bg-white/[0.04] border border-white/15 text-white/35 cursor-not-allowed"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled
                  aria-label="Next page"
                  className="p-1.5 rounded-lg bg-white/[0.04] border border-white/15 text-white/35 cursor-not-allowed"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Lightweight Filter Panel Placeholder */}
        {isFilterOpen && (
          <div className="pt-4 border-t border-white/15 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3.5 items-end">
            <div className="lg:col-span-3 space-y-1.5">
              <label className="text-xs font-bold text-white/75 block">الحالة</label>
              <GlassSelect
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                options={STATUS_FILTER_OPTIONS}
                ariaLabel="الحالة"
                className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
              />
            </div>

            <div className="lg:col-span-3 space-y-1.5">
              <label className="text-xs font-bold text-white/75 block">الباقة</label>
              <GlassSelect
                value={packageFilter}
                onChange={(e) => setPackageFilter(e.target.value)}
                options={PACKAGE_FILTER_OPTIONS}
                ariaLabel="الباقة"
                className="w-full bg-black/40 hover:bg-black/50 border border-white/20 rounded-xl px-3 py-2 text-xs font-bold text-white"
              />
            </div>

            <div className="lg:col-span-4 space-y-1.5">
              <label className="text-xs font-bold text-white/75 block">التاريخ</label>
              <div className="grid grid-cols-2 gap-2">
                <EnglishDatePicker
                  value={dateFrom}
                  onChange={setDateFrom}
                  placeholder="من dd/mm/yyyy"
                  max={dateTo || undefined}
                />
                <EnglishDatePicker
                  value={dateTo}
                  onChange={setDateTo}
                  placeholder="إلى dd/mm/yyyy"
                  min={dateFrom || undefined}
                />
              </div>
            </div>

            <div className="lg:col-span-2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setIsFilterOpen(false)}
                className="flex-1 px-3 py-2 rounded-xl bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/45 text-emerald-100 text-xs font-extrabold transition-colors cursor-pointer"
              >
                تطبيق
              </button>
              <button
                type="button"
                onClick={resetFilters}
                title="إعادة تعيين الفلاتر"
                aria-label="إعادة تعيين الفلاتر"
                className="p-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/20 text-white/75 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Horizontally Scrollable Data Table (18 Techrar Columns in RTL Order) */}
      <div className={`${glassCardClass} overflow-hidden`}>
        <div className="overflow-x-auto glass-scrollbar">
          <table className="w-full min-w-[1850px] text-right border-collapse">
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
              <tr>
                <td colSpan={SUBSCRIPTION_COLUMNS.length} className="px-6 py-20 text-center">
                  <div className="flex flex-col items-center justify-center gap-3 max-w-md mx-auto">
                    <div className="w-14 h-14 rounded-2xl bg-white/[0.05] border border-white/15 flex items-center justify-center text-white/45">
                      <Inbox className="w-7 h-7" />
                    </div>
                    <p className="text-sm sm:text-base font-extrabold text-white/90">
                      لا توجد اشتراكات مسحوبة بعد — جاهز للربط مع تكرار API
                    </p>
                    <p className="text-xs text-white/55 font-medium">
                      ستظهر جميع بيانات الاشتراكات الـ{" "}
                      <span className="font-mono text-white/80" dir="ltr" lang="en">
                        18
                      </span>{" "}
                      عموداً تلقائياً فور تفعيل الربط الحي مع تكرار.
                    </p>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
