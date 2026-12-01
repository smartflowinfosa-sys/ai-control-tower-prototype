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
  delivery_photo_url?: string;
  arrival_photo_url?: string;
  delivery_proof_url?: string;
  proof_url?: string;
  items_summary?: string;
  arrived_at_formatted?: string;
}

const HTTP_URL_REGEX = /^https?:\/\/\S+$/i;

function asHttpUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return HTTP_URL_REGEX.test(trimmed) ? trimmed : '';
}

function extractUrlFromNestedObject(obj: unknown, keys: string[]): string {
  if (!obj) return '';
  if (typeof obj === 'string') {
    const trimmed = obj.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return extractUrlFromNestedObject(JSON.parse(trimmed), keys);
      } catch {
        return '';
      }
    }
    const match = trimmed.match(/https?:\/\/[^\s"'<>]+/i);
    return match ? asHttpUrl(match[0]) : '';
  }
  if (Array.isArray(obj)) {
    for (const item of obj) {
      const found = extractUrlFromNestedObject(item, keys);
      if (found) return found;
    }
    return '';
  }
  if (typeof obj === 'object') {
    const rec = obj as Record<string, unknown>;
    for (const k of keys) {
      const candidate = asHttpUrl(rec[k]);
      if (candidate) return candidate;
    }
  }
  return '';
}

/**
 * Resolves the driver arrival photo URL from any top-level column, camelCase alias,
 * or nested `items` / `notes` JSONB field on a purchase order record.
 */
export function extractDriverPhotoUrl(poRecord: unknown): string {
  if (!poRecord || typeof poRecord !== 'object') return '';
  const po = poRecord as Record<string, unknown>;

  const topLevelKeys = [
    'delivery_photo_url',
    'arrival_photo_url',
    'arrivalPhotoUrl',
    'delivery_proof_url',
    'proof_photo_url',
    'proof_image_url',
    'photo_url',
    'image_url',
    'proof_url',
  ];

  for (const key of topLevelKeys) {
    const url = asHttpUrl(po[key]);
    if (url) return url;
  }

  const nestedKeys = [
    'photo_url',
    'delivery_photo_url',
    'arrival_photo_url',
    'proof_url',
    'image_url',
    'delivery_proof_url',
  ];

  const fromItems = extractUrlFromNestedObject(po.items, nestedKeys);
  if (fromItems) return fromItems;

  const fromNotes = extractUrlFromNestedObject(po.notes, nestedKeys);
  if (fromNotes) return fromNotes;

  return '';
}

export async function sendDeliveryProofToN8n(
  payload: DeliveryProofWebhookPayload
): Promise<{ ok: boolean; status?: number; error?: string }> {
  const webhookUrl = getDeliveryProofWebhookUrl();
  const resolvedPhotoUrl = extractDriverPhotoUrl(payload) || asHttpUrl(payload.photo_url);
  const normalizedPayload: DeliveryProofWebhookPayload = {
    ...payload,
    photo_url: resolvedPhotoUrl,
    image_url: resolvedPhotoUrl,
    delivery_photo_url: resolvedPhotoUrl,
    arrival_photo_url: resolvedPhotoUrl,
    delivery_proof_url: resolvedPhotoUrl,
    proof_url: resolvedPhotoUrl,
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
