import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json(
        { error: 'غير مصرح برفع الإيصال بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const formData = await req.formData().catch(() => null);
    const file = formData?.get('file');
    const poNumber = String(formData?.get('poNumber') || 'po').trim();

    if (!file || !(file instanceof File)) {
      return NextResponse.json({ error: 'يرجى تحديد ملف الإيصال أولاً' }, { status: 400 });
    }

    const isImage = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isImage && !isPdf) {
      return NextResponse.json(
        { error: 'صيغة الملف غير مدعومة — يرجى رفع صورة (PNG/JPG/WEBP) أو PDF' },
        { status: 400 }
      );
    }

    const cleanPo = poNumber.replace(/[^a-zA-Z0-9_-]/g, '') || 'po';
    const rawExt =
      file.name && file.name.includes('.')
        ? file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() ||
          (isPdf ? 'pdf' : 'jpg')
        : isPdf
          ? 'pdf'
          : 'jpg';
    const safeRandom = Math.random().toString(36).slice(2, 8);
    const objectPath = `receipts/receipt-${cleanPo}-${Date.now()}-${safeRandom}.${rawExt}`;

    const arrayBuffer = await file.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);
    const contentType = isPdf ? 'application/pdf' : file.type || 'image/jpeg';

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
