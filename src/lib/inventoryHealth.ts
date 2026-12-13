export interface InventoryHealthInput {
  reorder_level?: number | string | null;
  current_stock?: number | string | null;
  main_stock?: number | string | null;
  production_stock?: number | string | null;
  is_admin_only?: boolean | null;
}

export interface InventoryStockHealthResult<T extends InventoryHealthInput> {
  safeItems: T[];
  approachingItems: T[];
  belowMinItems: T[];
  safe: number;
  approaching: number;
  belowMin: number;
  totalTracked: number;
  readinessPercent: number;
}

export function getInventoryRowTotalStock(item: InventoryHealthInput): number {
  if (item.main_stock != null || item.production_stock != null) {
    return Number(item.main_stock ?? 0) + Number(item.production_stock ?? 0);
  }
  return Number(item.current_stock ?? 0);
}

/**
 * Computes unified stock readiness/health buckets for active items (`!is_admin_only` with `reorder_level > 0`):
 * - `belowMin`: totalStock <= reorder_level
 * - `approaching`: reorder_level < totalStock <= reorder_level * 1.2
 * - `safe`: totalStock > reorder_level * 1.2
 * - `readinessPercent`: totalTracked > 0 ? Math.round((safe / totalTracked) * 100) : 0
 */
export function computeInventoryStockHealth<T extends InventoryHealthInput>(
  items: T[]
): InventoryStockHealthResult<T> {
  const safeItems: T[] = [];
  const approachingItems: T[] = [];
  const belowMinItems: T[] = [];

  for (const item of items) {
    if (item.is_admin_only === true) continue;
    const rawReorder = item.reorder_level;
    if (rawReorder === null || rawReorder === undefined || rawReorder === '') continue;
    const reorder = Number(rawReorder);
    if (!Number.isFinite(reorder) || reorder <= 0) continue;

    const stock = getInventoryRowTotalStock(item);
    if (stock <= reorder) {
      belowMinItems.push(item);
    } else if (stock <= reorder * 1.2) {
      approachingItems.push(item);
    } else {
      safeItems.push(item);
    }
  }

  const safe = safeItems.length;
  const approaching = approachingItems.length;
  const belowMin = belowMinItems.length;
  const totalTracked = safe + approaching + belowMin;
  const readinessPercent =
    totalTracked > 0 ? Math.round((safe / totalTracked) * 100) : 0;

  return {
    safeItems,
    approachingItems,
    belowMinItems,
    safe,
    approaching,
    belowMin,
    totalTracked,
    readinessPercent,
  };
}
