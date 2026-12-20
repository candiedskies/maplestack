import type { AppConfig } from './config-shared.ts';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export type Mailer = (message: EmailMessage) => Promise<void>;

export function createMailer(config: AppConfig): Mailer {
  if (!config.resendApiKey) {
    if (config.isProduction) {
      return async () => {
        throw new Error('Email service is not configured.');
      };
    }
    // Development has no email provider. Print the full message, including the
    // one-time link, to the server log so local testing can copy it.
    return async (message) => {
      console.log(
        `[email:dev] To: ${message.to}\n[email:dev] Subject: ${message.subject}\n${message.text}\n[/email:dev]`,
      );
    };
  }

  return async (message) => {
    let response: Response;
    try {
      response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${config.resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: config.emailFrom,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          ...(message.html ? { html: message.html } : {}),
        }),
        signal: AbortSignal.timeout(8000),
      });
    } catch (error) {
      throw new Error(
        `Email service request failed: ${
          error instanceof Error ? error.name : 'network error'
        }`,
        { cause: error },
      );
    }

    if (!response.ok) {
      let detail = '';
      try {
        const body = (await response.json()) as { message?: unknown };
        if (typeof body.message === 'string') detail = body.message;
      } catch {
        // Keep the generic status error when the response has no JSON body.
      }
      throw new Error(
        `Email service returned ${response.status}${detail ? `: ${detail}` : ''}`,
      );
    }
  };
}
