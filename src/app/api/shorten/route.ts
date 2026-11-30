import { NextResponse } from 'next/server';

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const url = typeof body?.url === 'string' ? body.url.trim() : '';

    if (!url) {
      return NextResponse.json({ error: 'الرابط (url) مطلوب' }, { status: 400 });
    }

    // External shorteners reject localhost / 127.0.0.1 URLs
    if (/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(url)) {
      return NextResponse.json({ shortUrl: url });
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);

    try {
      const res = await fetch(
        `https://is.gd/create.php?format=simple&url=${encodeURIComponent(url)}`,
        {
          method: 'GET',
          signal: controller.signal,
          cache: 'no-store',
        }
      );
      clearTimeout(timeoutId);

      if (res.ok) {
        const text = (await res.text()).trim();
        if (text.startsWith('http')) {
          return NextResponse.json({ shortUrl: text });
        }
      }
    } catch {
      clearTimeout(timeoutId);
    }

    return NextResponse.json({ shortUrl: url });
  } catch {
    return NextResponse.json({ error: 'تعذر معالجة الرابط' }, { status: 400 });
  }
}
