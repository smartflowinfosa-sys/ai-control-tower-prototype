import { Suspense } from 'react';
import { connection } from 'next/server';
import { unstable_cache } from 'next/cache';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { isAdminRole } from '@/lib/permissions';
import { SupabasePurchaseOrder, SupabaseInventoryItem, fetchInventoryItems } from '@/lib/supabaseService';
import { fetchPurchaseOrdersServer } from '@/lib/purchaseOrdersServer';
import InventoryClient from './InventoryClient';

function InventorySkeleton() {
  return (
    <div className="page-shell w-full mx-auto space-y-6 font-sans animate-pulse">
      <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-6 h-24" />
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-5 h-28" />
        <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-5 h-28" />
        <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-5 h-28" />
        <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-5 h-28" />
      </div>
      <div className="bg-white/[0.02] backdrop-blur-md border border-white/10 rounded-2xl p-6 h-96" />
    </div>
  );
}

const getCachedPurchaseOrders = unstable_cache(
  async () => fetchPurchaseOrdersServer(),
  ['purchase-orders-list'],
  { revalidate: 60, tags: ['purchase-orders'] }
);

async function InventoryContent() {
  await connection();

  const session = (await getServerSession(authOptions)) as {
    user?: { role?: unknown };
  } | null;
  const isAdmin = isAdminRole(String(session?.user?.role || '').trim().toUpperCase());

  let initialPurchaseOrders: SupabasePurchaseOrder[] = [];
  let initialItems: SupabaseInventoryItem[] = [];

  try {
    const [pos, items] = await Promise.all([
      getCachedPurchaseOrders().catch((err) => {
        console.warn('Failed to fetch purchase orders from Supabase:', err);
        return [];
      }),
      fetchInventoryItems({ includeAdminOnly: isAdmin }).catch((err) => {
        console.warn('Failed to fetch inventory items from Supabase:', err);
        return [];
      }),
    ]);
    initialPurchaseOrders = pos;
    initialItems = items;
  } catch (err: unknown) {
    console.warn('Failed to load initial purchase orders:', err);
  }

  return (
    <InventoryClient
      initialItems={initialItems}
      initialPurchaseOrders={initialPurchaseOrders}
      initialIsAdmin={isAdmin}
    />
  );
}

export default function InventoryPage() {
  return (
    <Suspense fallback={<InventorySkeleton />}>
      <InventoryContent />
    </Suspense>
  );
}
