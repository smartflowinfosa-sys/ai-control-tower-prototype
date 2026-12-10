import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { getSupabaseAdmin } from "@/lib/supabaseAdmin";
import bcrypt from "bcryptjs";
import { isMissingColumnSupabaseError, normalizeTelegramFields } from "@/lib/telegramLinking";
import { normalizePermissions } from "@/lib/permissions";
import { logSessionAuditAction } from "@/lib/auditLog";

const BASE_PROFILE_COLS = [
  "id",
  "username",
  "role",
  "name_ar",
  "name_en",
  "email",
  "job_title",
  "preferred_language",
  "created_at",
];
const OPTIONAL_PROFILE_COLS = [
  "permissions",
  "allowed_sections",
  "telegram_chat_id",
  "telegram_username",
  "telegram_link_code",
  "telegram_link_expires_at",
];

function extractMissingProfileCol(message: string): string | null {
  const m1 = message.match(/column\s+(?:\w+\.)?(\w+)\s+does not exist/i);
  if (m1?.[1]) return m1[1];
  const m2 = message.match(/Could not find the '(\w+)' column/i);
  if (m2?.[1]) return m2[1];
  return null;
}

async function runProfileQueryWithColumnFallback(
  runner: (selectCols: string) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>
) {
  let optional = [...OPTIONAL_PROFILE_COLS];
  let lastData: Record<string, unknown> | null = null;
  let lastError: { code?: string; message?: string } | null = null;

  for (let attempt = 0; attempt <= 6; attempt++) {
    const cols = [...BASE_PROFILE_COLS, ...optional].join(", ");
    const res = await runner(cols);
    lastData = (res.data as Record<string, unknown> | null) ?? null;
    lastError = res.error;
    if (!lastError) break;

    if (isMissingColumnSupabaseError(lastError)) {
      const missingCol = extractMissingProfileCol(lastError.message || "");
      if (missingCol && optional.includes(missingCol)) {
        optional = optional.filter((c) => c !== missingCol);
        continue;
      }
      optional = [];
      continue;
    }
    break;
  }

  return { data: lastData, error: lastError };
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user || (!session.user.id && !(session.user as any).username)) {
      return NextResponse.json({ error: "غير مصرح بالدخول" }, { status: 401 });
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: user, error } = await runProfileQueryWithColumnFallback((selectCols) => {
      const q = supabaseAdmin.from("app_users").select(selectCols);
      return (
        session.user.id
          ? q.eq("id", session.user.id)
          : q.ilike("username", String((session.user as any).username || "").trim())
      ).single();
    });

    if (error || !user) {
      console.error("[Profile API GET] Error querying user:", error);
      return NextResponse.json({ error: "تعذر العثور على بيانات المستخدم" }, { status: 404 });
    }

    const enrichedUser = {
      ...user,
      permissions: normalizePermissions(user.permissions, user.allowed_sections),
      ...normalizeTelegramFields(user),
    };

    return NextResponse.json({ user: enrichedUser });
  } catch (error: any) {
    console.error("[Profile API GET] Exception:", error);
    return NextResponse.json({ error: "خطأ في الخادم الداخلي" }, { status: 500 });
  }
}

export async function PUT(req: Request) {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user || (!session.user.id && !(session.user as any).username)) {
      return NextResponse.json({ error: "غير مصرح بالدخول" }, { status: 401 });
    }

    const body = await req.json();
    const { name_ar, name_en, email, preferred_language, new_password } = body;

    // Security enforcement: strictly reject any attempt to alter protected fields.
    const PROTECTED_FIELDS = ["role", "job_title", "department", "username", "id", "created_at"];
    const attemptedForbidden = PROTECTED_FIELDS.filter((field) => field in body);
    if (attemptedForbidden.length > 0) {
      return NextResponse.json(
        {
          error: `لا يُسمح بتعديل الحقول المحمية للنظام (${attemptedForbidden.join(", ")})`,
          code: "PROTECTED_FIELD_VIOLATION",
          protectedFields: attemptedForbidden,
        },
        { status: 403 }
      );
    }

    // Security enforcement: strictly whitelist editable fields.
    const updatePayload: Record<string, any> = {};

    if (typeof name_ar === "string") {
      updatePayload.name_ar = name_ar.trim();
    }
    if (typeof name_en === "string") {
      updatePayload.name_en = name_en.trim();
    }
    if (typeof email === "string") {
      const cleanEmail = email.trim();
      if (cleanEmail.length > 0 && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return NextResponse.json(
          { error: "صيغة البريد الإلكتروني غير صالحة" },
          { status: 400 }
        );
      }
      updatePayload.email = cleanEmail;
    }
    if (preferred_language !== undefined) {
      if (preferred_language === "ar" || preferred_language === "en") {
        updatePayload.preferred_language = preferred_language;
      } else {
        return NextResponse.json(
          { error: "لغة غير مدعومة (يجب أن تكون ar أو en)" },
          { status: 400 }
        );
      }
    }

    // Optional password update: hash with bcryptjs before saving
    if (typeof new_password === "string" && new_password.trim().length > 0) {
      const cleanPassword = new_password.trim();
      if (cleanPassword.length < 4) {
        return NextResponse.json(
          { error: "كلمة المرور يجب أن لا تقل عن 4 خانات" },
          { status: 400 }
        );
      }
      const hashedPassword = await bcrypt.hash(cleanPassword, 10);
      updatePayload.password = hashedPassword;
    }

    if (Object.keys(updatePayload).length === 0) {
      return NextResponse.json(
        { error: "لم يتم تقديم أي حقول قابلة للتحديث" },
        { status: 400 }
      );
    }

    const supabaseAdmin = getSupabaseAdmin();
    const { data: updatedUser, error: updateError } = await runProfileQueryWithColumnFallback(
      (selectCols) => {
        const q = supabaseAdmin.from("app_users").update(updatePayload);
        const filtered = session.user.id
          ? q.eq("id", session.user.id)
          : q.ilike("username", String((session.user as any).username || "").trim());
        return filtered.select(selectCols).single();
      }
    );

    if (updateError || !updatedUser) {
      console.error("[Profile API PUT] Supabase update error:", updateError);
      return NextResponse.json(
        { error: "فشل حفظ التعديلات في قاعدة البيانات" },
        { status: 500 }
      );
    }

    await logSessionAuditAction(session, {
      module: "auth",
      action_type: "update",
      entity_ref: String((updatedUser as { username?: string })?.username || (session.user as { username?: string })?.username || session.user.id || ""),
      summary_ar: updatePayload.password
        ? "تحديث الملف الشخصي وتغيير كلمة المرور"
        : "تحديث بيانات الملف الشخصي",
      details: {
        updated_fields: Object.keys(updatePayload).map((k) => (k === "password" ? "password_changed" : k)),
      },
    });

    return NextResponse.json({
      success: true,
      message: "تم تحديث الملف الشخصي بنجاح",
      user: {
        ...updatedUser,
        permissions: normalizePermissions(updatedUser.permissions, updatedUser.allowed_sections),
        ...normalizeTelegramFields(updatedUser),
      },
    });
  } catch (error: any) {
    console.error("[Profile API PUT] Exception:", error);
    return NextResponse.json(
      { error: "حدث خطأ أثناء معالجة الطلب" },
      { status: 500 }
    );
  }
}
