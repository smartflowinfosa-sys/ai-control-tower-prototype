export type AllowedUploadMime =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf';

const ALLOWED_MIME_MAP: Record<string, AllowedUploadMime> = {
  'image/jpeg': 'image/jpeg',
  'image/jpg': 'image/jpeg',
  'image/png': 'image/png',
  'image/webp': 'image/webp',
  'application/pdf': 'application/pdf',
};

const EXT_FOR_MIME: Record<AllowedUploadMime, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

export const MAX_IMAGE_UPLOAD_BYTES = 5 * 1024 * 1024; // 5MB
export const MAX_PDF_UPLOAD_BYTES = 10 * 1024 * 1024; // 10MB

export interface ValidatedUploadResult {
  ok: true;
  mimeType: AllowedUploadMime;
  extension: string;
}

export interface InvalidUploadResult {
  ok: false;
  status: number;
  error: string;
}

export function detectMagicBytesMime(buffer: Buffer): AllowedUploadMime | null {
  if (!buffer || buffer.length < 5) return null;

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'image/png';
  }

  // WEBP: "RIFF" at 0..3 and "WEBP" at 8..11
  if (
    buffer.length >= 12 &&
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return 'image/webp';
  }

  // PDF: "%PDF-" (25 50 44 46 2D)
  if (
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d
  ) {
    return 'application/pdf';
  }

  return null;
}

/**
 * Validates uploaded file MIME type (strict allowlist, blocks SVG),
 * server-side size limits (5MB images / 10MB PDF), and file magic bytes.
 */
export function validateUploadedFileBuffer(
  buffer: Buffer,
  rawMimeType: string,
  fileName?: string
): ValidatedUploadResult | InvalidUploadResult {
  const normalizedMime = String(rawMimeType || '').trim().toLowerCase();
  const normalizedName = String(fileName || '').trim().toLowerCase();

  // Explicitly block SVG (XSS vector)
  if (normalizedMime === 'image/svg+xml' || normalizedName.endsWith('.svg')) {
    return {
      ok: false,
      status: 400,
      error: 'ملفات SVG غير مسموح برفعها لأسباب أمنية. يرجى رفع صورة (JPG/PNG/WEBP) أو ملف PDF.',
    };
  }

  const declaredMime = ALLOWED_MIME_MAP[normalizedMime];
  if (!declaredMime) {
    return {
      ok: false,
      status: 400,
      error: 'صيغة الملف غير مدعومة. الصيغ المسموحة فقط: JPG, PNG, WEBP, PDF.',
    };
  }

  const maxBytes = declaredMime === 'application/pdf' ? MAX_PDF_UPLOAD_BYTES : MAX_IMAGE_UPLOAD_BYTES;
  if (buffer.length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'الملف المرفق فارغ.',
    };
  }
  if (buffer.length > maxBytes) {
    const limitMb = declaredMime === 'application/pdf' ? 10 : 5;
    return {
      ok: false,
      status: 413,
      error: `حجم الملف يتجاوز الحد المسموح (${limitMb}MB).`,
    };
  }

  const detectedMime = detectMagicBytesMime(buffer);
  if (!detectedMime || detectedMime !== declaredMime) {
    return {
      ok: false,
      status: 400,
      error: 'محتوى الملف لا يطابق صيغته المعلنة (فشل التحقق الأمني من الملف).',
    };
  }

  return {
    ok: true,
    mimeType: detectedMime,
    extension: EXT_FOR_MIME[detectedMime],
  };
}
