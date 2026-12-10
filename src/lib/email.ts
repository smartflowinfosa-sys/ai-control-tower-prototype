export interface SendHtmlEmailParams {
  to: string[];
  subject: string;
  html: string;
  text?: string;
}

export interface SendHtmlEmailResult {
  ok: boolean;
  provider: 'resend' | 'smtp' | null;
  recipientsCount: number;
  error?: string;
}

function sanitizeRecipientEmails(rawList: string[]): string[] {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return Array.from(
    new Set(
      rawList
        .map((e) => String(e || '').trim())
        .filter((e) => emailRegex.test(e))
    )
  );
}

/**
 * Sends an HTML email using whichever server email transport is configured
 * (`RESEND_API_KEY` via Resend API, or `SMTP_HOST`/`SMTP_USER`/`SMTP_PASS`
 * or `GMAIL_USER`/`GMAIL_APP_PASSWORD` via optional `nodemailer`).
 * Never throws; returns `{ ok: false }` gracefully if unconfigured.
 */
export async function sendHtmlEmail(
  params: SendHtmlEmailParams
): Promise<SendHtmlEmailResult> {
  const recipients = sanitizeRecipientEmails(params.to);
  if (recipients.length === 0) {
    return {
      ok: false,
      provider: null,
      recipientsCount: 0,
      error: 'No valid recipient emails provided',
    };
  }

  // 1. Try Resend REST API when RESEND_API_KEY is configured
  const resendKey = (process.env.RESEND_API_KEY || '').trim();
  if (resendKey) {
    try {
      const fromEmail =
        (process.env.RESEND_FROM_EMAIL || process.env.SMTP_FROM || '').trim() ||
        'Zahi Control Tower <onboarding@resend.dev>';

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: fromEmail,
          to: recipients,
          subject: params.subject,
          html: params.html,
          ...(params.text ? { text: params.text } : {}),
        }),
      });

      if (res.ok) {
        return {
          ok: true,
          provider: 'resend',
          recipientsCount: recipients.length,
        };
      }

      const errBody = await res.text().catch(() => '');
      console.warn('[lib/email] Resend delivery failed:', res.status, errBody);
    } catch (err) {
      console.warn('[lib/email] Resend request error:', err);
    }
  }

  // 2. Try SMTP via dynamic import of `nodemailer` when SMTP or Gmail creds are configured
  const smtpHost =
    (process.env.SMTP_HOST || '').trim() ||
    ((process.env.GMAIL_USER || '').trim() ? 'smtp.gmail.com' : '');
  const smtpUser = (process.env.SMTP_USER || process.env.GMAIL_USER || '').trim();
  const smtpPass = (
    process.env.SMTP_PASS ||
    process.env.SMTP_PASSWORD ||
    process.env.GMAIL_APP_PASSWORD ||
    ''
  ).trim();
  const smtpPort = Number(
    process.env.SMTP_PORT || ((process.env.GMAIL_USER || '').trim() ? 465 : 587)
  );
  const smtpSecure =
    String(process.env.SMTP_SECURE || '').trim().toLowerCase() === 'true' ||
    smtpPort === 465;

  if (smtpHost && smtpUser && smtpPass) {
    try {
      const dynamicImport = new Function('m', 'return import(m)') as (
        mod: string
      ) => Promise<{
        default?: {
          createTransport: (opts: unknown) => {
            sendMail: (mail: unknown) => Promise<unknown>;
          };
        };
        createTransport?: (opts: unknown) => {
          sendMail: (mail: unknown) => Promise<unknown>;
        };
      }>;

      const nodemailerMod = await dynamicImport('nodemailer');
      const createTransport =
        nodemailerMod.default?.createTransport || nodemailerMod.createTransport;

      if (createTransport) {
        const transporter = createTransport({
          host: smtpHost,
          port: smtpPort,
          secure: smtpSecure,
          auth: { user: smtpUser, pass: smtpPass },
        });

        const fromEmail =
          (process.env.SMTP_FROM || process.env.RESEND_FROM_EMAIL || smtpUser).trim();

        await transporter.sendMail({
          from: fromEmail,
          to: recipients.join(', '),
          subject: params.subject,
          html: params.html,
          ...(params.text ? { text: params.text } : {}),
        });

        return {
          ok: true,
          provider: 'smtp',
          recipientsCount: recipients.length,
        };
      }
    } catch (err) {
      console.warn('[lib/email] SMTP / nodemailer delivery skipped:', err);
    }
  }

  return {
    ok: false,
    provider: null,
    recipientsCount: recipients.length,
    error: 'No email transport configured (RESEND_API_KEY or SMTP credentials)',
  };
}
