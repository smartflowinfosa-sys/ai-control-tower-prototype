import { NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import { getAuthenticatedAgentUser } from '@/lib/zahiAgentServer';

export async function POST(req: Request) {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const formData = await req.formData().catch(() => null);
    const file = formData?.get('file');
    if (!file || !(file instanceof File)) {
      return NextResponse.json({ success: false, error: 'يرجى إرفاق صورة أو ملف PDF' }, { status: 400 });
    }

    const isImage = file.type.startsWith('image/');
    const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
    if (!isImage && !isPdf) {
      return NextResponse.json(
        { success: false, error: 'الصيغ المدعومة فقط هي الصور (PNG/JPG/WEBP) وملفات PDF.' },
        { status: 400 }
      );
    }

    if (file.size > 10 * 1024 * 1024) {
      return NextResponse.json(
        { success: false, error: 'الحد الأقصى لحجم الملف المرفق هو 10 ميجابايت.' },
        { status: 400 }
      );
    }

    const rawExt =
      file.name.includes('.')
        ? file.name.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || (isPdf ? 'pdf' : 'jpg')
        : isPdf
          ? 'pdf'
          : 'jpg';
    const randomPart = Math.random().toString(36).slice(2, 8);
    const safeUserId = user.id.replace(/[^a-zA-Z0-9_-]/g, '');
    const objectPath = `zahi-agent/${safeUserId}-${Date.now()}-${randomPart}.${rawExt}`;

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
        { success: false, error: `تعذر رفع الملف إلى حاوية invoices: ${error.message}` },
        { status: 500 }
      );
    }

    const storedPath = data?.path || objectPath;
    const { data: urlData } = supabaseAdmin.storage.from('invoices').getPublicUrl(storedPath);

    return NextResponse.json({
      success: true,
      url: urlData.publicUrl,
      mimeType: contentType,
      name: file.name,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'فشل رفع المرفق';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
