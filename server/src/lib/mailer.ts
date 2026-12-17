import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface PasswordResetEmailPayload {
  to: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export interface Mailer {
  sendPasswordResetEmail(payload: PasswordResetEmailPayload): Promise<void>;
}

let customMailer: Mailer | null = null;

export function setMailer(mailer: Mailer): void {
  customMailer = mailer;
}

export function resetMailer(): void {
  customMailer = null;
}

function createWebhookMailer(webhookUrl: string): Mailer {
  const from = process.env.MAIL_FROM?.trim() || 'no-reply@tutorhub.local';
  const authHeader = process.env.MAIL_WEBHOOK_AUTH_HEADER?.trim();

  return {
    async sendPasswordResetEmail(payload) {
      const headers: Record<string, string> = {
        'content-type': 'application/json',
      };
      if (authHeader) {
        headers.authorization = authHeader;
      }

      const response = await fetch(webhookUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          from,
          to: payload.to,
          subject: 'Reset your TutorHub password',
          text: `Use this link to reset your TutorHub password (valid for ${payload.expiresInMinutes} minutes): ${payload.resetUrl}`,
          resetUrl: payload.resetUrl,
          expiresInMinutes: payload.expiresInMinutes,
        }),
      });

      if (!response.ok) {
        throw new Error(`Mail webhook responded with status ${response.status}.`);
      }
    },
  };
}

/**
 * Local development outbox mailer.
 * Writes reset messages to owner-only JSON files inside an explicitly configured
 * directory so tokens are never written to stdout/stderr logs or HTTP responses.
 */
function createDevOutboxMailer(outboxDir: string): Mailer {
  return {
    async sendPasswordResetEmail(payload) {
      const resolvedDir = path.resolve(outboxDir);
      await fs.mkdir(resolvedDir, { recursive: true, mode: 0o700 });
      const fileName = `${Date.now()}-${crypto.randomUUID()}.json`;
      const filePath = path.join(resolvedDir, fileName);
      const record = {
        to: payload.to,
        subject: 'Reset your TutorHub password',
        resetUrl: payload.resetUrl,
        expiresInMinutes: payload.expiresInMinutes,
        createdAt: new Date().toISOString(),
      };
      await fs.writeFile(filePath, JSON.stringify(record, null, 2), { mode: 0o600 });
    },
  };
}

const noopMailer: Mailer = {
  async sendPasswordResetEmail() {
    if (process.env.NODE_ENV !== 'test') {
      console.warn('Password reset email skipped: no mailer is configured.');
    }
  },
};

export function getMailer(): Mailer {
  if (customMailer) {
    return customMailer;
  }

  const webhookUrl = process.env.MAIL_WEBHOOK_URL?.trim();
  if (webhookUrl) {
    return createWebhookMailer(webhookUrl);
  }

  const devOutboxDir = process.env.MAIL_DEV_OUTBOX_DIR?.trim();
  if (process.env.NODE_ENV !== 'production' && devOutboxDir) {
    return createDevOutboxMailer(devOutboxDir);
  }

  return noopMailer;
}
