"use client";

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Calendar,
  MapPin,
  Building2,
  CheckCircle2,
  Truck,
  Clock,
  Filter,
  FileSpreadsheet,
  FileText,
  RotateCcw,
  Sparkles,
  Database,
  ArrowRightLeft,
  Package,
  Boxes,
  Layers,
  Search,
  PackageX,
  TrendingUp,
  SlidersHorizontal,
  Info,
  ChevronLeft,
  ChevronRight,
  PackageCheck,
  Loader2
} from 'lucide-react';
import { TECHRAR_CITIES, resolveTechrarCityIdsInput } from '@/constants/techrarCities';
import Link from 'next/link';
import GlassSelect from '@/components/common/GlassSelect';
import TikrarSmartReaderModal from '@/components/production/TikrarSmartReaderModal';
import {
  PACKAGING_PRODUCTS,
  PACKAGING_MAPPING,
  QuantityMealRow
} from '@/constants/packagingMap';

export default function QuantityClient() {
  const todayIso = () => new Date().toISOString().split('T')[0];

  // Main Filter States (Default to today's live date)
  const [dateFrom, setDateFrom] = useState<string>(() => todayIso());
  const [dateTo, setDateTo] = useState<string>(() => todayIso());
  const [city, setCity] = useState('ALL');
  const [branch, setBranch] = useState('الكل');
  const [status, setStatus] = useState('الكل');
  const [serviceType, setServiceType] = useState('الكل');
  const [deliveryWindow, setDeliveryWindow] = useState('الكل');

  // Packaging Product BOM Filter State
  const [selectedPackaging, setSelectedPackaging] = useState<string>('none');

  // Search Query State
  const [searchQuery, setSearchQuery] = useState('');

  // Live Techrar BOQ aggregated meal rows
  const [items, setItems] = useState<QuantityMealRow[]>([]);
  const [isLoadingData, setIsLoadingData] = useState<boolean>(true);
  const [dataSource, setDataSource] = useState<'techrar_live_merged' | 'techrar_live' | 'techrar_api' | 'supabase_cache' | 'supabase_fallback'>('techrar_live_merged');

  // Toggle Switches State
  const [groupByPackage, setGroupByPackage] = useState(false);
  const [groupBySku, setGroupBySku] = useState(false);
  const [showCategory, setShowCategory] = useState(true);
  const [groupByReference, setGroupByReference] = useState(false);
  const [groupBySize, setGroupBySize] = useState(false);

  // Filter feedback & Export State
  const [isFiltering, setIsFiltering] = useState(false);
  const [isFiltered, setIsFiltered] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isTikrarModalOpen, setIsTikrarModalOpen] = useState(false);

  // Pagination State
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(15);
  const requestIdRef = useRef(0);
  const inFlightFilterRef = useRef(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback((msg: string, durationMs = 4200) => {
    if (toastTimerRef.current) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, durationMs);
  }, []);

  /**
   * Fetches BOQ records LIVE via internal /api/operations/quantity dynamically based on
   * `from_date`, `to_date`, and `status`:
   * Strictly read-only UI fetch (no inventory deductions).
   */
  const fetchLiveTechrarBoq = useCallback(
    async (
      fromDateStr: string,
      toDateStr: string,
      statusStr: string,
      cityStr = 'ALL'
    ): Promise<boolean> => {
      const activeFrom = fromDateStr || todayIso();
      const activeTo = toDateStr || activeFrom;
      const activeStatus =
        statusStr !== undefined && statusStr !== null && statusStr !== ''
          ? statusStr
          : 'الكل';
      const activeCity =
        cityStr !== undefined && cityStr !== null && cityStr !== ''
          ? cityStr
          : 'ALL';
      const resolvedCityIds = resolveTechrarCityIdsInput({ city: activeCity });
      const reqId = ++requestIdRef.current;

      setIsLoadingData(true);
      try {
        const response = await fetch('/api/operations/quantity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          body: JSON.stringify({
            from_date: activeFrom,
            to_date: activeTo,
            status: activeStatus,
            city: activeCity,
            cities_ids: resolvedCityIds,
          }),
        });

        if (!response.ok) {
          throw new Error('Failed to fetch live data');
        }

        const liveData = await response.json();

        if (reqId !== requestIdRef.current) {
          return false;
        }

        // Set the table data state with liveData
        const tableRows = Array.isArray(liveData?.items)
          ? liveData.items
          : Array.isArray(liveData)
          ? liveData
          : [];

        setItems(tableRows);
        if (liveData?.source) {
          setDataSource(liveData.source);
        }

        return true;
      } catch (err) {
        if (reqId !== requestIdRef.current) {
          return false;
        }
        console.error('[QuantityClient] Error fetching live data:', err);
        setItems([]);
        return false;
      } finally {
        if (reqId === requestIdRef.current) {
          setIsLoadingData(false);
        }
      }
    },
    []
  );

  // Initial mount fetch with AbortController so React StrictMode never fires duplicate POSTs
  useEffect(() => {
    const controller = new AbortController();

    const loadInitialData = async () => {
      try {
        const response = await fetch('/api/operations/quantity', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          cache: 'no-store',
          signal: controller.signal,
          body: JSON.stringify({
            from_date: dateFrom,
            to_date: dateTo,
            status,
            city,
            cities_ids: resolveTechrarCityIdsInput({ city }),
          }),
        });

        if (!response.ok) {
          throw new Error('Failed to fetch live data');
        }

        const liveData = await response.json();
        if (controller.signal.aborted) return;

        const tableRows = Array.isArray(liveData?.items)
          ? liveData.items
          : Array.isArray(liveData)
          ? liveData
          : [];

        setItems(tableRows);
        if (liveData?.source) {
          setDataSource(liveData.source);
        }
      } catch (err) {
        if (controller.signal.aborted) return;
        console.error('[QuantityClient] Error on initial live fetch:', err);
        setItems([]);
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingData(false);
        }
      }
    };

    loadInitialData();

    return () => {
      controller.abort();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Selected Packaging Product details
  const selectedProduct = useMemo(() => {
    return PACKAGING_PRODUCTS.find((p) => p.id === selectedPackaging) || PACKAGING_PRODUCTS[0];
  }, [selectedPackaging]);

  // Filtering Logic:
  // When selectedPackaging is a specific packaging item, filter out any items where `product_id` / `mealCode`
  // is NOT included in PACKAGING_MAPPING[selectedPackaging]. If mapping array is empty, show no rows.
  // When 'none' or 'all', all live `techrar_boq` meals for the date are displayed.
  const filteredRows = useMemo(() => {
    let rows = items;

    if (selectedPackaging !== 'none' && selectedPackaging !== 'all') {
      const allowedCodes = PACKAGING_MAPPING[selectedPackaging] || [];
      if (allowedCodes.length === 0) {
        return [];
      }
      rows = rows.filter((item) => {
        const codeNum = Number(item.product_id ?? item.mealCode);
        return allowedCodes.includes(codeNum);
      });
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      rows = rows.filter(
        (item) =>
          String(item.product_id ?? item.mealCode).includes(q) ||
          (item.product_name || item.nameAr || '').toLowerCase().includes(q) ||
          (item.nameEn && item.nameEn.toLowerCase().includes(q)) ||
          (item.category && item.category.toLowerCase().includes(q))
      );
    }

    return rows;
  }, [items, selectedPackaging, searchQuery]);

  // Smart Summary Calculations:
  // 1. عدد الأصناف المرتبطة: Count of unique meal items (`product_id`) displayed after filtering
  const uniqueLinkedItemsCount = useMemo(() => {
    const codes = new Set(filteredRows.map((r) => Number(r.product_id ?? r.mealCode)));
    return codes.size;
  }, [filteredRows]);

  // 2. إجمالي الوجبات / الاستهلاك للفترة: SUM of grouped quantities
  const totalConsumption = useMemo(() => {
    return filteredRows.reduce((sum, r) => sum + (Number(r.quantity) || 0), 0);
  }, [filteredRows]);

  // Pagination Calculations
  const totalPages = pageSize === -1 ? 1 : Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedRows = useMemo(() => {
    if (pageSize === -1) return filteredRows;
    const start = (safePage - 1) * pageSize;
    return filteredRows.slice(start, start + pageSize);
  }, [filteredRows, safePage, pageSize]);

  // Adjust pagination page when filters change
  const filterKey = `${searchQuery}-${selectedPackaging}-${dateFrom}-${dateTo}-${city}-${branch}-${status}`;
  const [prevFilterKey, setPrevFilterKey] = useState(filterKey);
  if (prevFilterKey !== filterKey) {
    setPrevFilterKey(filterKey);
    setCurrentPage(1);
  }

  const handleFilter = async () => {
    if (isFiltering || isLoadingData || inFlightFilterRef.current) return;
    inFlightFilterRef.current = true;
    setIsFiltering(true);
    try {
      const ok = await fetchLiveTechrarBoq(dateFrom, dateTo, status, city);
      setIsFiltered(true);
      if (ok) {
        showToast('✅ تم جلب البيانات بنجاح');
      }
    } finally {
      inFlightFilterRef.current = false;
      setIsFiltering(false);
    }
  };

  const handleReset = () => {
    const today = todayIso();
    setDateFrom(today);
    setDateTo(today);
    setCity('ALL');
    setBranch('الكل');
    setStatus('الكل');
    setServiceType('الكل');
    setDeliveryWindow('الكل');
    setSelectedPackaging('none');
    setSearchQuery('');
    setGroupByPackage(false);
    setGroupBySku(false);
    setShowCategory(true);
    setGroupByReference(false);
    setGroupBySize(false);
    setCurrentPage(1);
    setIsFiltered(false);
    void fetchLiveTechrarBoq(today, today, 'الكل', 'ALL').then((ok) => {
      if (ok) {
        showToast('✅ تم جلب البيانات بنجاح');
      }
    });
  };

  /**
   * Purely client-side export (Excel CSV & Printable PDF) using existing `filteredRows`.
   * NEVER sends any POST request to `/api/operations/quantity` or triggers inventory deductions.
   */
  const handleExport = (type: 'excel' | 'pdf') => {
    if (filteredRows.length === 0) {
      showToast('لا توجد بيانات حالية في الجدول للتصدير');
      return;
    }

    if (type === 'excel') {
      try {
        const headers = ['#', 'كود الوجبة (product_id)', 'اسم الوجبة (product_name)', 'التصنيف', 'الكمية (quantity)'];
        const csvRows = [
          headers.join(','),
          ...filteredRows.map((r, idx) =>
            [
              idx + 1,
              r.product_id ?? r.mealCode,
              `"${(r.product_name || r.nameAr || '').replace(/"/g, '""')}"`,
              `"${(r.category || 'عام').replace(/"/g, '""')}"`,
              r.quantity
            ].join(',')
          )
        ];
        const csvContent = '\uFEFF' + csvRows.join('\n');
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        const fileName = `فاتورة_الكميات_${selectedPackaging !== 'none' ? selectedPackaging : 'المطبخ'}_${dateFrom || 'report'}.csv`;
        link.setAttribute('href', url);
        link.setAttribute('download', fileName);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showToast('تم تصدير ملف Excel بنجاح');
      } catch {
        showToast('تعذر تصدير ملف Excel');
      }
      return;
    }

    // Pure client-side PDF print view from existing `filteredRows`
    const escapeHtml = (str: string) =>
      str
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');

    const printWin = window.open('', '_blank', 'width=1050,height=800');
    if (!printWin) {
      showToast('يرجى السماح بالنوافذ المنبثقة لتصدير ملف PDF');
      return;
    }

    const bodyRowsHtml = filteredRows
      .map(
        (r, idx) => `
          <tr>
            <td>${idx + 1}</td>
            <td>${escapeHtml(String(r.product_id ?? r.mealCode ?? ''))}</td>
            <td style="text-align:right;font-weight:700;">${escapeHtml(r.product_name || r.nameAr || '')}</td>
            <td>${escapeHtml(r.category || 'عام')}</td>
            <td style="font-weight:800;">${Number(r.quantity || 0).toLocaleString('en-US')}</td>
          </tr>`
      )
      .join('');

    const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="utf-8" />
  <title>فاتورة الكميات - ${escapeHtml(dateFrom || '')}</title>
  <style>
    body { font-family: Tahoma, Arial, sans-serif; padding: 24px; color: #0f172a; direction: rtl; }
    h1 { font-size: 20px; margin: 0 0 6px; }
    .meta { font-size: 12px; color: #475569; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: center; }
    th { background: #0f766e; color: #ffffff; font-weight: 700; }
    tfoot td { background: #f1f5f9; font-weight: 800; font-size: 13px; }
  </style>
</head>
<body>
  <h1>فاتورة الكمية وتتبع استهلاك المخزون</h1>
  <div class="meta">الفترة: ${escapeHtml(dateFrom || '---')} إلى ${escapeHtml(dateTo || '---')} | الحالة: ${escapeHtml(status)} | إجمالي السجلات: ${filteredRows.length}</div>
  <table>
    <thead>
      <tr>
        <th>#</th>
        <th>كود الوجبة</th>
        <th style="text-align:right;">اسم الوجبة</th>
        <th>التصنيف</th>
        <th>الكمية</th>
      </tr>
    </thead>
    <tbody>${bodyRowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="4" style="text-align:right;">إجمالي الوجبات (Total Meals)</td>
        <td>${totalConsumption.toLocaleString('en-US')}</td>
      </tr>
    </tfoot>
  </table>
  <script>
    window.onload = function() { window.focus(); window.print(); };
  </script>
</body>
</html>`;

    printWin.document.open();
    printWin.document.write(html);
    printWin.document.close();
    showToast('تم تجهيز ملف PDF للطباعة والحفظ بنجاح');
  };

  return (
    <div className="page-shell w-full mx-auto space-y-6">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed top-6 left-1/2 -translate-x-1/2 z-50 bg-black/85 backdrop-blur-xl border border-white/30 text-white px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3 text-sm font-bold animate-in fade-in slide-in-from-top-4 duration-200">
          <Sparkles className="w-4 h-4 text-white" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Title & Header */}
      <header className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white p-6 sm:p-8">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight drop-shadow-sm">
            فاتورة الكمية وتتبع استهلاك المخزون
          </h1>
          <button
            type="button"
            onClick={() => setIsTikrarModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-[0.98] text-white border border-white/25 backdrop-blur-md shadow-[0_4px_16px_rgba(0,0,0,0.15)] font-bold text-xs sm:text-sm transition-all cursor-pointer"
            title="إضافة وتحديث فاتورة الكمية عبر الذكاء الاصطناعي"
          >
            <Sparkles className="w-4 h-4 text-teal-300 animate-pulse" />
            <span>إضافة فاتورة الكمية يدوياً</span>
          </button>
        </div>
      </header>

      {/* Main Filter Panel */}
      <div className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white p-6 sm:p-8 space-y-6">
        {/* Filters Grid (8 Fields, including Packaging Product) */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* 1. Date From */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-white/80" />
              <span>من تاريخ:</span>
            </label>
            <input
              type="date"
              suppressHydrationWarning
              value={dateFrom}
              onChange={(e) => {
                const nextDate = e.target.value;
                setDateFrom(nextDate);
                setDateTo(nextDate);
              }}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 text-white font-medium text-sm rounded-xl px-3.5 py-2.5 outline-none focus:border-white/40 focus:ring-1 focus:ring-white/40 [color-scheme:dark] transition-colors cursor-pointer"
            />
          </div>

          {/* 2. Date To */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Calendar className="w-3.5 h-3.5 text-white/80" />
              <span>إلى تاريخ:</span>
            </label>
            <input
              type="date"
              suppressHydrationWarning
              value={dateTo}
              onChange={(e) => {
                setDateTo(e.target.value);
              }}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 text-white font-medium text-sm rounded-xl px-3.5 py-2.5 outline-none focus:border-white/40 focus:ring-1 focus:ring-white/40 [color-scheme:dark] transition-colors cursor-pointer"
            />
          </div>

          {/* 3. City */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <MapPin className="w-3.5 h-3.5 text-white/80" />
              <span>المدينة:</span>
            </label>
            <GlassSelect
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none cursor-pointer hover:bg-white/15 transition-colors"
            >
              <option value="ALL">الكل (جميع المدن)</option>
              {TECHRAR_CITIES.map((c) => (
                <option key={c.id} value={c.nameAr}>
                  {c.nameAr}
                </option>
              ))}
            </GlassSelect>
          </div>

          {/* 4. Branch */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Building2 className="w-3.5 h-3.5 text-white/80" />
              <span>الفرع:</span>
            </label>
            <GlassSelect
              value={branch}
              onChange={(e) => setBranch(e.target.value)}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none cursor-pointer hover:bg-white/15 transition-colors"
            >
              <option value="الكل">الكل</option>
              <option value="بدون">بدون</option>
              {TECHRAR_CITIES.map((c) => (
                <option key={c.id} value={c.branchNameAr}>
                  {c.branchNameAr}
                </option>
              ))}
            </GlassSelect>
          </div>

          {/* 5. Status */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-white/80" />
              <span>الحالة:</span>
            </label>
            <GlassSelect
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
              }}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none cursor-pointer hover:bg-white/15 transition-colors"
            >
              <option value="الكل">الكل</option>
              <option value="مؤكد">مؤكد</option>
              <option value="تم التوصيل">تم التوصيل</option>
              <option value="لم يتم استلامه من قبل العميل">لم يتم استلامه من قبل العميل</option>
              <option value="لم يتم استلامه من قبل المطعم">لم يتم استلامه من قبل المطعم</option>
            </GlassSelect>
          </div>

          {/* 6. Service Type */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Truck className="w-3.5 h-3.5 text-white/80" />
              <span>نوع الخدمة:</span>
            </label>
            <GlassSelect
              value={serviceType}
              onChange={(e) => setServiceType(e.target.value)}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none cursor-pointer hover:bg-white/15 transition-colors"
            >
              <option value="الكل">الكل</option>
              <option value="التوصيل">التوصيل</option>
              <option value="استلام العميل">استلام العميل</option>
            </GlassSelect>
          </div>

          {/* 7. Delivery Window */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-gray-200 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-white/80" />
              <span>نافذة التوصيل:</span>
            </label>
            <GlassSelect
              value={deliveryWindow}
              onChange={(e) => setDeliveryWindow(e.target.value)}
              className="w-full bg-white/10 backdrop-blur-md border border-white/20 rounded-xl px-3.5 py-2.5 text-sm text-white font-bold focus:outline-none cursor-pointer hover:bg-white/15 transition-colors"
            >
              <option value="الكل">الكل</option>
              <option value="03:00 م - 08:00 م">03:00 م - 08:00 م</option>
              <option value="05:00 ص - 02:00 م">05:00 ص - 02:00 م</option>
              <option value="12:00 م - 08:00 م">12:00 م - 08:00 م</option>
            </GlassSelect>
          </div>

          {/* 8. Packaging Product Filter (فلتر منتجات التغليف - BOM) */}
          <div className="space-y-1.5">
            <label className="text-xs font-bold text-white flex items-center gap-1.5">
              <Package className="w-3.5 h-3.5 text-white/90" />
              <span className="text-white font-extrabold">منتج التغليف (BOM):</span>
            </label>
            <GlassSelect
              value={selectedPackaging}
              onChange={(e) => setSelectedPackaging(e.target.value)}
              className="w-full bg-white/10 border border-white/30 rounded-xl px-3.5 py-2.5 text-sm text-white font-extrabold focus:outline-none cursor-pointer hover:bg-white/15 transition-all shadow-sm"
            >
              {PACKAGING_PRODUCTS.map((prod) => (
                <option key={prod.id} value={prod.id}>
                  {prod.name}
                </option>
              ))}
            </GlassSelect>
          </div>
        </div>

        {/* Toggles (Switches) Row */}
        <div className="pt-4 border-t border-white/15">
          <div className="text-xs font-extrabold text-white/80 mb-3 flex items-center gap-2">
            <SlidersHorizontal className="w-3.5 h-3.5 text-white/70" />
            <span>خيارات التجميع والعرض (Grouping & View Options):</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Toggle 1: Group by Package */}
            <button
              type="button"
              role="switch"
              aria-checked={groupByPackage}
              onClick={() => setGroupByPackage(!groupByPackage)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                groupByPackage
                  ? 'bg-white/20 border-white/40 text-white shadow-sm'
                  : 'bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div
                dir="ltr"
                className={`w-8 h-4 rounded-full transition-all border relative flex items-center px-0.5 ${
                  groupByPackage
                    ? 'bg-white/40 border-white/60 shadow-[0_0_8px_rgba(255,255,255,0.3)]'
                    : 'bg-white/10 border-white/20'
                }`}
              >
                <div
                  className={`w-3 h-3 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    groupByPackage ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </div>
              <span>تجميع حسب الباقة</span>
            </button>

            {/* Toggle 2: Group by SKU */}
            <button
              type="button"
              role="switch"
              aria-checked={groupBySku}
              onClick={() => setGroupBySku(!groupBySku)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                groupBySku
                  ? 'bg-white/20 border-white/40 text-white shadow-sm'
                  : 'bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div
                dir="ltr"
                className={`w-8 h-4 rounded-full transition-all border relative flex items-center px-0.5 ${
                  groupBySku
                    ? 'bg-white/40 border-white/60 shadow-[0_0_8px_rgba(255,255,255,0.3)]'
                    : 'bg-white/10 border-white/20'
                }`}
              >
                <div
                  className={`w-3 h-3 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    groupBySku ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </div>
              <span>تجميع حسب رمز المنتج</span>
            </button>

            {/* Toggle 3: Show Category */}
            <button
              type="button"
              role="switch"
              aria-checked={showCategory}
              onClick={() => setShowCategory(!showCategory)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                showCategory
                  ? 'bg-white/20 border-white/40 text-white shadow-sm'
                  : 'bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div
                dir="ltr"
                className={`w-8 h-4 rounded-full transition-all border relative flex items-center px-0.5 ${
                  showCategory
                    ? 'bg-white/40 border-white/60 shadow-[0_0_8px_rgba(255,255,255,0.3)]'
                    : 'bg-white/10 border-white/20'
                }`}
              >
                <div
                  className={`w-3 h-3 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    showCategory ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </div>
              <span>عرض التصنيف</span>
            </button>

            {/* Toggle 4: Group by Reference */}
            <button
              type="button"
              role="switch"
              aria-checked={groupByReference}
              onClick={() => setGroupByReference(!groupByReference)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                groupByReference
                  ? 'bg-white/20 border-white/40 text-white shadow-sm'
                  : 'bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div
                dir="ltr"
                className={`w-8 h-4 rounded-full transition-all border relative flex items-center px-0.5 ${
                  groupByReference
                    ? 'bg-white/40 border-white/60 shadow-[0_0_8px_rgba(255,255,255,0.3)]'
                    : 'bg-white/10 border-white/20'
                }`}
              >
                <div
                  className={`w-3 h-3 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    groupByReference ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </div>
              <span>التجميع حسب المرجع</span>
            </button>

            {/* Toggle 5: Group by Size */}
            <button
              type="button"
              role="switch"
              aria-checked={groupBySize}
              onClick={() => setGroupBySize(!groupBySize)}
              className={`flex items-center gap-2 px-3.5 py-2 rounded-xl border text-xs font-bold transition-all cursor-pointer ${
                groupBySize
                  ? 'bg-white/20 border-white/40 text-white shadow-sm'
                  : 'bg-white/5 border-white/15 text-white/70 hover:bg-white/10 hover:text-white'
              }`}
            >
              <div
                dir="ltr"
                className={`w-8 h-4 rounded-full transition-all border relative flex items-center px-0.5 ${
                  groupBySize
                    ? 'bg-white/40 border-white/60 shadow-[0_0_8px_rgba(255,255,255,0.3)]'
                    : 'bg-white/10 border-white/20'
                }`}
              >
                <div
                  className={`w-3 h-3 rounded-full bg-white shadow-md transition-transform duration-200 ${
                    groupBySize ? 'translate-x-3.5' : 'translate-x-0'
                  }`}
                />
              </div>
              <span>تجميع حسب الحجم</span>
            </button>
          </div>
        </div>

        {/* Action Buttons Row */}
        <div className="pt-4 border-t border-white/15 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={handleFilter}
              disabled={isFiltering || isLoadingData}
              className="bg-white/20 hover:bg-white/30 active:scale-[0.98] text-white font-extrabold px-6 py-2.5 rounded-xl border border-white/30 shadow-lg shadow-black/20 transition-all flex items-center justify-center gap-2 cursor-pointer text-sm backdrop-blur-md"
            >
              <Filter className={`w-4 h-4 text-white ${isFiltering || isLoadingData ? 'animate-spin' : ''}`} />
              <span>{isFiltering || isLoadingData ? 'جاري التصفية...' : 'تصفية'}</span>
            </button>

            <button
              type="button"
              onClick={handleReset}
              className="bg-white/8 hover:bg-white/15 active:scale-[0.98] text-white/80 hover:text-white font-bold px-3.5 py-2.5 rounded-xl border border-white/15 transition-all flex items-center justify-center gap-1.5 cursor-pointer text-xs"
              title="إعادة ضبط المعايير"
            >
              <RotateCcw className="w-3.5 h-3.5 text-white/80" />
              <span>إعادة ضبط</span>
            </button>
          </div>

          {/* Glassmorphism Import Button next to filter controls */}
          <button
            type="button"
            onClick={() => setIsTikrarModalOpen(true)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 active:scale-[0.98] text-white border border-white/25 backdrop-blur-md shadow-sm font-bold text-xs sm:text-sm transition-all cursor-pointer"
            title="إضافة فاتورة الكمية يدوياً عبر مسح لقطة الشاشة"
          >
            <Sparkles className="w-4 h-4 text-teal-300 animate-pulse" />
            <span>إضافة فاتورة الكمية يدوياً</span>
          </button>
        </div>
      </div>

      {/* Smart Summary Card (Dynamic) - Displayed prominently right above the table when selectedPackaging !== 'none' */}
      {selectedPackaging !== 'none' && (
        <section
          aria-label="ملخص استهلاك منتج التغليف"
          className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white p-6 sm:p-7 space-y-4 animate-in fade-in slide-in-from-top-3 duration-200"
        >
          {/* Header of Summary Card */}
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-3.5 border-b border-white/15">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-white/10 border border-white/20 flex items-center justify-center text-white shadow-inner">
                <TrendingUp className="w-5 h-5 text-white" />
              </div>
              <div>
                <h2 className="text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
                  <span>تتبع استهلاك المخزون (BOM Consumption Tracker)</span>
                </h2>
                <p className="text-xs text-white/70 font-medium">
                  حساب دقيق لاستهلاك علب وصحون التغليف الفعلي من بيانات techrar_boq وفق جدول المواد (BOM)
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <span className="text-xs font-bold px-3 py-1 rounded-full bg-white/10 text-white border border-white/25 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-white animate-pulse" />
                <span>BOM النشط</span>
              </span>
            </div>
          </div>

          {/* 3 Metric Cards Grid */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Metric 1: منتج التغليف (Selected Product Name) */}
            <div className="bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/20 rounded-xl transition-all p-4">
              <div className="text-xs font-bold text-white/70 mb-1 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-white/80" />
                <span>منتج التغليف:</span>
              </div>
              <div className="text-base sm:text-lg font-black text-white truncate" title={selectedProduct.name}>
                {selectedProduct.name}
              </div>
              <div className="text-[11px] text-white/50 font-mono mt-1">
                {selectedPackaging === 'all' ? 'حاسبة استهلاك شاملة' : `معرف التغليف: ${selectedPackaging}`}
              </div>
            </div>

            {/* Metric 2: عدد الأصناف المطلوبة (Dynamic distinct meal items currently visible) */}
            <div className="bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/20 rounded-xl transition-all p-4">
              <div className="text-xs font-bold text-white/70 mb-1 flex items-center gap-1.5">
                <Boxes className="w-3.5 h-3.5 text-white/80" />
                <span>عدد الأصناف المطلوبة:</span>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono flex items-baseline gap-1.5">
                <span>{uniqueLinkedItemsCount.toLocaleString('en-US')}</span>
                <span className="text-xs font-medium text-white/70 font-sans">صنف</span>
              </div>
              <div className="text-[11px] text-white/50 font-medium mt-1">
                صنف منيو مسجل في قاعدة البيانات لهذا التاريخ
              </div>
            </div>

            {/* Metric 3: إجمالي الاستهلاك للفترة (SUM of quantity field for all currently filtered rows) */}
            <div className="bg-white/10 hover:bg-white/15 border border-white/30 rounded-xl p-4 transition-all shadow-sm">
              <div className="text-xs font-bold text-white mb-1 flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-white" />
                <span>إجمالي الاستهلاك للفترة:</span>
              </div>
              <div className="text-2xl sm:text-3xl font-black text-white font-mono flex items-baseline gap-1.5">
                <span>{totalConsumption.toLocaleString('en-US')}</span>
                <span className="text-xs font-medium text-white/70 font-sans">وحدة تغليف</span>
              </div>
              <div className="text-[11px] text-white/60 font-medium mt-1">
                مجموع استهلاك كافة الوجبات المرتبطة فعلياً
              </div>
            </div>
          </div>

          {/* Empty BOM Alert Notice when mapping array is empty */}
          {selectedPackaging !== 'none' && selectedPackaging !== 'all' && PACKAGING_MAPPING[selectedPackaging]?.length === 0 && (
            <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-white/80">
              <Info className="w-4 h-4 text-white shrink-0 mt-0.5" />
              <div>
                <span className="font-bold text-white">ملاحظة جدول المواد (BOM):</span> لم يتم تعيين أكواد وجبات لمنتج التغليف هذا في ملف جدول المواد حتى الآن. لذلك لا تظهر أي وجبات مستهلكة له في الوقت الحالي.
              </div>
            </div>
          )}
        </section>
      )}

      {/* Table Card (Bottom Section) */}
      <div className="bg-white/[0.06] backdrop-blur-[2px] backdrop-saturate-[1.1] border border-white/[0.24] shadow-[0_6px_20px_rgba(0,0,0,0.10),inset_0_1px_0_rgba(255,255,255,0.20)] rounded-2xl text-white p-6 sm:p-8 space-y-5">
        {/* Card Header */}
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-white/15">
          {/* Top Right (RTL): Status Text */}
          <div className="min-h-[28px] flex items-center">
            {isLoadingData ? (
              <div className="text-white/80 font-bold text-xs sm:text-sm flex items-center gap-2">
                <Loader2 className="w-4 h-4 text-teal-300 animate-spin shrink-0" />
                <span>جاري استدعاء بيانات الكميات مباشرة من Techrar API...</span>
              </div>
            ) : isFiltered ? (
              <div className="text-white font-bold text-sm sm:text-base flex items-center gap-2">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shadow-[0_0_10px_rgba(52,211,153,0.7)] shrink-0" />
                <span suppressHydrationWarning>
                  {`التصدير جاهز للفترة من ${dateFrom || '---'} إلى ${dateTo || '---'}`}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs font-semibold">
                <span className={`w-2 h-2 rounded-full ${dataSource === 'techrar_live_merged' || dataSource === 'techrar_live' || dataSource === 'techrar_api' ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]' : 'bg-teal-400'} animate-pulse shrink-0`} />
                <span className="text-white/90" suppressHydrationWarning>
                  {dataSource === 'techrar_live_merged' || dataSource === 'techrar_live' || dataSource === 'techrar_api'
                    ? `استدعاء حي ومباشر من Techrar API للفترة (${dateFrom || '---'})`
                    : `بيانات جدول الكميات (techrar_boq) للفترة (${dateFrom || '---'})`}
                </span>
              </div>
            )}
          </div>

          {/* Top Left (RTL): Search & Export Buttons */}
          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            {/* Quick Filter Search */}
            <div className="relative flex-1 sm:w-56">
              <Search className="w-3.5 h-3.5 text-white/50 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="بحث في الوجبات أو الكود..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full bg-white/10 backdrop-blur-md border border-white/20 text-white placeholder-white/40 text-xs rounded-xl pr-9 pl-3 py-2 outline-none focus:border-white/40 focus:ring-1 focus:ring-white/40 transition-colors"
              />
            </div>

            <button
              type="button"
              onClick={() => handleExport('excel')}
              className="bg-white/15 hover:bg-white/25 active:scale-[0.98] text-white font-bold px-4 py-2 rounded-xl border border-white/25 transition-all flex items-center justify-center gap-2 cursor-pointer text-xs shadow-sm backdrop-blur-md"
            >
              <FileSpreadsheet className="w-4 h-4 text-white" />
              <span>تصدير اكسل</span>
            </button>

            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="bg-white/15 hover:bg-white/25 active:scale-[0.98] text-white font-bold px-4 py-2 rounded-xl border border-white/25 transition-all flex items-center justify-center gap-2 cursor-pointer text-xs shadow-sm backdrop-blur-md"
            >
              <FileText className="w-4 h-4 text-white" />
              <span>تصدير PDF</span>
            </button>
          </div>
        </div>

        {/* Below Header: Dynamic Total Counters */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white/10 backdrop-blur-md border border-white/20 rounded-xl p-3 px-4">
          <div className="text-sm font-bold text-white flex items-center gap-2">
            <span className="text-white/80">إجمالي الوجبات:</span>
            <span className="font-mono text-white font-extrabold text-xl">
              {totalConsumption.toLocaleString('en-US')}
            </span>
            <span className="text-xs text-white/60">وجبة محضرة</span>
          </div>

          <div className="flex items-center gap-4 text-xs font-semibold text-white/80">
            <span>
              عدد السجلات: <strong className="font-mono text-white">{filteredRows.length.toLocaleString('en-US')}</strong>
            </span>
            {selectedPackaging !== 'none' && (
              <span className="border-r border-white/20 pr-4">
                فلتر التغليف: <strong className="text-white">{selectedProduct.name}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Prominent Summary Metrics: إجمالي الوجبات & تقرير التغليف */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* 1. إجمالي الوجبات (Total Meals) */}
          <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 shadow-sm">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/70 uppercase tracking-wide">
                ملخص الإنتاج
              </span>
              <h3 className="text-base sm:text-lg font-black text-white">
                إجمالي الوجبات
              </h3>
              <p className="text-xs text-white/60">
                إجمالي كميات الوجبات المحضرة للفترة المحددة
              </p>
            </div>
            <div className="text-right">
              <span className="font-mono text-2xl sm:text-3xl font-black text-emerald-300 block">
                {totalConsumption.toLocaleString('en-US')}
              </span>
              <span className="text-[11px] font-bold text-white/60">وجبة محضرة</span>
            </div>
          </div>

          {/* 2. تقرير التغليف (Packaging Report) */}
          <div className="bg-white/10 backdrop-blur-md border border-white/20 rounded-2xl p-4 sm:p-5 flex items-center justify-between gap-4 shadow-sm">
            <div className="space-y-1">
              <span className="text-xs font-bold text-white/70 uppercase tracking-wide">
                استهلاك مواد التشغيل
              </span>
              <h3 className="text-base sm:text-lg font-black text-white">
                تقرير التغليف
              </h3>
              <p className="text-xs text-white/60">
                {selectedPackaging !== 'none'
                  ? `فلتر التغليف: ${selectedProduct.name}`
                  : 'تتبع استهلاك العلب والملاعق ومواد التغليف (BOM)'}
              </p>
            </div>
            <Link
              href="/operations/packaging"
              className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/15 hover:bg-white/25 active:scale-95 text-white text-xs font-bold border border-white/20 backdrop-blur-md transition-all cursor-pointer shadow-sm shrink-0"
            >
              <PackageCheck className="w-4 h-4 text-teal-300" />
              <span>تقرير التغليف</span>
            </Link>
          </div>
        </div>

        {/* Dynamic Height Table Container */}
        <div className="overflow-x-auto rounded-xl border border-white/10 bg-white/5 h-auto min-h-full w-full">
          <table className="w-full text-center border-collapse">
            <thead>
              <tr className="bg-white/5 border-b border-white/10 text-white font-extrabold text-sm">
                <th scope="col" className="py-3.5 px-3 w-16 text-center font-bold">
                  #
                </th>
                <th scope="col" className="py-3.5 px-3 w-36 text-center font-bold">
                  كود الوجبة
                </th>
                <th scope="col" className="py-3.5 px-4 text-right font-bold">
                  الاسم العربي
                </th>
                {showCategory && (
                  <th scope="col" className="py-3.5 px-3 w-36 text-center font-bold">
                    التصنيف
                  </th>
                )}
                <th scope="col" className="py-3.5 px-4 w-36 text-center font-bold">
                  الكمية
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {isLoadingData ? (
                Array.from({ length: 6 }).map((_, idx) => (
                  <tr key={`skeleton-${idx}`} className="border-b border-white/5 animate-pulse">
                    <td className="py-3.5 px-3 text-center">
                      <div className="h-4 w-6 bg-white/10 rounded mx-auto" />
                    </td>
                    <td className="py-3.5 px-3 text-center">
                      <div className="h-5 w-16 bg-white/10 rounded-lg mx-auto" />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="h-4 w-48 bg-white/10 rounded" />
                    </td>
                    {showCategory && (
                      <td className="py-3.5 px-3 text-center">
                        <div className="h-5 w-20 bg-white/10 rounded-md mx-auto" />
                      </td>
                    )}
                    <td className="py-3.5 px-4 text-center">
                      <div className="h-5 w-12 bg-white/10 rounded mx-auto" />
                    </td>
                  </tr>
                ))
              ) : paginatedRows.length > 0 ? (
                paginatedRows.map((row, idx) => (
                  <tr
                    key={row.id || `${row.product_id}-${idx}`}
                    className="hover:bg-white/5 transition-colors border-b border-white/5"
                  >
                    <td className="py-3 px-3 text-xs font-mono text-white/60 text-center">
                      {(pageSize === -1 ? 0 : (safePage - 1) * pageSize) + idx + 1}
                    </td>
                    <td className="py-3 px-3 text-xs font-mono font-bold text-white text-center">
                      <span className="bg-white/10 border border-white/20 px-2 py-0.5 rounded-lg inline-block">
                        {row.product_id ?? row.mealCode}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-sm font-bold text-white text-right">
                      {row.product_name || row.nameAr}
                    </td>
                    {showCategory && (
                      <td className="py-3 px-3 text-xs text-white/80 text-center">
                        <span className="bg-white/5 border border-white/15 px-2 py-0.5 rounded-md text-[11px] font-semibold">
                          {row.category || 'عام'}
                        </span>
                      </td>
                    )}
                    <td className="py-3 px-4 text-sm font-mono font-black text-white text-center">
                      {row.quantity.toLocaleString('en-US')}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={showCategory ? 5 : 4} className="py-16 px-4 text-center">
                    <div className="flex flex-col items-center justify-center">
                      <div className="w-14 h-14 rounded-2xl bg-white/10 border border-white/20 flex items-center justify-center text-white mb-4 shadow-inner">
                        <PackageX size={28} className="text-white" />
                      </div>

                      <h3 className="text-lg font-extrabold text-white mb-1.5 drop-shadow-sm">
                        {items.length === 0
                          ? 'لا توجد بيانات مسجلة لهذا التاريخ'
                          : 'لا توجد أصناف مسندة لهذا الفلتر'}
                      </h3>
                      <p className="text-white/70 text-xs sm:text-sm max-w-md mx-auto leading-relaxed mb-4 font-medium">
                        {items.length === 0
                          ? `لم يتم العثور على أي وجبات (${status}) من Techrar API للتاريخ المحدد (${dateFrom}).`
                          : selectedPackaging !== 'none' && selectedPackaging !== 'all'
                            ? `لم يتم العثور على أي وجبات مرتبطة بمنتج "${selectedProduct.name}" في جدول المواد (BOM) للفترة المحددة.`
                            : 'لم يتم العثور على أي سجلات مطابقة لمعايير البحث الحالية.'}
                      </p>

                      <div className="inline-flex items-center gap-2 text-xs font-mono font-bold text-white/60 bg-white/5 border border-white/15 px-3.5 py-1.5 rounded-xl">
                        <Database size={13} className="text-white" />
                        <span>
                          {dataSource === 'techrar_live_merged' || dataSource === 'techrar_live' || dataSource === 'techrar_api'
                            ? 'المصدر: Techrar Live API (Direct Integration)'
                            : 'المصدر: Supabase (techrar_boq fallback)'}
                        </span>
                        <ArrowRightLeft size={11} className="text-white/40" />
                      </div>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
            {filteredRows.length > 0 && !isLoadingData && (
              <tfoot>
                <tr className="bg-white/10 border-t-2 border-white/20 font-bold text-white">
                  <td colSpan={showCategory ? 4 : 3} className="py-3.5 px-4 text-right">
                    <span className="font-extrabold text-sm sm:text-base">إجمالي الوجبات (Total Meals)</span>
                  </td>
                  <td className="py-3.5 px-4 text-center font-mono font-black text-base sm:text-lg text-emerald-300">
                    {totalConsumption.toLocaleString('en-US')}
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>

        {/* Pagination Controls */}
        {filteredRows.length > 0 && !isLoadingData && (
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-white/80">
            <div className="flex items-center gap-2">
              <span>
                عرض{' '}
                <strong className="font-mono text-white">
                  {filteredRows.length === 0 ? 0 : (pageSize === -1 ? 1 : (safePage - 1) * pageSize + 1)}
                </strong>{' '}
                -{' '}
                <strong className="font-mono text-white">
                  {pageSize === -1 ? filteredRows.length : Math.min(safePage * pageSize, filteredRows.length)}
                </strong>{' '}
                من أصل{' '}
                <strong className="font-mono text-white">{filteredRows.length.toLocaleString('en-US')}</strong>{' '}
                سجل
              </span>

              <div className="border-r border-white/20 pr-2 mr-2 flex items-center gap-1.5">
                <span>لكل صفحة:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="bg-white/10 border border-white/20 rounded-lg px-2 py-1 text-xs text-white font-mono outline-none cursor-pointer focus:ring-1 focus:ring-white/30"
                >
                  <option value={10} className="bg-slate-900 text-white">10</option>
                  <option value={15} className="bg-slate-900 text-white">15</option>
                  <option value={25} className="bg-slate-900 text-white">25</option>
                  <option value={50} className="bg-slate-900 text-white">50</option>
                  <option value={-1} className="bg-slate-900 text-white">الكل</option>
                </select>
              </div>
            </div>

            {pageSize !== -1 && totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={safePage <= 1}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:pointer-events-none border border-white/15 text-white transition-all flex items-center gap-1 cursor-pointer font-bold"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                  <span>السابق</span>
                </button>

                <div className="flex items-center gap-1 font-mono">
                  {Array.from({ length: totalPages }, (_, i) => i + 1)
                    .filter((p) => p === 1 || p === totalPages || Math.abs(p - safePage) <= 1)
                    .map((p, idx, arr) => {
                      const prev = arr[idx - 1];
                      return (
                        <React.Fragment key={p}>
                          {prev && p - prev > 1 && (
                            <span className="px-1 text-white/40">...</span>
                          )}
                          <button
                            type="button"
                            onClick={() => setCurrentPage(p)}
                            className={`w-7 h-7 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                              safePage === p
                                ? 'bg-white/25 text-white border border-white/40 shadow-sm'
                                : 'bg-white/5 hover:bg-white/15 text-white/70 border border-white/10'
                            }`}
                          >
                            {p}
                          </button>
                        </React.Fragment>
                      );
                    })}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={safePage >= totalPages}
                  className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 disabled:pointer-events-none border border-white/15 text-white transition-all flex items-center gap-1 cursor-pointer font-bold"
                >
                  <span>التالي</span>
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Tikrar Smart Reader AI Vision Modal */}
      <TikrarSmartReaderModal
        isOpen={isTikrarModalOpen}
        onClose={() => setIsTikrarModalOpen(false)}
        onSuccess={(totalItems, totalQuantity) => {
          fetchLiveTechrarBoq(dateFrom, dateTo, status);
          showToast(`تمت قراءة فاتورة تكرار بنجاح وتحديث خطة الإنتاج اليومية بـ ${totalItems} أصناف (${totalQuantity} وجبة)!`);
        }}
      />
    </div>
  );
}
