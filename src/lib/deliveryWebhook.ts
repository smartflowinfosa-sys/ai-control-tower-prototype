export const DEFAULT_N8N_DELIVERY_PROOF_WEBHOOK_URL =
  'https://n8n-p10bgpahkliy9hghak21zv3e.178.105.219.96.sslip.io/webhook/zahi-delivery-proof';

export function getDeliveryProofWebhookUrl(): string {
  const raw = (
    process.env.N8N_DELIVERY_PROOF_WEBHOOK_URL ||
    process.env.N8N_DELIVERY_WEBHOOK_URL ||
    DEFAULT_N8N_DELIVERY_PROOF_WEBHOOK_URL
  ).trim();
  return raw.replace('/webhook-test/zahi-delivery-proof', '/webhook/zahi-delivery-proof');
}

export interface DeliveryProofWebhookPayload {
  po_number: string;
  supplier_name: string;
  arrived_at: string;
  gps_location: string;
  google_maps_url: string;
  photo_url: string;
  image_url?: string;
  delivery_proof_url?: string;
  items_summary?: string;
  arrived_at_formatted?: string;
}

export async function sendDeliveryProofToN8n(
  payload: DeliveryProofWebhookPayload
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const webhookUrl = getDeliveryProofWebhookUrl();
  const normalizedPayload: DeliveryProofWebhookPayload = {
    ...payload,
    image_url: payload.image_url ?? payload.photo_url,
    delivery_proof_url: payload.delivery_proof_url ?? payload.photo_url,
  };
  try {
    const res = await fetch(webhookUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(normalizedPayload),
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      console.warn('[deliveryWebhook] n8n webhook non-OK:', res.status, errText);
      return { ok: false, status: res.status, error: errText || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn('[deliveryWebhook] n8n webhook error:', msg);
    return { ok: false, error: msg };
  }
}
