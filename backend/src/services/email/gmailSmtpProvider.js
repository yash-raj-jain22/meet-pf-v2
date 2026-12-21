import {
  buildSmtpTransportOptions,
  normalizeSendResult,
} from './emailProvider.interface.js';

export const GmailSmtpProvider = {
  name: 'gmail_smtp',

  isConfigured(cfg) {
    const g = cfg?.gmail;
    if (!g?.enabled) return false;
    if (g.authMethod === 'oauth2') {
      return Boolean(g.userEmail && g.oauthClientId && g.oauthClientSecret && g.oauthRefreshToken);
    }
    if (g.authMethod === 'workspace_relay') {
      return Boolean(g.smtpHost && (g.userEmail || cfg.senderEmail));
    }
    return Boolean(g.smtpHost && g.userEmail && g.appPassword);
  },

  createTransporter(cfg) {
    const g = cfg.gmail;
    if (g.authMethod === 'oauth2') {
      return buildSmtpTransportOptions({
        host: g.smtpHost || 'smtp.gmail.com',
        port: Number(g.smtpPort || 465),
        encryption: g.encryption || 'tls',
        auth: {
          type: 'OAuth2',
          user: g.userEmail,
          clientId: g.oauthClientId,
          clientSecret: g.oauthClientSecret,
          refreshToken: g.oauthRefreshToken,
        },
      });
    }
    if (g.authMethod === 'workspace_relay') {
      return buildSmtpTransportOptions({
        host: g.smtpHost || 'smtp-relay.gmail.com',
        port: Number(g.smtpPort || 587),
        encryption: g.encryption || 'starttls',
        auth: g.userEmail && g.appPassword ? { user: g.userEmail, pass: g.appPassword } : undefined,
      });
    }
    return buildSmtpTransportOptions({
      host: g.smtpHost || 'smtp.gmail.com',
      port: Number(g.smtpPort || 587),
      encryption: g.encryption || 'starttls',
      auth: {
        user: g.userEmail,
        pass: g.appPassword,
      },
    });
  },

  async verifyConnection(cfg) {
    const g = cfg?.gmail || {};
    if (!this.isConfigured(cfg)) {
      return {
        provider: 'gmail_smtp',
        configured: Boolean(g.userEmail),
        enabled: Boolean(g.enabled),
        authMethod: g.authMethod || 'oauth2',
        reachable: false,
        status: g.enabled ? 'unconfigured' : 'disabled',
      };
    }
    try {
      const client = this.createTransporter(cfg);
      await client.verify();
      return {
        provider: 'gmail_smtp',
        configured: true,
        enabled: true,
        authMethod: g.authMethod,
        reachable: true,
        status: 'connected',
        host: g.smtpHost,
        port: g.smtpPort,
        senderEmail: g.userEmail || cfg.senderEmail,
      };
    } catch (err) {
      return {
        provider: 'gmail_smtp',
        configured: true,
        enabled: true,
        authMethod: g.authMethod,
        reachable: false,
        status: 'error',
        error: err?.message || 'Gmail SMTP verification failed',
      };
    }
  },

  async send(cfg, { to, subject, html, text, attachments = [], category = 'transactional' }) {
    if (!this.isConfigured(cfg)) {
      throw Object.assign(new Error('Gmail SMTP provider is not enabled or missing credentials'), {
        responseCode: 530,
      });
    }
    if (
      (category === 'newsletter' || category === 'app_update') &&
      !cfg.gmail.allowBulkNewsletter
    ) {
      throw Object.assign(
        new Error(
          'Gmail SMTP is restricted from bulk newsletter/campaign sending by policy. Prefer Brevo for newsletters.'
        ),
        { responseCode: 554 }
      );
    }
    const senderEmail = cfg.gmail.userEmail || cfg.senderEmail;
    const senderName = (cfg.gmail.senderName || cfg.senderName || 'Meridian').replace(/"/g, '');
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
      ...normalizeSendResult(info, 'gmail_smtp'),
      from: senderEmail,
    };
  },
};
