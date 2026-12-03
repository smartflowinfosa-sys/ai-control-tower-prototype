import { Suspense } from "react";
import { connection } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { isClosedOrArchivedPO } from "@/lib/poAuth";
import DashboardClientView, {
  type DashboardLiveKpis,
  type DashboardInventoryRow,
  type DashboardConsumptionRow,
} from "@/components/dashboard/DashboardClientView";

function formatDateDdMmYyyy(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const match = String(isoDate).trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

function computeAllSuppliersRemainingBalance(
  suppliersRows: Array<Record<string, unknown>>,
  poRows: Array<Record<string, unknown>>,
  paymentRows: Array<Record<string, unknown>>
): number {
  const isPaidStatus = (status: unknown): boolean => {
    const raw = String(status || "").trim();
    return raw.toLowerCase() === "paid" || raw === "مدفوعة";
  };

  const countsTowardOpeningObligations = (pay: Record<string, unknown>): boolean => {
    const poRef = String(pay.po_number || "").trim();
    const refType = String(pay.reference_type || "").trim();
    const titleStr = String(pay.title || "").trim();
    if (refType === "paid_adjustment") return false;
    const isUnlinked =
      !poRef ||
      poRef === "دفعة عامة" ||
      poRef === "بدون أمر شراء" ||
      poRef === "GENERAL" ||
      refType === "opening_balance" ||
      refType === "direct_claim";
    if (!isUnlinked) return false;
    // Paid transfers (without opening_balance tag) settle existing obligations rather than adding new debt
    if (isPaidStatus(pay.status)) {
      return refType === "opening_balance" || titleStr.includes("رصيد افتتاحي");
    }
    return true;
  };

  const matchedPoKeys = new Set<string>();
  const matchedPaymentIds = new Set<string>();
  let totalRemaining = 0;

  // Match the exact per-supplier calculation used in SuppliersClient.tsx
  for (const sup of suppliersRows) {
    const supId = String(sup.id || "").trim();
    if (!supId) continue;

    const supplierPOs = poRows.filter((po) => String(po.supplier_id || "").trim() === supId);
    const supplierPoNumbers = new Set<string>();
    for (const [idx, po] of supplierPOs.entries()) {
      const poNum = String(po.po_number || "").trim();
      if (poNum) supplierPoNumbers.add(poNum);
      matchedPoKeys.add(String(po.id || `${poNum}-${idx}`));
    }

    const supplierPayments = paymentRows.filter((pay) => {
      const paySupId = String(pay.supplier_id || "").trim();
      const payPoNum = String(pay.po_number || "").trim();
      return (paySupId && paySupId === supId) || (Boolean(payPoNum) && supplierPoNumbers.has(payPoNum));
    });
    for (const [idx, pay] of supplierPayments.entries()) {
      matchedPaymentIds.add(String(pay.id || `pay-${supId}-${idx}`));
    }

    const poTotalValue = supplierPOs.reduce((sum, po) => sum + (Number(po.total_cost) || 0), 0);
    const unlinkedPaymentsValue = supplierPayments
      .filter(countsTowardOpeningObligations)
      .reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0);
    const totalTransactionsValue = Number((poTotalValue + unlinkedPaymentsValue).toFixed(2));

    const totalPaidAmount = Number(
      supplierPayments
        .filter((pay) => isPaidStatus(pay.status))
        .reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0)
        .toFixed(2)
    );

    const autoBalance = Math.max(0, Number((totalTransactionsValue - totalPaidAmount).toFixed(2)));
    const hasManualOverride = sup.manual_balance_due !== null && sup.manual_balance_due !== undefined;
    const supplierBalance = hasManualOverride
      ? Math.max(0, Number(sup.manual_balance_due) || 0)
      : autoBalance;

    totalRemaining += supplierBalance;
  }

  // Account for any orphan POs or orphan payments without a matched supplier row
  const orphanPOs = poRows.filter((po, idx) => {
    const supId = String(po.supplier_id || "").trim();
    const poNum = String(po.po_number || "").trim();
    const key = String(po.id || `${poNum}-${idx}`);
    return !supId || (!suppliersRows.some((s) => String(s.id || "").trim() === supId) && !matchedPoKeys.has(key));
  });
  if (orphanPOs.length > 0) {
    const orphanPoNumbers = new Set(
      orphanPOs.map((po) => String(po.po_number || "").trim()).filter(Boolean)
    );
    const orphanPayments = paymentRows.filter((pay, idx) => {
      const pid = String(pay.id || `orphan-pay-${idx}`);
      if (matchedPaymentIds.has(pid)) return false;
      const payPoNum = String(pay.po_number || "").trim();
      return Boolean(payPoNum) && orphanPoNumbers.has(payPoNum);
    });
    const orphanPoTotal = orphanPOs.reduce((sum, po) => sum + (Number(po.total_cost) || 0), 0);
    const orphanPaid = orphanPayments
      .filter((pay) => isPaidStatus(pay.status))
      .reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0);
    totalRemaining += Math.max(0, Number((orphanPoTotal - orphanPaid).toFixed(2)));
  }

  return Number(totalRemaining.toFixed(2));
}

async function fetchDashboardData(): Promise<{
  kpis: DashboardLiveKpis;
  inventoryItems: DashboardInventoryRow[];
  consumptionHistory: DashboardConsumptionRow[];
}> {
  const supabaseAdmin = getSupabaseAdmin();

  const [invRes, poRes, payRes, supRes, histRes] = await Promise.all([
    supabaseAdmin.from("inventory_items").select("*"),
    supabaseAdmin.from("purchase_orders").select("*"),
    supabaseAdmin.from("po_payments").select("*"),
    supabaseAdmin.from("suppliers").select("*"),
    supabaseAdmin
      .from("inventory_consumption_history")
      .select("*")
      .order("target_date", { ascending: false })
      .limit(2000),
  ]);

  if (invRes.error) console.error("[DashboardPage] inventory_items query error:", invRes.error);
  if (poRes.error) console.error("[DashboardPage] purchase_orders query error:", poRes.error);
  if (payRes.error) console.error("[DashboardPage] po_payments query error:", payRes.error);
  if (supRes.error) console.error("[DashboardPage] suppliers query error:", supRes.error);
  if (histRes.error) console.error("[DashboardPage] inventory_consumption_history query error:", histRes.error);

  const invRows = (invRes.data || []) as Array<Record<string, unknown>>;
  const poRows = (poRes.data || []) as Array<Record<string, unknown>>;
  const payRows = (payRes.data || []) as Array<Record<string, unknown>>;
  const supRows = (supRes.data || []) as Array<Record<string, unknown>>;
  const histRows = (histRes.data || []) as Array<Record<string, unknown>>;

  // Card 1: نواقص المخزون (valid reorder_level > 0 and current_stock <= reorder_level)
  const shortageCount = invRows.filter((row) => {
    const rawReorder = row.reorder_level;
    if (rawReorder === null || rawReorder === undefined || rawReorder === "") return false;
    const reorderLevel = Number(rawReorder);
    if (!Number.isFinite(reorderLevel) || reorderLevel <= 0) return false;
    const currentStock = Number(row.current_stock ?? 0);
    return currentStock <= reorderLevel;
  }).length;

  // Card 2: طلبات الموردين النشطة (deduplicated by po_number, excluding closed/archived statuses)
  const activePoKeys = new Set<string>();
  for (const row of poRows) {
    if (isClosedOrArchivedPO(row.status as string | null | undefined, row.is_archived as boolean | null | undefined)) {
      continue;
    }
    const poNum = String(row.po_number || "").trim();
    if (poNum) {
      activePoKeys.add(poNum);
    }
  }
  const activePOCount = activePoKeys.size;

  // Card 3: مستحقات الموردين المفتوحة (exact reconciled balance matching SuppliersClient across all suppliers)
  const openPaymentsTotal = computeAllSuppliersRemainingBalance(supRows, poRows, payRows);

  // Card 4: استهلاك آخر يوم تشغيل
  let latestDate: string | null = null;
  for (const row of histRows) {
    const td = row.target_date ? String(row.target_date).trim() : "";
    if (td && (!latestDate || td > latestDate)) {
      latestDate = td;
    }
  }
  const lastDayConsumptionUnits = latestDate
    ? Math.round(
        histRows
          .filter((row) => String(row.target_date || "").trim() === latestDate)
          .reduce((sum, row) => sum + (Number(row.quantity_consumed || 0) || 0), 0)
      )
    : 0;

  const inventoryItems: DashboardInventoryRow[] = invRows.map((row) => ({
    item_code: String(row.item_code || "").trim().toUpperCase(),
    item_name_ar: String(row.item_name_ar || row.item_code || "").trim(),
    item_name_en: row.item_name_en ? String(row.item_name_en).trim() : undefined,
    current_stock: Number(row.current_stock ?? 0),
    reorder_level:
      row.reorder_level !== null && row.reorder_level !== undefined && row.reorder_level !== ""
        ? Number(row.reorder_level)
        : null,
  }));

  const consumptionHistory: DashboardConsumptionRow[] = histRows
    .map((row) => ({
      item_code: String(row.item_code || "").trim().toUpperCase(),
      target_date: String(row.target_date || "").trim(),
      quantity_consumed: Number(row.quantity_consumed ?? 0) || 0,
    }))
    .filter((row) => Boolean(row.target_date));

  return {
    kpis: {
      shortageCount,
      activePOCount,
      openPaymentsTotal,
      lastDayConsumptionUnits,
      lastDayConsumptionDate: formatDateDdMmYyyy(latestDate),
    },
    inventoryItems,
    consumptionHistory,
  };
}

async function DashboardContent() {
  await connection();
  const session = await getServerSession(authOptions);

  if (!session) {
    redirect("/login");
  }

  const rawRole = (session.user as { role?: string } | undefined)?.role || "";
  const role = rawRole.toUpperCase();
  const isSuperAdminOrAdmin = role === "SUPERADMIN" || role === "ADMIN";
  const isInventory = rawRole.toLowerCase() === "inventory";

  if (!isSuperAdminOrAdmin) {
    if (isInventory) {
      redirect("/inventory");
    }
    redirect("/operations/quantity");
  }

  const dashboardData = await fetchDashboardData().catch((err) => {
    console.error("[DashboardContent] fetchDashboardData error:", err);
    return {
      kpis: {
        shortageCount: 0,
        activePOCount: 0,
        openPaymentsTotal: 0,
        lastDayConsumptionUnits: 0,
        lastDayConsumptionDate: null,
      },
      inventoryItems: [],
      consumptionHistory: [],
    };
  });

  return (
    <DashboardClientView
      initialKpis={dashboardData.kpis}
      inventoryItems={dashboardData.inventoryItems}
      consumptionHistory={dashboardData.consumptionHistory}
    />
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen items-center justify-center text-white font-bold">
          جاري تحميل البيانات...
        </div>
      }
    >
      <DashboardContent />
    </Suspense>
  );
}
