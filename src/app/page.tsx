import { Suspense } from "react";
import { connection } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import { isClosedOrArchivedPO } from "@/lib/poAuth";
import { isAdminRole, normalizePermissions, getFirstAllowedHref } from "@/lib/permissions";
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

  const matchedPaymentIds = new Set<string>();
  let totalRemaining = 0;

  // Strictly match SuppliersClient.tsx: Remaining Due equals open/pending rows in po_payments
  // (never double-counting archived POs that already have entries or were consolidated into po_payments).
  for (const sup of suppliersRows) {
    const supId = String(sup.id || "").trim();
    if (!supId) continue;

    const supplierPOs = poRows.filter((po) => String(po.supplier_id || "").trim() === supId);
    const supplierPoNumbers = new Set<string>();
    for (const po of supplierPOs) {
      const poNum = String(po.po_number || "").trim();
      if (poNum) supplierPoNumbers.add(poNum);
    }

    const supplierPayments = paymentRows.filter((pay) => {
      const paySupId = String(pay.supplier_id || "").trim();
      const payPoNum = String(pay.po_number || "").trim();
      return (paySupId && paySupId === supId) || (Boolean(payPoNum) && supplierPoNumbers.has(payPoNum));
    });
    for (const [idx, pay] of supplierPayments.entries()) {
      matchedPaymentIds.add(String(pay.id || `pay-${supId}-${idx}`));
    }

    const openInstallmentsSum = Number(
      supplierPayments
        .filter((pay) => !isPaidStatus(pay.status) && Number(pay.amount) > 0.005)
        .reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0)
        .toFixed(2)
    );

    totalRemaining += openInstallmentsSum;
  }

  // Include any unmatched open rows in po_payments so totals stay reconciled
  const unmatchedOpenSum = paymentRows
    .filter((pay, idx) => {
      const pid = String(pay.id || `orphan-pay-${idx}`);
      if (matchedPaymentIds.has(pid)) return false;
      return !isPaidStatus(pay.status) && Number(pay.amount) > 0.005;
    })
    .reduce((sum, pay) => sum + (Number(pay.amount) || 0), 0);

  return Number((totalRemaining + unmatchedOpenSum).toFixed(2));
}

function getRowTotalStock(row: Record<string, unknown>): number {
  const hasSplit = row.main_stock != null || row.production_stock != null;
  if (hasSplit) {
    return Number(row.main_stock ?? 0) + Number(row.production_stock ?? 0);
  }
  return Number(row.current_stock ?? 0);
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

  const rawInvRows = (invRes.data || []) as Array<Record<string, unknown>>;
  const hiddenAdminCodes = new Set(
    rawInvRows
      .filter((row) => row.is_admin_only === true)
      .map((row) => String(row.item_code || "").trim().toUpperCase())
      .filter(Boolean)
  );
  // Strictly exclude staging items (is_admin_only === true) from ALL KPIs, health gauges & alerts
  const invRows = rawInvRows.filter((row) => row.is_admin_only !== true);
  const poRows = (poRes.data || []) as Array<Record<string, unknown>>;
  const payRows = (payRes.data || []) as Array<Record<string, unknown>>;
  const supRows = (supRes.data || []) as Array<Record<string, unknown>>;
  const rawHistRows = (histRes.data || []) as Array<Record<string, unknown>>;
  const histRows = rawHistRows.filter(
    (row) => !hiddenAdminCodes.has(String(row.item_code || "").trim().toUpperCase())
  );

  // Card 1: نواقص المخزون (active items only, valid reorder_level > 0 and total_stock <= reorder_level)
  const shortageCount = invRows.filter((row) => {
    const rawReorder = row.reorder_level;
    if (rawReorder === null || rawReorder === undefined || rawReorder === "") return false;
    const reorderLevel = Number(rawReorder);
    if (!Number.isFinite(reorderLevel) || reorderLevel <= 0) return false;
    const totalStock = getRowTotalStock(row);
    return totalStock <= reorderLevel;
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
    current_stock: getRowTotalStock(row),
    reorder_level:
      row.reorder_level !== null && row.reorder_level !== undefined && row.reorder_level !== ""
        ? Number(row.reorder_level)
        : null,
    is_admin_only: Boolean(row.is_admin_only),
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

  const sessionUser = session.user as {
    id?: string;
    username?: string | null;
    role?: string;
    permissions?: string[] | null;
    allowed_sections?: string[] | null;
  } | undefined;
  const rawRole = sessionUser?.role || "";
  const isSuperAdminOrAdmin = isAdminRole(rawRole);

  if (!isSuperAdminOrAdmin) {
    let effectivePerms = normalizePermissions(
      sessionUser?.permissions,
      sessionUser?.allowed_sections
    );

    // Check latest permissions directly from Supabase so admin updates take effect immediately
    try {
      const supabaseAdmin = getSupabaseAdmin();
      const userId = String(sessionUser?.id || "").trim();
      const username = String(sessionUser?.username || "").trim();
      let dbRow: Record<string, unknown> | null = null;
      if (userId) {
        const res = await supabaseAdmin.from("app_users").select("*").eq("id", userId).maybeSingle();
        if (!res.error && res.data) dbRow = res.data as Record<string, unknown>;
      } else if (username) {
        const res = await supabaseAdmin
          .from("app_users")
          .select("*")
          .ilike("username", username.replace(/[%_\\]/g, "\\$&"))
          .maybeSingle();
        if (!res.error && res.data) dbRow = res.data as Record<string, unknown>;
      }
      if (dbRow) {
        effectivePerms = normalizePermissions(dbRow.permissions, dbRow.allowed_sections);
      }
    } catch {
      // Fallback to session permissions
    }

    if (!effectivePerms.includes("dashboard")) {
      redirect(getFirstAllowedHref(rawRole, effectivePerms));
    }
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
