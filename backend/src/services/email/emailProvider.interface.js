/**
 * Provider contract, HTTP error classification, and MIME utilities
 * shared across Brevo REST API and Gmail API providers.
 */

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

export function isAmbiguousDeliveryError(err) {
  return Boolean(err?.ambiguousDelivery);
}

export function isTransientEmailError(err) {
  if (err?.ambiguousDelivery) {
    // Ambiguous post-dispatch timeouts must NOT blindly fail over to a second provider
    return false;
  }

  const httpStatus = Number(err?.status || err?.httpStatus || 0);
  const responseCode = Number(err?.responseCode || err?.code || 0);
  const codeStr = String(err?.code || '').toUpperCase();
  const msg = String(err?.message || '').toLowerCase();

  // Permanent auth, permission, bad request, or invalid sender/recipient errors
  if ([400, 401, 403, 404, 422].includes(httpStatus)) {
    return false;
  }
  if ([535, 534, 530, 550, 551, 552, 553, 554].includes(responseCode)) {
    return false;
  }
  if (
    msg.includes('invalid login') ||
    msg.includes('invalid_grant') ||
    msg.includes('unauthorized') ||
    msg.includes('authentication failed') ||
    msg.includes('badcredentials') ||
    msg.includes('invalid credentials') ||
    msg.includes('invalid api key') ||
    msg.includes('sender not valid') ||
    msg.includes('recipient address rejected') ||
    msg.includes('restricted from bulk') ||
    msg.includes('missing sender') ||
    msg.includes('not configured')
  ) {
    return false;
  }

  // Clear transient HTTP or pre-dispatch socket failures
  if ([408, 425, 429, 500, 502, 503, 504].includes(httpStatus)) {
    return true;
  }
  if ([421, 450, 451, 452, 503].includes(responseCode)) {
    return true;
  }
  if (['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH'].includes(codeStr)) {
    return true;
  }
  if (msg.includes('rate limit') || msg.includes('too many requests') || msg.includes('temporarily') || msg.includes('try again')) {
    return true;
  }

  return true;
}

function encodeRfc2047(text) {
  const str = String(text || '');
  if (!/[^\x20-\x7E]/.test(str)) return str;
  return `=?UTF-8?B?${Buffer.from(str, 'utf8').toString('base64')}?=`;
}

function formatAddress(name, email) {
  const cleanEmail = String(email || '').trim();
  const cleanName = String(name || '').replace(/[\r\n"<>]/g, '').trim();
  if (!cleanName) return cleanEmail;
  return `"${encodeRfc2047(cleanName)}" <${cleanEmail}>`;
}

function wrapBase64(b64) {
  return String(b64 || '').replace(/(.{76})/g, '$1\r\n');
}

/**
 * Constructs a standards-compliant RFC 2822 / MIME multipart email encoded
 * as base64url for Gmail API `users.messages.send`.
 */
export function buildRfc2822MimeMessage({
  fromName = '',
  fromEmail,
  to,
  replyToName = '',
  replyToEmail = '',
  subject = '',
  html = '',
  text = '',
  attachments = [],
  headers = {},
}) {
  const toList = (Array.isArray(to) ? to : String(to || '').split(','))
    .map((s) => s.trim())
    .filter(Boolean);

  const fromHeader = formatAddress(fromName, fromEmail);
  const altBoundary = `----=_MeridianAlt_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;
  const mixedBoundary = `----=_MeridianMix_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`;

  const topHeaders = [
    `From: ${fromHeader}`,
    `To: ${toList.join(', ')}`,
    ...(replyToEmail ? [`Reply-To: ${formatAddress(replyToName, replyToEmail)}`] : []),
    `Subject: ${encodeRfc2047(subject)}`,
    'MIME-Version: 1.0',
  ];

  for (const [k, v] of Object.entries(headers || {})) {
    const safeK = String(k).replace(/[^a-zA-Z0-9-]/g, '');
    const safeV = String(v || '').replace(/[\r\n]/g, ' ').trim();
    if (safeK && safeV) topHeaders.push(`${safeK}: ${safeV}`);
  }

  const plainBody = text || String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const alternativeParts = [
    `Content-Type: multipart/alternative; boundary="${altBoundary}"`,
    '',
    `--${altBoundary}`,
    'Content-Type: text/plain; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(plainBody, 'utf8').toString('base64')),
    `--${altBoundary}`,
    'Content-Type: text/html; charset="UTF-8"',
    'Content-Transfer-Encoding: base64',
    '',
    wrapBase64(Buffer.from(String(html || ''), 'utf8').toString('base64')),
    `--${altBoundary}--`,
  ];

  let fullLines;
  if (Array.isArray(attachments) && attachments.length > 0) {
    fullLines = [
      ...topHeaders,
      `Content-Type: multipart/mixed; boundary="${mixedBoundary}"`,
      '',
      `--${mixedBoundary}`,
      ...alternativeParts,
    ];
    for (const att of attachments) {
      const filename = String(att.filename || att.name || 'attachment').replace(/[\r\n"]/g, '');
      const contentType = att.contentType || 'application/octet-stream';
      const contentBuf = Buffer.isBuffer(att.content)
        ? att.content
        : Buffer.from(String(att.content || ''), 'utf8');
      fullLines.push(
        `--${mixedBoundary}`,
        `Content-Type: ${contentType}; name="${filename}"`,
        `Content-Disposition: attachment; filename="${filename}"`,
        'Content-Transfer-Encoding: base64',
        '',
        wrapBase64(contentBuf.toString('base64'))
      );
    }
    fullLines.push(`--${mixedBoundary}--`);
  } else {
    fullLines = [...topHeaders, ...alternativeParts];
  }

  const rawString = fullLines.join('\r\n');
  const rawBase64Url = Buffer.from(rawString, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

  return { rawBase64Url, fromHeader, toList };
}
