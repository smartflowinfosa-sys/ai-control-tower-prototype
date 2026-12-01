import { NextResponse } from 'next/server';
import { revalidatePath, revalidateTag } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { sendDeliveryProofToN8n } from '@/lib/deliveryWebhook';

const ARRIVED_STATUS = 'وصل المستودع';
const BUCKET_NAME = 'delivery-proofs';

function getServerSupabase() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL || '';
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    '';
  if (!url || !key) {
    throw new Error('Missing Supabase URL or API key');
  }
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

function formatEnglishTimestamp(iso: string): string {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Riyadh',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(d);
    const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
    const hourRaw = get('hour');
    const hour = hourRaw === '24' ? '00' : hourRaw;
    return `${get('year')}-${get('month')}-${get('day')} ${hour}:${get('minute')}`;
  } catch {
    return iso;
  }
}

function escapeHtml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendAdminArrivalAlertEmail(params: {
  recipients: string[];
  poNumbers: string[];
  supplierName: string;
  items: Array<{ itemCode: string; itemName: string; quantity: number }>;
  arrivedAtIso: string;
  gps: string | null;
  photoUrl: string;
}): Promise<boolean> {
  if (params.recipients.length === 0) return false;

  const poLabel = params.poNumbers.join(' / ');
  const formattedTime = formatEnglishTimestamp(params.arrivedAtIso);
  const mapsUrl = params.gps ? `https://maps.google.com/?q=${encodeURIComponent(params.gps)}` : null;

  const itemsHtml = params.items
    .map(
      (it) =>
        `<li style="margin:4px 0;"><strong>${escapeHtml(it.itemName)}</strong> (${escapeHtml(
          it.itemCode
        )}) — الكمية: <strong>${it.quantity}</strong></li>`
    )
    .join('');

  const subject = `تأكيد وصول شحنة للمستودع — طلب شراء (${poLabel}) | ${params.supplierName}`;
  const html = `
    <div dir="rtl" style="font-family: Tahoma, Arial, sans-serif; background:#0b111b; color:#f8fafc; padding:24px; border-radius:16px; max-width:640px; margin:auto;">
      <h2 style="margin:0 0 12px; color:#34d399;">وصلت الشحنة إلى المستودع</h2>
      <p style="margin:0 0 16px; color:#cbd5e1;">قام السائق بتأكيد وصول الشحنة وإرفاق صورة الإثبات عبر رابط التسليم:</p>
      <table style="width:100%; border-collapse:collapse; margin-bottom:16px; background:#111827; border-radius:10px;">
        <tr>
          <td style="padding:10px 14px; color:#94a3b8; border-bottom:1px solid #1f2937;">رقم أمر الشراء</td>
          <td style="padding:10px 14px; font-weight:bold; color:#ffffff; border-bottom:1px solid #1f2937;" dir="ltr">${escapeHtml(poLabel)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px; color:#94a3b8; border-bottom:1px solid #1f2937;">المورد</td>
          <td style="padding:10px 14px; font-weight:bold; color:#ffffff; border-bottom:1px solid #1f2937;">${escapeHtml(params.supplierName)}</td>
        </tr>
        <tr>
          <td style="padding:10px 14px; color:#94a3b8; border-bottom:1px solid #1f2937;">وقت الوصول</td>
          <td style="padding:10px 14px; font-weight:bold; color:#38bdf8; border-bottom:1px solid #1f2937;" dir="ltr">${escapeHtml(formattedTime)}</td>
        </tr>
        ${
          mapsUrl
            ? `<tr>
                <td style="padding:10px 14px; color:#94a3b8;">الموقع (GPS)</td>
                <td style="padding:10px 14px;">
                  <a href="${mapsUrl}" target="_blank" style="color:#34d399; font-weight:bold; text-decoration:underline;">
                    فتح الموقع في خرائط Google (${escapeHtml(params.gps || '')})
                  </a>
                </td>
              </tr>`
            : ''
        }
      </table>

      <div style="margin-bottom:16px;">
        <div style="font-weight:bold; margin-bottom:6px; color:#e2e8f0;">الأصناف المتوقعة في الشحنة:</div>
        <ul style="margin:0; padding-right:20px; color:#cbd5e1;">${itemsHtml}</ul>
      </div>

      <div style="margin-top:16px;">
        <div style="font-weight:bold; margin-bottom:8px; color:#e2e8f0;">صورة البضاعة عند الوصول:</div>
        <a href="${escapeHtml(params.photoUrl)}" target="_blank" style="display:inline-block; margin-bottom:10px; color:#38bdf8; font-weight:bold;">
          فتح الصورة بالحجم الكامل
        </a>
        <br />
        <img src="${escapeHtml(params.photoUrl)}" alt="Delivery Proof Photo" style="max-width:100%; border-radius:12px; border:1px solid #334155;" />
      </div>
    </div>
  `;

  // 1) Try Resend API if RESEND_API_KEY is configured
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const fromEmail =
        (process.env.RESEND_FROM_EMAIL || '').trim() || 'Zahi Control Tower <onboarding@resend.dev>';
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: params.recipients,
          subject,
          html,
        }),
      });
      if (res.ok) return true;
      const errBody = await res.text().catch(() => '');
      console.warn('[delivery/confirm] Resend email failed:', res.status, errBody);
    } catch (err) {
      console.warn('[delivery/confirm] Resend error:', err);
    }
  }

  // 2) Try SMTP via nodemailer if configured in .env (optional dynamic import)
  const smtpHost = (process.env.SMTP_HOST || '').trim();
  const smtpUser = (process.env.SMTP_USER || '').trim();
  const smtpPass = (process.env.SMTP_PASS || '').trim();
  const smtpPort = Number(process.env.SMTP_PORT || 587);

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const dynamicImport = new Function('m', 'return import(m)') as (
        mod: string
      ) => Promise<{
        default?: { createTransport: (opts: unknown) => { sendMail: (mail: unknown) => Promise<unknown> } };
        createTransport?: (opts: unknown) => { sendMail: (mail: unknown) => Promise<unknown> };
      }>;
      const nodemailerMod = await dynamicImport('nodemailer');
      const createTransport = nodemailerMod.default?.createTransport || nodemailerMod.createTransport;
      if (createTransport) {
        const transporter = createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpPort === 465,
          auth: { user: smtpUser, pass: smtpPass },
        });
        await transporter.sendMail({
          from: (process.env.SMTP_FROM || smtpUser).trim(),
          to: params.recipients.join(', '),
          subject,
          html,
        });
        return true;
      }
    } catch (err) {
      console.warn('[delivery/confirm] SMTP / nodemailer skipped:', err);
    }
  }

  return false;
}

export async function POST(req: Request) {
  try {
    const formData = await req.formData();
    let rawToken = String(formData.get('token') || '');
    try {
      rawToken = decodeURIComponent(rawToken);
    } catch {
      // keep rawToken
    }
    const token = rawToken.trim().replace(/[,()]/g, '');
    const gpsRaw = String(formData.get('gps') || '').trim();
    const photoEntry = formData.get('photo');

    if (!token) {
      return NextResponse.json({ error: 'رمز التوصيل (token) مطلوب' }, { status: 400 });
    }

    if (!photoEntry || typeof photoEntry === 'string') {
      return NextResponse.json(
        { error: 'يرجى التقاط صورة البضاعة أولاً / Please capture a delivery photo first' },
        { status: 400 }
      );
    }

    const photoFile = photoEntry as File;
    if (photoFile.size <= 0) {
      return NextResponse.json({ error: 'ملف الصورة فارغ' }, { status: 400 });
    }

    const supabase = getServerSupabase();

    // 1) Look up matching PO rows by po_number OR delivery_token (case-insensitive)
    let { data: matchingRows, error: fetchErr } = await supabase
      .from('purchase_orders')
      .select('*')
      .or(`po_number.ilike.${token},delivery_token.ilike.${token}`);

    if (fetchErr && /delivery_token/i.test(fetchErr.message || '')) {
      const fallback = await supabase
        .from('purchase_orders')
        .select('*')
        .ilike('po_number', token);
      matchingRows = fallback.data;
      fetchErr = fallback.error;
    }

    if (fetchErr) {
      return NextResponse.json(
        { error: `تعذر التحقق من أمر الشراء: ${fetchErr.message}` },
        { status: 500 }
      );
    }

    if (!matchingRows || matchingRows.length === 0) {
      return NextResponse.json(
        { error: 'رابط إثبات الوصول غير صالح أو منتهي / Invalid delivery link' },
        { status: 404 }
      );
    }

    const rowsTyped = matchingRows as Array<{
      po_number: string;
      supplier_id?: string | null;
      inventory_item_code?: string | null;
      quantity?: number | null;
      arrived_at?: string | null;
      arrival_photo_url?: string | null;
      items?: Array<Record<string, unknown>> | null;
    }>;

    const alreadyArrived = rowsTyped.find((r) => Boolean(r.arrived_at));
    if (alreadyArrived) {
      return NextResponse.json(
        {
          success: true,
          alreadyConfirmed: true,
          arrived_at: alreadyArrived.arrived_at,
          arrival_photo_url: alreadyArrived.arrival_photo_url,
          emailSent: false,
        },
        { status: 200 }
      );
    }

    // 2) Ensure bucket exists and upload photo to `delivery-proofs`
    await supabase.storage
      .createBucket(BUCKET_NAME, { public: true })
      .catch(() => undefined);

    const safeFileToken = token.replace(/[^a-zA-Z0-9_-]/g, '_');
    const fileName = `${safeFileToken}-${Date.now()}.jpg`;
    const arrayBuffer = await photoFile.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    const { error: uploadErr } = await supabase.storage
      .from(BUCKET_NAME)
      .upload(fileName, buffer, {
        contentType: photoFile.type || 'image/jpeg',
        upsert: true,
      });

    if (uploadErr) {
      return NextResponse.json(
        { error: `تعذر رفع صورة الوصول: ${uploadErr.message}` },
        { status: 500 }
      );
    }

    const { data: publicUrlData } = supabase.storage
      .from(BUCKET_NAME)
      .getPublicUrl(fileName);
    const publicUrl = publicUrlData.publicUrl;

    const arrivedAtIso = new Date().toISOString();
    const cleanGps = gpsRaw && /^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(gpsRaw)
      ? gpsRaw.replace(/\s+/g, '')
      : null;

    // 3) Update all matching purchase_orders rows
    const { error: updateErr } = await supabase
      .from('purchase_orders')
      .update({
        arrival_photo_url: publicUrl,
        arrival_gps: cleanGps,
        arrived_at: arrivedAtIso,
        status: ARRIVED_STATUS,
      })
      .or(`po_number.ilike.${token},delivery_token.ilike.${token}`);

    if (updateErr) {
      return NextResponse.json(
        { error: `تعذر تحديث حالة أمر الشراء: ${updateErr.message}` },
        { status: 500 }
      );
    }

    // Best-effort persist into optional photo columns and items JSONB metadata so the URL is always retrievable
    await Promise.all([
      supabase
        .from('purchase_orders')
        .update({ delivery_photo_url: publicUrl })
        .or(`po_number.ilike.${token},delivery_token.ilike.${token}`)
        .then(() => undefined, () => undefined),
      supabase
        .from('purchase_orders')
        .update({ photo_url: publicUrl })
        .or(`po_number.ilike.${token},delivery_token.ilike.${token}`)
        .then(() => undefined, () => undefined),
      ...(Array.isArray(rowsTyped[0]?.items) && rowsTyped[0].items.length > 0
        ? [
            supabase
              .from('purchase_orders')
              .update({
                items: rowsTyped[0].items.map((it, idx) =>
                  idx === 0
                    ? {
                        ...it,
                        arrival_photo_url: publicUrl,
                        delivery_photo_url: publicUrl,
                        photo_url: publicUrl,
                      }
                    : it
                ),
              })
              .or(`po_number.ilike.${token},delivery_token.ilike.${token}`)
              .then(() => undefined, () => undefined),
          ]
        : []),
    ]);

    revalidateTag('purchase-orders', 'max');
    revalidatePath('/suppliers');

    // 4) Gather supplier name, item names, and admin emails
    let supplierName = 'المورد المعتمد';
    const supIds = Array.from(
      new Set(rowsTyped.map((r) => String(r.supplier_id || '').trim()).filter(Boolean))
    );
    if (supIds.length > 0) {
      const { data: supRows } = await supabase
        .from('suppliers')
        .select('id, name_ar, name_en')
        .in('id', supIds);
      if (Array.isArray(supRows) && supRows.length > 0) {
        const s = supRows[0] as { name_ar?: string | null; name_en?: string | null };
        supplierName = s.name_ar || s.name_en || supplierName;
      }
    }

    const itemCodes = Array.from(
      new Set(
        rowsTyped
          .map((r) => String(r.inventory_item_code || '').trim().toUpperCase())
          .filter(Boolean)
      )
    );
    const itemNameMap = new Map<string, string>();
    if (itemCodes.length > 0) {
      const { data: invRows } = await supabase
        .from('inventory_items')
        .select('item_code, item_name_ar')
        .in('item_code', itemCodes);
      if (Array.isArray(invRows)) {
        for (const inv of invRows as Array<{ item_code?: string; item_name_ar?: string }>) {
          if (inv.item_code && inv.item_name_ar) {
            itemNameMap.set(inv.item_code.toUpperCase(), inv.item_name_ar);
          }
        }
      }
    }

    const recipientsSet = new Set<string>();
    const envAlertEmail = (process.env.ADMIN_ALERT_EMAIL || '').trim();
    if (envAlertEmail && envAlertEmail.includes('@')) {
      envAlertEmail
        .split(/[,;\s]+/)
        .map((e) => e.trim())
        .filter((e) => e.includes('@'))
        .forEach((e) => recipientsSet.add(e));
    }

    const { data: adminUsers } = await supabase
      .from('app_users')
      .select('email, role')
      .in('role', ['ADMIN', 'SUPERADMIN', 'admin', 'superadmin']);

    if (Array.isArray(adminUsers)) {
      for (const u of adminUsers as Array<{ email?: string | null }>) {
        const em = String(u.email || '').trim();
        if (em && em.includes('@')) {
          recipientsSet.add(em);
        }
      }
    }

    const poNumbers = Array.from(new Set(rowsTyped.map((r) => r.po_number).filter(Boolean)));
    const aggregatedItemsMap = new Map<
      string,
      { itemCode: string; itemName: string; quantity: number }
    >();
    for (const r of rowsTyped) {
      const code = String(r.inventory_item_code || '').trim().toUpperCase();
      const itemName = (code && itemNameMap.get(code)) || code || 'صنف توريد';
      const qty = Number(r.quantity) || 0;
      const key = code || itemName;
      const existing = aggregatedItemsMap.get(key);
      if (existing) {
        existing.quantity += qty;
      } else {
        aggregatedItemsMap.set(key, { itemCode: code, itemName, quantity: qty });
      }
    }
    const items = Array.from(aggregatedItemsMap.values());

    const itemsSummary = items
      .map((it) => `${it.itemName} (${it.quantity})`)
      .join('، ');
    const arrivedAtFormatted = formatEnglishTimestamp(arrivedAtIso);
    const mapsUrl = cleanGps ? `https://maps.google.com/?q=${cleanGps}` : 'غير متاح';

    // 5) Trigger n8n delivery proof production webhook (awaited so container does not drop it)
    const webhookRes = await sendDeliveryProofToN8n({
      po_number: poNumbers.join(' / ') || token,
      supplier_name: supplierName,
      arrived_at: arrivedAtIso,
      gps_location: cleanGps || '',
      google_maps_url: mapsUrl,
      photo_url: publicUrl,
      image_url: publicUrl,
      delivery_photo_url: publicUrl,
      arrival_photo_url: publicUrl,
      delivery_proof_url: publicUrl,
      proof_url: publicUrl,
      items_summary: itemsSummary,
      arrived_at_formatted: arrivedAtFormatted,
    });
    const webhookSent = webhookRes.ok;

    let emailSent = false;
    try {
      emailSent = await sendAdminArrivalAlertEmail({
        recipients: Array.from(recipientsSet),
        poNumbers,
        supplierName,
        items,
        arrivedAtIso,
        gps: cleanGps,
        photoUrl: publicUrl,
      });
    } catch (mailErr) {
      console.warn('[delivery/confirm] Admin alert email skipped:', mailErr);
      emailSent = false;
    }

    return NextResponse.json({
      success: true,
      webhookSent,
      emailSent,
      arrival_photo_url: publicUrl,
      arrival_gps: cleanGps,
      maps_url: mapsUrl,
      arrived_at: arrivedAtIso,
      arrived_at_formatted: arrivedAtFormatted,
      status: ARRIVED_STATUS,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر تأكيد الوصول';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
