import nodemailer from 'nodemailer';

/**
 * Common interface helper and transient-error classification for all email providers.
 */
export function isTransientEmailError(err) {
  const responseCode = Number(err?.responseCode || err?.code || 0);
  const codeStr = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();

  // Permanent auth or bad recipient/message failures should not retry or bounce across fallback infinitely
  if ([535, 534, 530, 550, 551, 552, 553, 554].includes(responseCode)) {
    return false;
  }
  if (
    msg.includes('invalid login') ||
    msg.includes('authentication failed') ||
    msg.includes('badcredentials') ||
    msg.includes('invalid credentials') ||
    msg.includes('recipient address rejected')
  ) {
    return false;
  }

  // Transient SMTP codes & network timeouts
  if ([421, 450, 451, 452, 503].includes(responseCode)) {
    return true;
  }
  if (
    ['ETIMEDOUT', 'ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN', 'ESOCKET'].includes(
      codeStr
    )
  ) {
    return true;
  }
  if (msg.includes('timeout') || msg.includes('temporarily') || msg.includes('rate limit') || msg.includes('try again')) {
    return true;
  }
  return true;
}

export function buildSmtpTransportOptions({ host, port, encryption = 'starttls', auth }) {
  const numericPort = Number(port || 587);
  const secure = encryption === 'tls' || (encryption === 'auto' && numericPort === 465);
  const requireTLS = encryption === 'starttls' || (!secure && numericPort === 587);

  return nodemailer.createTransport({
    host,
    port: numericPort,
    secure,
    ...(requireTLS ? { requireTLS: true } : {}),
    ...(auth ? { auth } : {}),
    connectionTimeout: 12000,
    greetingTimeout: 12000,
    socketTimeout: 20000,
  });
}

export function normalizeSendResult(info, providerName) {
  const accepted = Array.isArray(info?.accepted) ? info.accepted.map(String) : [];
  const rejected = Array.isArray(info?.rejected) ? info.rejected.map(String) : [];
  const messageId = String(info?.messageId || `${providerName}-${Date.now()}`);

  return {
    provider: providerName,
    messageId,
    accepted,
    rejected,
    status: accepted.length > 0 ? 'accepted' : rejected.length > 0 ? 'bounced' : 'sent',
    providerResponse: String(info?.response || '250 OK').slice(0, 400),
  };
}
