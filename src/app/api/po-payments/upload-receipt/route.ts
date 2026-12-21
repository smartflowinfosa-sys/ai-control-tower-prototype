import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';
import { validateUploadedFileBuffer } from '@/lib/fileUploadValidation';

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json(
        { error: 'غير مصرح برفع الإيصال بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const role = String(session.user.role || '').trim();
    const perms = normalizePermissions(session.user.permissions, session.user.allowed_sections);
    const isAuthorized =
      isAdminRole(role) || role.toUpperCase() === 'FINANCE' || perms.includes('suppliers');
    if (!isAuthorized) {
      return NextResponse.json(
        { error: 'ليس لديك صلاحية رفع إيصالات دفعات الموردين' },
        { status: 403 }
      );
    }

    const formData = await req.formData().catch(() => null);
    const file = formData?.get('file');
    const poNumber = String(formData?.get('poNumber') || 'po').trim();

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'يرجى تحديد ملف الإيصال أولاً' }, { status: 400 });
    }

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const validation = validateUploadedFileBuffer(buffer, file.type, file.name);
    if (!validation.ok) {
      return NextResponse.json({ error: validation.error }, { status: validation.status });
    }

    const cleanPo = poNumber.replace(/[^a-zA-Z0-9_-]/g, '') || 'po';
    const safeRandom = Math.random().toString(36).slice(2, 8);
    const objectPath = `receipts/receipt-${cleanPo}-${Date.now()}-${safeRandom}.${validation.extension}`;
    const contentType = validation.mimeType;

    const supabaseAdmin = getSupabaseAdmin();
    const { data, error } = await supabaseAdmin.storage
      .from('invoices')
      .upload(objectPath, buffer, {
        contentType,
        upsert: true,
      });

    if (error) {
      return NextResponse.json(
        { error: `تعذر رفع الإيصال إلى حاوية invoices: ${error.message}` },
        { status: 500 }
      );
    }

    const storedPath = data?.path || objectPath;
    const { data: publicUrlData } = supabaseAdmin.storage
      .from('invoices')
      .getPublicUrl(storedPath);

    return NextResponse.json({
      success: true,
      publicUrl: publicUrlData.publicUrl,
      bucket: 'invoices',
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر رفع إيصال السداد';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
