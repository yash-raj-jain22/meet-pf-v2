const BREVO_API_BASE = 'https://api.brevo.com/v3';

function resolveBrevoApiKey(cfg) {
  const b = cfg?.brevo || {};
  if (b.apiKey && String(b.apiKey).trim()) return String(b.apiKey).trim();
  // Backward compatibility if an xkeysib- key was previously saved in legacy smtpKey
  if (typeof b.smtpKey === 'string' && b.smtpKey.trim().startsWith('xkeysib-')) {
    return b.smtpKey.trim();
  }
  return '';
}

export const BrevoProvider = {
  name: 'brevo',

  isConfigured(cfg) {
    const b = cfg?.brevo;
    if (!b?.enabled) return false;
    return Boolean(resolveBrevoApiKey(cfg));
  },

  async verifyConnection(cfg, resolvedSenderEmail = '') {
    const apiKey = resolveBrevoApiKey(cfg);
    const senderEmail =
      resolvedSenderEmail || cfg?.brevo?.senderEmail || cfg?.senderEmail || '';

    if (!cfg?.brevo?.enabled || !apiKey) {
      return {
        provider: 'brevo',
        mode: 'rest_api',
        configured: Boolean(apiKey),
        enabled: Boolean(cfg?.brevo?.enabled),
        reachable: false,
        status: cfg?.brevo?.enabled ? 'unconfigured' : 'disabled',
        host: 'api.brevo.com',
        port: 443,
        senderEmail,
        senderVerified: null,
        verifiedSenders: [],
      };
    }

    try {
      const [accRes, sendersRes] = await Promise.all([
        fetch(`${BREVO_API_BASE}/account`, {
          headers: { 'api-key': apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        }),
        fetch(`${BREVO_API_BASE}/senders`, {
          headers: { 'api-key': apiKey, accept: 'application/json' },
          signal: AbortSignal.timeout(10000),
        }).catch(() => null),
      ]);

      if (!accRes.ok) {
        const body = await accRes.text().catch(() => '');
        return {
          provider: 'brevo',
          mode: 'rest_api',
          configured: true,
          enabled: true,
          reachable: false,
          status: accRes.status === 401 || accRes.status === 403 ? 'auth_error' : 'error',
          host: 'api.brevo.com',
          port: 443,
          error: `Brevo REST API HTTP ${accRes.status}: ${body.slice(0, 180)}`,
          senderEmail,
          senderVerified: false,
          verifiedSenders: [],
        };
      }

      const accJson = await accRes.json().catch(() => ({}));
      const sendersJson = sendersRes?.ok ? await sendersRes.json().catch(() => ({})) : {};
      const verifiedSenders = (sendersJson?.senders || [])
        .filter((s) => s?.active)
        .map((s) => ({
          id: s.id,
          name: s.name || '',
          email: String(s.email || '').toLowerCase(),
        }));

      const normalizedSender = String(senderEmail || '').trim().toLowerCase();
      const senderVerified = normalizedSender
        ? verifiedSenders.length > 0
          ? verifiedSenders.some((s) => s.email === normalizedSender)
          : null
        : false;

      return {
        provider: 'brevo',
        mode: 'rest_api',
        configured: true,
        enabled: true,
        reachable: true,
        status: 'connected',
        host: 'api.brevo.com',
        port: 443,
        accountEmail: accJson?.email || '',
        senderEmail,
        senderVerified,
        verifiedSenders,
      };
    } catch (err) {
      return {
        provider: 'brevo',
        mode: 'rest_api',
        configured: true,
        enabled: true,
        reachable: false,
        status: 'error',
        host: 'api.brevo.com',
        port: 443,
        error: err?.message || 'Brevo HTTPS REST API check failed',
        senderEmail,
        senderVerified: null,
        verifiedSenders: [],
      };
    }
  },

  async send(
    cfg,
    {
      senderEmail,
      senderName,
      replyToEmail = '',
      replyToName = '',
      to,
      subject,
      html,
      text,
      attachments = [],
      tags = [],
      headers = {},
      timeoutMs = 15000,
    }
  ) {
    const apiKey = resolveBrevoApiKey(cfg);
    if (!cfg?.brevo?.enabled || !apiKey) {
      throw Object.assign(
        new Error('Brevo REST API provider is disabled or missing a valid Brevo API key.'),
        { status: 400, responseCode: 530 }
      );
    }

    if (!senderEmail) {
      throw Object.assign(
        new Error('Cannot send via Brevo: no verified sender email address is configured.'),
        { status: 400, responseCode: 530 }
      );
    }

    const recipients = (Array.isArray(to) ? to : String(to || '').split(','))
      .map((s) => s.trim())
      .filter(Boolean);

    if (!recipients.length) {
      throw Object.assign(new Error('Recipient email address is required'), {
        status: 400,
        responseCode: 550,
      });
    }

    const cleanSenderName = String(senderName || 'Meridian').replace(/"/g, '').trim() || 'Meridian';
    const payload = {
      sender: {
        name: cleanSenderName,
        email: senderEmail,
      },
      to: recipients.map((email) => ({ email })),
      ...(replyToEmail
        ? {
            replyTo: {
              email: replyToEmail,
              ...(replyToName ? { name: replyToName } : {}),
            },
          }
        : {}),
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
      ...(tags.length ? { tags } : {}),
      ...(Object.keys(headers || {}).length ? { headers } : {}),
    };

    let res;
    try {
      res = await fetch(`${BREVO_API_BASE}/smtp/email`, {
        method: 'POST',
        signal: AbortSignal.timeout(Math.max(3000, Number(timeoutMs) || 15000)),
        headers: {
          'Content-Type': 'application/json',
          accept: 'application/json',
          'api-key': apiKey,
        },
        body: JSON.stringify(payload),
      });
    } catch (networkErr) {
      const name = String(networkErr?.name || '');
      const msg = String(networkErr?.message || '');
      // Abort/Timeout after POST transmission may mean Brevo accepted the email while response timed out.
      const ambiguousDelivery =
        name === 'TimeoutError' ||
        name === 'AbortError' ||
        msg.toLowerCase().includes('aborted') ||
        msg.toLowerCase().includes('timeout');
      throw Object.assign(
        new Error(`Brevo API request failed: ${msg || 'Network error'}`),
        {
          ambiguousDelivery,
          status: 504,
          responseCode: 421,
        }
      );
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const status = res.status;
      throw Object.assign(
        new Error(`Brevo API HTTP ${status}: ${errBody.slice(0, 260)}`),
        {
          status,
          responseCode: status === 401 || status === 403 ? 535 : status >= 500 || status === 429 ? 421 : 550,
          ambiguousDelivery: false,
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
      providerResponse: `${res.status} Brevo REST API v3`,
      from: senderEmail,
      replyTo: replyToEmail || '',
    };
  },
};
