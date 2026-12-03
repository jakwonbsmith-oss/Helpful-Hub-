import nodemailer from "nodemailer";

/* Sending mail from the app owner's Gmail account (helpfulhub.support@gmail.com)
   through Gmail SMTP, so password-reset codes can reach people by email.
   Credentials come from environment variables only — never from the repo:
   SMTP_USER is the Gmail address, SMTP_APP_PASSWORD is the 16-letter Gmail
   app password (made in that Google account's Security settings; the account
   needs 2-Step Verification on). App passwords are shown in groups of four
   letters, so spaces are stripped before use. If the variables aren't set,
   sending fails with a clear error instead of crashing the server — and the
   password is never logged. */

export function mailConfigured(): boolean {
  return Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_APP_PASSWORD?.trim());
}

let transporter: ReturnType<typeof nodemailer.createTransport> | null = null;

function getTransporter() {
  if (!mailConfigured()) {
    throw new Error("Email sending isn't set up yet — the app owner needs to add the Gmail sending details first.");
  }
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: process.env.SMTP_USER!.trim(),
        pass: process.env.SMTP_APP_PASSWORD!.trim().replace(/\s+/g, ""),
      },
    });
  }
  return transporter;
}

export async function sendMail(args: { to: string; subject: string; text: string }): Promise<void> {
  const transporter = getTransporter();
  await transporter.sendMail({
    from: process.env.SMTP_USER!.trim(),
    to: args.to,
    subject: args.subject,
    text: args.text,
  });
}
