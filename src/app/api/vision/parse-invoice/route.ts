import { NextRequest, NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { authOptions } from '@/lib/auth';
import { isAdminRole, normalizePermissions } from '@/lib/permissions';
import { validateUploadedFileBuffer } from '@/lib/fileUploadValidation';

const VISION_MODELS = ['gemini-3.5-flash', 'gemini-flash-lite-latest'] as const;
const VISION_TIMEOUT_MS = 12000;

export async function POST(req: NextRequest) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session?.user) {
      return NextResponse.json(
        { success: false, error: 'غير مصرح بالدخول — يرجى تسجيل الدخول أولاً' },
        { status: 401 }
      );
    }

    const role = String(session.user.role || '').trim();
    const perms = normalizePermissions(session.user.permissions, session.user.allowed_sections);
    const isAuthorized =
      isAdminRole(role) ||
      role.toUpperCase() === 'FINANCE' ||
      perms.includes('operations') ||
      perms.includes('inventory') ||
      perms.includes('suppliers');
    if (!isAuthorized) {
      return NextResponse.json(
        { success: false, error: 'ليس لديك صلاحية تحليل الفواتير' },
        { status: 403 }
      );
    }

    const body = await req.json().catch(() => null);
    const rawBase64 = typeof body?.base64Image === 'string' ? body.base64Image.trim() : '';
    const rawMimeType = typeof body?.mimeType === 'string' ? body.mimeType.trim() : 'image/jpeg';

    if (!rawBase64) {
      return NextResponse.json(
        { success: false, error: 'يرجى إرفاق صورة الفاتورة بصيغة base64' },
        { status: 400 }
      );
    }

    const cleanBase64 = rawBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanBase64, 'base64');
    const fileValidation = validateUploadedFileBuffer(buffer, rawMimeType);
    if (!fileValidation.ok) {
      return NextResponse.json(
        { success: false, error: fileValidation.error },
        { status: fileValidation.status }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: 'خدمة تحليل الفواتير بالذكاء الاصطناعي غير مفعلة حالياً (GEMINI_API_KEY غير مضبوط).',
        },
        { status: 502 }
      );
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const promptInstruction = `
أنت خبير قراءة واستخراج البيانات من فواتير وأوامر إنتاج نظام (تكرار / Tikrar) لمطاعم (زاهي) للوجبات الصحية.
قم بتحليل لقطة الشاشة المرفقة بدقة (OCR + Vision):
1. استخرج رقم الفاتورة أو رمز أمر التشغيل إن وجد.
2. استخرج قائمة وجبات الإنتاج اليومية مع كود الوجبة (meal_code)، اسم الوجبة بالعربي، الاسم بالإنجليزي، التصنيف (فطور، وجبات رئيسية، سلطات، حلى)، والكمية المطلوبة (target_quantity).
3. حدد المحطة المناسبة بالمطبخ والشيف التقديري ومستوى الأولوية.

أجب بصيغة JSON نظيفة فقط بدون أي شروحات، وفق النمط التالي:
{
  "invoiceNumber": "TIKRAR-2026-8812",
  "invoiceDate": "2026-10-28",
  "items": [
    {
      "meal_code": "43022",
      "name": "اسم الوجبة بالعربي",
      "name_en": "Meal Name in English",
      "category": "وجبات رئيسية",
      "target_quantity": 45,
      "calories": 480,
      "dietNotes": "خالٍ من الغلوتين • بروتين عالي",
      "station": "محطة الشوايات والأفران",
      "chef": "الشيف طارق",
      "prep_time": "30 دقيقة",
      "priority": "HIGH"
    }
  ]
}
`;

    let extractedData: {
      invoiceNumber?: string;
      invoiceDate?: string;
      items?: Array<Record<string, unknown>>;
    } | null = null;
    let modelUsed = '';
    let lastModelError = '';

    for (const modelName of VISION_MODELS) {
      let timerId: ReturnType<typeof setTimeout> | undefined;
      try {
        const geminiModel = genAI.getGenerativeModel({ model: modelName });
        const timeoutPromise = new Promise<never>((_, reject) => {
          timerId = setTimeout(
            () => reject(new Error(`Timeout on vision model ${modelName}`)),
            VISION_TIMEOUT_MS
          );
        });

        const resultPromise = geminiModel.generateContent([
          {
            inlineData: {
              data: cleanBase64,
              mimeType: fileValidation.mimeType,
            },
          },
          { text: promptInstruction },
        ]);

        const response = await Promise.race([resultPromise, timeoutPromise]);
        if (timerId) clearTimeout(timerId);

        const responseText = response?.response?.text();
        if (responseText && responseText.trim().length > 0) {
          const cleanedJson = responseText
            .replace(/```json/gi, '')
            .replace(/```/g, '')
            .trim();
          const parsed = JSON.parse(cleanedJson);
          if (parsed && Array.isArray(parsed.items) && parsed.items.length > 0) {
            extractedData = parsed;
            modelUsed = `Google Gemini (${modelName})`;
            break;
          }
          lastModelError = 'لم يتم العثور على بنود واضحة داخل صورة الفاتورة';
        }
      } catch (modelErr: unknown) {
        if (timerId) clearTimeout(timerId);
        lastModelError = modelErr instanceof Error ? modelErr.message : String(modelErr);
        console.warn(`[parse-invoice] Vision model ${modelName} failed:`, lastModelError);
      }
    }

    if (!extractedData || !Array.isArray(extractedData.items) || extractedData.items.length === 0) {
      const isUnreadable = lastModelError.includes('بنود واضحة');
      return NextResponse.json(
        {
          success: false,
          error: isUnreadable
            ? 'تعذر استخراج بنود واضحة من الصورة. يرجى رفع صورة فاتورة واضحة ومقروءة.'
            : 'تعذر تحليل الفاتورة حالياً عبر خدمة الذكاء الاصطناعي. يرجى المحاولة مرة أخرى.',
        },
        { status: isUnreadable ? 422 : 502 }
      );
    }

    const totalQuantity = extractedData.items.reduce(
      (sum: number, it) => sum + (Number(it.target_quantity) || 0),
      0
    );

    return NextResponse.json({
      success: true,
      modelUsed,
      invoiceNumber: extractedData.invoiceNumber || `TIKRAR-${Date.now().toString().slice(-6)}`,
      invoiceDate: extractedData.invoiceDate || new Date().toISOString().split('T')[0],
      totalItems: extractedData.items.length,
      totalQuantity,
      items: extractedData.items,
    });
  } catch (error: unknown) {
    console.error('[parse-invoice] Error:', error);
    const msg = error instanceof Error ? error.message : 'حدث خطأ داخلي أثناء تحليل الفاتورة';
    return NextResponse.json({ success: false, error: msg }, { status: 500 });
  }
}
