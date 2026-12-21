import {
  buildSmtpTransportOptions,
  isTransientEmailError,
  normalizeSendResult,
} from './emailProvider.interface.js';

function resolveBrevoHttpApiKey(cfg) {
  const b = cfg?.brevo || {};
  if (b.apiKey && String(b.apiKey).trim()) {
    return String(b.apiKey).trim();
  }
  if (typeof b.smtpKey === 'string' && b.smtpKey.trim().startsWith('xkeysib-')) {
    return b.smtpKey.trim();
  }
  return '';
}

function resolveBrevoSmtpKey(cfg) {
  const raw = String(cfg?.brevo?.smtpKey || '').trim();
  if (!raw || raw.startsWith('xkeysib-')) return '';
  return raw;
}

export const BrevoProvider = {
  name: 'brevo',

  isConfigured(cfg) {
    const b = cfg?.brevo;
    if (!b?.enabled) return false;
    const sender = b.senderEmail || cfg.senderEmail;
    if (!sender) return false;
    if (resolveBrevoHttpApiKey(cfg)) return true;
    return Boolean(b.smtpHost && b.smtpUser && resolveBrevoSmtpKey(cfg));
  },

  createTransporter(cfg) {
    const b = cfg.brevo;
    return buildSmtpTransportOptions({
      host: b.smtpHost || 'smtp-relay.brevo.com',
      port: Number(b.smtpPort || 587),
      encryption: b.encryption || 'starttls',
      auth: {
        user: b.smtpUser,
        pass: b.smtpKey,
      },
    });
  },

  async verifyConnection(cfg) {
    const senderEmail = cfg?.brevo?.senderEmail || cfg?.senderEmail || '';
    if (!this.isConfigured(cfg)) {
      return {
        provider: 'brevo',
        mode: 'unconfigured',
        configured: Boolean(
          resolveBrevoHttpApiKey(cfg) || (cfg?.brevo?.smtpUser && cfg?.brevo?.smtpKey)
        ),
        enabled: Boolean(cfg?.brevo?.enabled),
        reachable: false,
        status: cfg?.brevo?.enabled ? 'unconfigured' : 'disabled',
        senderEmail,
      };
    }

    const apiKey = resolveBrevoHttpApiKey(cfg);
    if (apiKey) {
      try {
        const res = await fetch('https://api.brevo.com/v3/account', {
          headers: { 'api-key': apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        });
        if (!res.ok) {
          const body = await res.text().catch(() => '');
          return {
            provider: 'brevo',
            mode: 'http_api',
            configured: true,
            enabled: true,
            reachable: false,
            status: 'error',
            error: `Brevo API HTTP ${res.status}: ${body.slice(0, 180)}`,
            senderEmail,
          };
        }
        return {
          provider: 'brevo',
          mode: 'http_api',
          configured: true,
          enabled: true,
          reachable: true,
          status: 'connected',
          host: 'api.brevo.com',
          port: 443,
          senderEmail,
        };
      } catch (err) {
        return {
          provider: 'brevo',
          mode: 'http_api',
          configured: true,
          enabled: true,
          reachable: false,
          status: 'error',
          error: err?.message || 'Brevo HTTPS API verification failed',
          senderEmail,
        };
      }
    }

    try {
      const client = this.createTransporter(cfg);
      await client.verify();
      return {
        provider: 'brevo',
        mode: 'smtp',
        configured: true,
        enabled: true,
        reachable: true,
        status: 'connected',
        host: cfg.brevo.smtpHost,
        port: cfg.brevo.smtpPort,
        senderEmail,
      };
    } catch (err) {
      return {
        provider: 'brevo',
        mode: 'smtp',
        configured: true,
        enabled: true,
        reachable: false,
        status: 'error',
        host: cfg.brevo.smtpHost,
        port: cfg.brevo.smtpPort,
        error: err?.message || 'Brevo SMTP verification failed',
        senderEmail,
      };
    }
  },

  async sendViaHttpApi(apiKey, { senderEmail, senderName, to, subject, html, text, attachments = [] }) {
    const recipients = (Array.isArray(to) ? to : String(to || '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);

    const payload = {
      sender: {
        name: senderName || 'Meridian',
        email: senderEmail,
      },
      to: recipients.map((email) => ({ email })),
      subject,
      htmlContent: html,
      ...(text ? { textContent: text } : {}),
      ...(attachments.length
        ? {
            attachment: attachments.map((att) => ({
              name: att.filename || att.name || 'attachment',
              content: Buffer.isBuffer(att.content)
                ? att.content.toString('base64')
                : Buffer.from(String(att.content || ''), 'utf8').toString('base64'),
            })),
          }
        : {}),
    };

    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: AbortSignal.timeout(15000),
      headers: {
        'Content-Type': 'application/json',
        accept: 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const status = res.status;
      throw Object.assign(
        new Error(`Brevo API HTTP ${status}: ${errBody.slice(0, 240)}`),
        {
          responseCode: status === 401 || status === 403 ? 535 : status >= 500 ? 421 : 550,
          status,
        }
      );
    }

    const data = await res.json().catch(() => ({}));
    return {
      provider: 'brevo',
      messageId: String(data?.messageId || `brevo-api-${Date.now()}`),
      accepted: recipients,
      rejected: [],
      status: 'accepted',
      providerResponse: '201 Brevo REST API v3',
      from: senderEmail,
    };
  },

  async send(cfg, { to, subject, html, text, attachments = [] }) {
    if (!this.isConfigured(cfg)) {
      throw Object.assign(new Error('Brevo email provider is not enabled or missing credentials'), {
        responseCode: 530,
      });
    }
    const senderEmail = cfg.brevo.senderEmail || cfg.senderEmail;
    const senderName = (cfg.brevo.senderName || cfg.senderName || 'Meridian').replace(/"/g, '');
    const apiKey = resolveBrevoHttpApiKey(cfg);
    const hasSmtp = Boolean(cfg.brevo.smtpHost && cfg.brevo.smtpUser && resolveBrevoSmtpKey(cfg));

    // Prefer HTTPS REST API v3 whenever an xkeysib- API key is configured (immune to Render port-587 blocks)
    if (apiKey) {
      return this.sendViaHttpApi(apiKey, {
        senderEmail,
        senderName,
        to,
        subject,
        html,
        text,
        attachments,
      });
    }

    if (!hasSmtp) {
      throw Object.assign(new Error('Brevo requires either an HTTP API key (xkeysib-...) or SMTP Relay credentials'), {
        responseCode: 530,
      });
    }

    try {
      const client = this.createTransporter(cfg);
      const info = await client.sendMail({
        from: `"${senderName}" <${senderEmail}>`,
        to: Array.isArray(to) ? to.join(', ') : to,
        subject,
        html,
        ...(text ? { text } : {}),
        ...(attachments.length ? { attachments } : {}),
      });
      return {
        ...normalizeSendResult(info, 'brevo'),
        from: senderEmail,
      };
    } catch (smtpErr) {
      if (apiKey && isTransientEmailError(smtpErr)) {
        return this.sendViaHttpApi(apiKey, {
          senderEmail,
          senderName,
          to,
          subject,
          html,
          text,
          attachments,
        });
      }
      throw smtpErr;
    }
  },
};
