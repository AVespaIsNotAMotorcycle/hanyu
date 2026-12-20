/** An email to send. Plain text is the message; HTML is the same with a button. */
export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  send(mail: Mail): Promise<void>;
}

export interface MailSettings {
  /** Sends the mail; null turns password reset and verification emails off. */
  mailer: Mailer | null;
  /** The app's public address, which the links in emails point to. */
  appUrl: string;
}

/** `hello@example.com` or `Name <hello@example.com>`: the forms Resend accepts for a sender. */
export function isValidSender(from: string): boolean {
  return /^(?:[^<>@]+<[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+>|[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+)$/.test(
    from.trim(),
  );
}

/** Sends through Resend's HTTP API (https://resend.com/docs/api-reference/emails/send-email). */
export function resendMailer(
  {
    apiKey,
    from,
    replyTo,
  }: { apiKey: string; from: string; replyTo?: string | null },
  fetchFn: typeof fetch = fetch,
): Mailer {
  return {
    async send({ to, subject, text, html }) {
      const res = await fetchFn('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from,
          to: [to],
          subject,
          text,
          html,
          ...(replyTo && { reply_to: replyTo }),
        }),
      });
      if (!res.ok) {
        // The body says why (an unverified domain, a bad key); the address
        // being mailed isn't in it.
        throw new Error(
          `Resend answered ${res.status}: ${(await res.text()).slice(0, 300)}`,
        );
      }
    },
  };
}

/** For local development: prints the mail instead of sending it. */
export function consoleMailer(): Mailer {
  return {
    async send({ to, subject, text }) {
      console.log(`\n--- Email to ${to}: ${subject}\n${text}\n---\n`);
    },
  };
}
