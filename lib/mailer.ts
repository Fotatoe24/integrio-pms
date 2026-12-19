import { appendFileSync } from "fs";
import nodemailer from "nodemailer";

// MAIL_LOG_FILE (local development and tests only): write each email to that
// file as a JSON line instead of sending it through Gmail.
const logFile = process.env.MAIL_LOG_FILE;

export const transporter = logFile
  ? {
      async sendMail(message: Record<string, unknown>) {
        appendFileSync(logFile, JSON.stringify({ ...message, sentAt: new Date().toISOString() }) + "\n");
        return { messageId: `logged-${Date.now()}` };
      },
    }
  : nodemailer.createTransport({
      host: "smtp.gmail.com",
      port: 465,
      secure: true,
      auth: {
        user: process.env.GMAIL_USER,
        pass: process.env.GMAIL_APP_PASSWORD,
      },
    });

// Pre-warm the connection on module load.
if (!logFile) (transporter as nodemailer.Transporter).verify().catch(() => {});
