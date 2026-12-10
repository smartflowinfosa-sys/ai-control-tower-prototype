import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { revalidatePath, revalidateTag } from 'next/cache';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole } from '@/lib/permissions';
import { logSessionAuditAction } from '@/lib/auditLog';

/**
 * PATCH /api/inventory/visibility
 * Strictly restricted to ADMIN / SUPERADMIN.
 * Toggles `is_admin_only` on `public.inventory_items` (e.g., activating staging items P12/P13).
 */
export async function PATCH(req: NextRequest) {
  try {
    const session = (await getServerSession(authOptions)) as {
      user?: Record<string, unknown>;
    } | null;

    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'يجب تسجيل الدخول أولاً' },
        { status: 401 }
      );
    }

    const role = String(session.user.role || '').trim().toUpperCase();
    if (!isAdminRole(role)) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح لك بتعديل ظهور أصناف المخزون (للإدارة فقط)' },
        { status: 403 }
      );
    }

    const body = (await req.json().catch(() => null)) as {
      item_code?: unknown;
      is_admin_only?: unknown;
    } | null;

    const itemCode = String(body?.item_code || '').trim().toUpperCase();
    if (!itemCode) {
      return NextResponse.json(
        { success: false, error: 'رمز الصنف (item_code) مطلوب' },
        { status: 400 }
      );
    }

    const nextIsAdminOnly =
      typeof body?.is_admin_only === 'boolean' ? body.is_admin_only : false;

    const supabaseAdmin = getSupabaseAdmin();

    const { data: existing, error: fetchErr } = await supabaseAdmin
      .from('inventory_items')
      .select('item_code, item_name_ar, is_admin_only')
      .eq('item_code', itemCode)
      .maybeSingle();

    if (fetchErr) {
      return NextResponse.json(
        { success: false, error: fetchErr.message || 'تعذر التحقق من الصنف' },
        { status: 500 }
      );
    }

    if (!existing) {
      return NextResponse.json(
        { success: false, error: `الصنف (${itemCode}) غير موجود في المخزون` },
        { status: 404 }
      );
    }

    const { data: updated, error: updateErr } = await supabaseAdmin
      .from('inventory_items')
      .update({ is_admin_only: nextIsAdminOnly })
      .eq('item_code', itemCode)
      .select('*')
      .maybeSingle();

    if (updateErr || !updated) {
      return NextResponse.json(
        { success: false, error: updateErr?.message || 'فشل تحديث حالة ظهور الصنف' },
        { status: 500 }
      );
    }

    const itemNameAr = String(updated.item_name_ar || existing.item_name_ar || itemCode);
    await logSessionAuditAction(session, {
      module: 'inventory',
      action_type: 'update',
      entity_ref: itemCode,
      summary_ar: nextIsAdminOnly
        ? `إخفاء الصنف (${itemCode} - ${itemNameAr}) عن الفريق (قيد التجهيز للإدارة فقط)`
        : `تفعيل وإظهار الصنف (${itemCode} - ${itemNameAr}) للفريق ودورة الاستهلاك`,
      details: {
        item_code: itemCode,
        item_name_ar: itemNameAr,
        previous_is_admin_only: Boolean(existing.is_admin_only),
        new_is_admin_only: nextIsAdminOnly,
      },
    });

    try {
      revalidateTag('inventory-items', 'max');
      revalidatePath('/');
      revalidatePath('/inventory');
      revalidatePath('/operations/inventory');
      revalidatePath('/suppliers');
      revalidatePath('/office-360');
    } catch (revalErr) {
      console.warn('[PATCH /api/inventory/visibility] revalidatePath warning:', revalErr);
    }

    return NextResponse.json({
      success: true,
      item: updated,
      message: nextIsAdminOnly
        ? `تم وضع الصنف (${itemCode}) قيد التجهيز للإدارة فقط`
        : `تم تفعيل وإظهار الصنف (${itemCode}) للفريق بنجاح`,
    });
  } catch (err: unknown) {
    console.error('[PATCH /api/inventory/visibility] Unexpected error:', err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : 'حدث خطأ غير متوقع',
      },
      { status: 500 }
    );
  }
}
