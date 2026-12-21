import {
  buildSmtpTransportOptions,
  normalizeSendResult,
} from './emailProvider.interface.js';

export const BrevoProvider = {
  name: 'brevo',

  isConfigured(cfg) {
    const b = cfg?.brevo;
    return Boolean(b?.enabled && b.smtpHost && b.smtpUser && b.smtpKey && (b.senderEmail || cfg.senderEmail));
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
    if (!this.isConfigured(cfg)) {
      return {
        provider: 'brevo',
        configured: Boolean(cfg?.brevo?.smtpUser && cfg?.brevo?.smtpKey),
        enabled: Boolean(cfg?.brevo?.enabled),
        reachable: false,
        status: cfg?.brevo?.enabled ? 'unconfigured' : 'disabled',
      };
    }
    try {
      const client = this.createTransporter(cfg);
      await client.verify();
      return {
        provider: 'brevo',
        configured: true,
        enabled: true,
        reachable: true,
        status: 'connected',
        host: cfg.brevo.smtpHost,
        port: cfg.brevo.smtpPort,
        senderEmail: cfg.brevo.senderEmail || cfg.senderEmail,
      };
    } catch (err) {
      return {
        provider: 'brevo',
        configured: true,
        enabled: true,
        reachable: false,
        status: 'error',
        error: err?.message || 'Brevo SMTP verification failed',
      };
    }
  },

  async send(cfg, { to, subject, html, text, attachments = [] }) {
    if (!this.isConfigured(cfg)) {
      throw Object.assign(new Error('Brevo SMTP provider is not enabled or missing credentials'), {
        responseCode: 530,
      });
    }
    const senderEmail = cfg.brevo.senderEmail || cfg.senderEmail;
    const senderName = (cfg.brevo.senderName || cfg.senderName || 'Meridian').replace(/"/g, '');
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
  },
};
