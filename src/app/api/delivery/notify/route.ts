import { NextResponse } from 'next/server';
import { getServerSession } from 'next-auth/next';
import { authOptions } from '@/lib/auth';
import { sendDeliveryProofToN8n } from '@/lib/deliveryWebhook';

export async function POST(req: Request) {
  try {
    const session = await getServerSession(authOptions).catch(() => null);
    if (!session || !session.user) {
      return NextResponse.json(
        { error: 'غير مصرح بإعادة إرسال إشعار الوصول بدون جلسة مستخدم موثقة' },
        { status: 401 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const po_number = String(body?.po_number || '').trim();
    const supplier_name = String(body?.supplier_name || 'المورد المعتمد').trim();
    const arrived_at = String(body?.arrived_at || new Date().toISOString()).trim();
    const gps_location = String(body?.gps_location || '').trim();
    const google_maps_url = String(
      body?.google_maps_url ||
        (gps_location ? `https://maps.google.com/?q=${gps_location}` : 'غير متاح')
    ).trim();
    const photo_url = String(body?.photo_url || body?.image_url || body?.delivery_proof_url || '').trim();
    const image_url = String(body?.image_url || photo_url).trim();
    const delivery_proof_url = String(body?.delivery_proof_url || photo_url).trim();
    const items_summary = body?.items_summary ? String(body.items_summary).trim() : undefined;
    const arrived_at_formatted = body?.arrived_at_formatted
      ? String(body.arrived_at_formatted).trim()
      : undefined;

    if (!po_number) {
      return NextResponse.json({ error: 'رقم أمر الشراء مطلوب' }, { status: 400 });
    }

    const result = await sendDeliveryProofToN8n({
      po_number,
      supplier_name,
      arrived_at,
      gps_location,
      google_maps_url,
      photo_url,
      image_url,
      delivery_proof_url,
      ...(items_summary ? { items_summary } : {}),
      ...(arrived_at_formatted ? { arrived_at_formatted } : {}),
    });

    if (!result.ok) {
      return NextResponse.json(
        {
          success: false,
          error: result.error || 'تعذر إرسال الإشعار إلى n8n',
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true, webhookSent: true });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'تعذر إعادة إرسال إشعار الوصول';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
