import { NextResponse } from 'next/server';

async function fetchWithTimeout(url: string, timeoutMs: number): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      cache: 'no-store',
      headers: {
        'User-Agent': 'ZahiControlSystem/1.0',
      },
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const url = typeof body?.url === 'string' ? body.url.trim() : '';

    if (!url) {
      return NextResponse.json({ error: 'الرابط (url) مطلوب' }, { status: 400 });
    }

    // Skip external shortening only for local development URLs
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url)) {
      return NextResponse.json({ shortUrl: url });
    }

    // 1. Primary shortener: TinyURL free keyless endpoint (supports .sslip.io domains)
    try {
      const tinyRes = await fetchWithTimeout(
        `https://tinyurl.com/api-create.php?url=${encodeURIComponent(url)}`,
        5000
      );
      if (tinyRes.ok) {
        const text = (await tinyRes.text()).trim();
        if (text.startsWith('https://tinyurl.com/') || text.startsWith('http://tinyurl.com/')) {
          return NextResponse.json({ shortUrl: text });
        }
      }
    } catch {
      // Fall through to secondary shortener
    }

    // 2. Secondary fallback: is.gd
    try {
      const isgdRes = await fetchWithTimeout(
        `https://is.gd/create.php?format=simple&url=${encodeURIComponent(url)}`,
        4000
      );
      if (isgdRes.ok) {
        const text = (await isgdRes.text()).trim();
        if (text.startsWith('http')) {
          return NextResponse.json({ shortUrl: text });
        }
      }
    } catch {
      // Fall through to raw URL fallback
    }

    return NextResponse.json({ shortUrl: url });
  } catch {
    return NextResponse.json({ error: 'تعذر معالجة الرابط' }, { status: 400 });
  }
}
