/* Sending mail from the app owner's Gmail address (helpfulhub.support@gmail.com)
   through SendGrid's HTTP API, so password-reset codes can reach people by
   email. SMTP does NOT work from this host: both Gmail SMTP ports (465 and
   587) time out connecting from Render, so mail goes over plain HTTPS
   instead. Credentials come from environment variables only — never from
   the repo: SENDGRID_API_KEY is a SendGrid API key (Mail Send permission),
   and the from address must be a SendGrid-verified sender — see
   SENDGRID_FROM, which defaults to helpfulhub.support@gmail.com. If the key
   isn't set, sending fails with a clear error instead of crashing the
   server — and the key is never logged. */

const SENDGRID_API_URL = "https://api.sendgrid.com/v3/mail/send";
const SEND_TIMEOUT_MS = 15000;

export function mailConfigured(): boolean {
  return Boolean(process.env.SENDGRID_API_KEY?.trim());
}

function fromAddress(): string {
  return (process.env.SENDGRID_FROM || "helpfulhub.support@gmail.com").trim();
}

export async function sendMail(args: { to: string; subject: string; text: string }): Promise<void> {
  const apiKey = process.env.SENDGRID_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("Email sending isn't set up yet — the app owner needs to add the email sending details first.");
  }
  let res: Response;
  try {
    res = await fetch(SENDGRID_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        personalizations: [{ to: [{ email: args.to }] }],
        from: { email: fromAddress() },
        subject: args.subject,
        content: [{ type: "text/plain", value: args.text }],
      }),
      signal: AbortSignal.timeout(SEND_TIMEOUT_MS),
    });
  } catch (err: any) {
    throw new Error(`Couldn't reach the email service — try again in a moment. (${err?.name || "send failed"})`);
  }
  if (!res.ok) {
    let detail = "";
    try {
      const data = (await res.json()) as { errors?: { message?: string }[] };
      detail = data?.errors?.map((e) => e.message).filter(Boolean).join("; ") ?? "";
    } catch {
      // Non-JSON error body — leave detail empty.
    }
    throw new Error(
      `The email service couldn't send the code (status ${res.status})${detail ? `: ${detail}` : ". Try again in a moment."}`,
    );
  }
}
