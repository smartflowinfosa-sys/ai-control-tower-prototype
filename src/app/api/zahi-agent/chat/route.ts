import { NextRequest, NextResponse } from 'next/server';
import { getSupabaseAdmin } from '@/lib/supabaseAdmin';
import {
  fetchUnifiedConversation,
  getAuthenticatedAgentUser,
  loadZahiAgentSettings,
  runZahiAgentTurn,
} from '@/lib/zahiAgentServer';
import { isZahiAgentReadOnly, type AgentImageAttachment } from '@/lib/zahiAgentTypes';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
]);
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5MB
const MAX_PDF_BYTES = 10 * 1024 * 1024; // 10MB

function normalizeImageMime(rawMime: string, fileName?: string): string {
  const m = String(rawMime || '').trim().toLowerCase();
  if (m === 'image/jpg') return 'image/jpeg';
  if (ALLOWED_IMAGE_MIME_TYPES.has(m)) return m;
  if (m === 'application/pdf') return 'application/pdf';
  const ext = String(fileName || '').split('.').pop()?.toLowerCase() || '';
  if (ext === 'png') return 'image/png';
  if (ext === 'webp') return 'image/webp';
  if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (ext === 'pdf') return 'application/pdf';
  return m;
}

function estimateBase64Bytes(base64Input: string): number {
  const stripped = base64Input.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  const padding = stripped.endsWith('==') ? 2 : stripped.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((stripped.length * 3) / 4) - padding);
}

async function uploadBufferBestEffort(
  supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
  userId: string,
  buffer: Buffer,
  mimeType: string,
  fileName?: string
): Promise<string | null> {
  try {
    const ext =
      mimeType === 'application/pdf'
        ? 'pdf'
        : mimeType === 'image/png'
          ? 'png'
          : mimeType === 'image/webp'
            ? 'webp'
            : 'jpg';
    const safeUserId = userId.replace(/[^a-zA-Z0-9_-]/g, '');
    const safeName = fileName ? `${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}` : `${Date.now()}.${ext}`;
    const objectPath = `zahi-agent/${safeUserId}-${safeName}`;
    const { data, error } = await supabaseAdmin.storage
      .from('invoices')
      .upload(objectPath, buffer, { contentType: mimeType, upsert: true });
    if (error) return null;
    const { data: urlData } = supabaseAdmin.storage
      .from('invoices')
      .getPublicUrl(data?.path || objectPath);
    return urlData?.publicUrl || null;
  } catch {
    return null;
  }
}

export async function GET() {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const [messages, settings] = await Promise.all([
      fetchUnifiedConversation(supabaseAdmin, user, 60),
      loadZahiAgentSettings(supabaseAdmin),
    ]);

    return NextResponse.json({
      success: true,
      readOnly: isZahiAgentReadOnly(),
      messages,
      settings,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'تعذر تحميل سجل المحادثة';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const user = await getAuthenticatedAgentUser();
    if (!user) {
      return NextResponse.json({ success: false, error: 'غير مصرح بالدخول' }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const contentTypeHeader = String(req.headers.get('content-type') || '').toLowerCase();

    let rawPrompt = '';
    const images: AgentImageAttachment[] = [];
    let resolvedAttachmentUrl: string | null = null;

    if (contentTypeHeader.includes('multipart/form-data')) {
      const formData = await req.formData().catch(() => null);
      if (!formData) {
        return NextResponse.json(
          { success: false, error: 'بيانات النموذج (FormData) غير صالحة' },
          { status: 400 }
        );
      }

      rawPrompt = String(formData.get('prompt') || formData.get('message') || '').trim();
      const uploadedEntry = formData.get('file') ?? formData.get('image');

      if (uploadedEntry instanceof File && uploadedEntry.size > 0) {
        const mimeType = normalizeImageMime(uploadedEntry.type, uploadedEntry.name);
        const isImg = ALLOWED_IMAGE_MIME_TYPES.has(mimeType);
        const isPdf = mimeType === 'application/pdf';

        if (!isImg && !isPdf) {
          return NextResponse.json(
            { success: false, error: 'الصيغ المدعومة فقط: JPEG, PNG, WEBP أو PDF.' },
            { status: 400 }
          );
        }
        const maxBytes = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
        if (uploadedEntry.size > maxBytes) {
          return NextResponse.json(
            {
              success: false,
              error: isPdf
                ? 'الحد الأقصى لحجم ملف PDF هو 10 ميجابايت.'
                : 'الحد الأقصى لحجم الصورة المرفقة هو 5 ميجابايت.',
            },
            { status: 400 }
          );
        }

        const buffer = Buffer.from(await uploadedEntry.arrayBuffer());
        const base64Data = buffer.toString('base64');
        const url = await uploadBufferBestEffort(
          supabaseAdmin,
          user.id,
          buffer,
          mimeType,
          uploadedEntry.name
        );
        if (url) resolvedAttachmentUrl = url;

        images.push({
          mimeType,
          base64Data,
          name: uploadedEntry.name,
          url: url || undefined,
        });
      }
    } else {
      const body = await req.json().catch(() => ({}));
      rawPrompt = String(body?.prompt || body?.message || '').trim();

      const rawList: Array<{
        base64?: string;
        base64Data?: string;
        mimeType?: string;
        name?: string;
        url?: string;
      }> = [];

      if (Array.isArray(body?.images)) {
        rawList.push(...body.images);
      }
      if (body?.attachment && typeof body.attachment === 'object') {
        rawList.push(body.attachment);
      }
      if (body?.image && typeof body.image === 'object') {
        rawList.push(body.image);
      } else if (typeof body?.image === 'string' && body.image.trim()) {
        rawList.push({ base64Data: body.image, mimeType: 'image/jpeg' });
      }

      for (const item of rawList) {
        const rawBase64 = String(item?.base64Data || item?.base64 || '').trim();
        if (item?.url && !resolvedAttachmentUrl) {
          resolvedAttachmentUrl = String(item.url).trim();
        }
        if (!rawBase64) continue;

        const dataUrlMimeMatch = rawBase64.match(/^data:([^;]+);base64,/i);
        const mimeType = normalizeImageMime(
          item?.mimeType || dataUrlMimeMatch?.[1] || 'image/jpeg',
          item?.name
        );
        const isImg = ALLOWED_IMAGE_MIME_TYPES.has(mimeType);
        const isPdf = mimeType === 'application/pdf';

        if (!isImg && !isPdf) {
          return NextResponse.json(
            { success: false, error: 'الصيغ المدعومة فقط: JPEG, PNG, WEBP أو PDF.' },
            { status: 400 }
          );
        }

        const byteLen = estimateBase64Bytes(rawBase64);
        const maxBytes = isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES;
        if (byteLen > maxBytes) {
          return NextResponse.json(
            {
              success: false,
              error: isPdf
                ? 'الحد الأقصى لحجم ملف PDF هو 10 ميجابايت.'
                : 'الحد الأقصى لحجم الصورة المرفقة هو 5 ميجابايت.',
            },
            { status: 400 }
          );
        }

        const stripped = rawBase64.replace(/^data:[^;]+;base64,/, '');
        if (!resolvedAttachmentUrl && !item?.url) {
          const uploadedUrl = await uploadBufferBestEffort(
            supabaseAdmin,
            user.id,
            Buffer.from(stripped, 'base64'),
            mimeType,
            item?.name
          );
          if (uploadedUrl) resolvedAttachmentUrl = uploadedUrl;
        }

        images.push({
          mimeType,
          base64Data: stripped,
          name: item?.name,
          url: item?.url || resolvedAttachmentUrl || undefined,
        });
      }
    }

    if (!rawPrompt && images.length === 0 && !resolvedAttachmentUrl) {
      return NextResponse.json(
        { success: false, error: 'يرجى كتابة رسالة أو إرفاق صورة/ملف' },
        { status: 400 }
      );
    }

    const result = await runZahiAgentTurn({
      supabaseAdmin,
      user,
      prompt: rawPrompt,
      channel: 'web',
      images,
      attachmentUrl: resolvedAttachmentUrl,
    });

    const safeReply =
      String(result?.reply || '').trim() ||
      '❓ لم يتضح لي المطلوب بدقة؛ هل تقصد الاستعلام عن استهلاك تاريخ محدد أم تنفيذ إجراء في المخزون؟';

    return NextResponse.json({
      ...result,
      reply: safeReply,
    });
  } catch (err: unknown) {
    console.error('[POST /api/zahi-agent/chat] Error:', err);
    return NextResponse.json(
      {
        success: false,
        reply: '⚠️ حدث عطل مؤقت أثناء جلب البيانات من الخادم، يرجى المحاولة مرة أخرى بعد قليل.',
        error: '⚠️ حدث عطل مؤقت أثناء جلب البيانات من الخادم، يرجى المحاولة مرة أخرى بعد قليل.',
      },
      { status: 500 }
    );
  }
}
