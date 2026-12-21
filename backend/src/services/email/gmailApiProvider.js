import { OAuth2Client } from 'google-auth-library';
import { env } from '../../config/env.js';
import { buildRfc2822MimeMessage } from './emailProvider.interface.js';

const GMAIL_SEND_ENDPOINT = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';

let testTokenProvider = null;

export function setGmailApiTestTokenProvider(fn) {
  if (env.isProduction) return;
  testTokenProvider = fn;
}

function createGmailOAuthClient(cfg) {
  const g = cfg?.gmail || {};
  const clientId = g.oauthClientId || env.gmail.clientId || env.googleDrive.clientId;
  const clientSecret = g.oauthClientSecret || env.gmail.clientSecret || env.googleDrive.clientSecret;
  const redirectUri = g.oauthRedirectUri || env.gmail.redirectUri || '';
  const refreshToken = g.oauthRefreshToken || '';

  if (!clientId || !clientSecret || !refreshToken) {
    return null;
  }

  const client = new OAuth2Client(clientId, clientSecret, redirectUri || undefined);
  client.setCredentials({ refresh_token: refreshToken });
  return client;
}

export const GmailApiProvider = {
  name: 'gmail_api',

  isConfigured(cfg) {
    const g = cfg?.gmail || {};
    if (!g.enabled) return false;
    const sender = g.connectedAccountEmail || g.userEmail;
    const clientId = g.oauthClientId || env.gmail.clientId || env.googleDrive.clientId;
    const clientSecret = g.oauthClientSecret || env.gmail.clientSecret || env.googleDrive.clientSecret;
    return Boolean(sender && clientId && clientSecret && g.oauthRefreshToken);
  },

  async verifyConnection(cfg) {
    const g = cfg?.gmail || {};
    const configuredSender = g.connectedAccountEmail || g.userEmail || '';

    if (!g.enabled) {
      return {
        provider: 'gmail_api',
        mode: 'rest_api',
        configured: Boolean(g.oauthRefreshToken && configuredSender),
        enabled: false,
        reachable: false,
        status: 'disabled',
        host: 'gmail.googleapis.com',
        port: 443,
        senderEmail: configuredSender,
      };
    }

    const client = createGmailOAuthClient(cfg);
    if (!client || !configuredSender) {
      return {
        provider: 'gmail_api',
        mode: 'rest_api',
        configured: false,
        enabled: true,
        reachable: false,
        status: 'unconfigured',
        host: 'gmail.googleapis.com',
        port: 443,
        senderEmail: configuredSender,
        error: 'Authorize an application Gmail sender via Google OAuth to enable Gmail API sending.',
      };
    }

    try {
      const tokenResp = await client.getAccessToken();
      const accessToken = tokenResp?.token;
      if (!accessToken) {
        return {
          provider: 'gmail_api',
          mode: 'rest_api',
          configured: true,
          enabled: true,
          reachable: false,
          status: 'revoked',
          host: 'gmail.googleapis.com',
          port: 443,
          senderEmail: configuredSender,
          error: 'Could not refresh Gmail OAuth access token. Reconnect Gmail API in Admin settings.',
        };
      }

      const [infoRes, tokenInfoRes] = await Promise.all([
        fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
          headers: { Authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(8000),
        }),
        fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(accessToken)}`, {
          signal: AbortSignal.timeout(8000),
        }).catch(() => null),
      ]);

      if (!infoRes.ok) {
        return {
          provider: 'gmail_api',
          mode: 'rest_api',
          configured: true,
          enabled: true,
          reachable: false,
          status: 'error',
          host: 'gmail.googleapis.com',
          port: 443,
          senderEmail: configuredSender,
          error: `Gmail OAuth userinfo HTTP ${infoRes.status}`,
        };
      }

      const info = await infoRes.json().catch(() => ({}));
      const tokenInfo = tokenInfoRes?.ok ? await tokenInfoRes.json().catch(() => ({})) : {};
      const scopes = String(tokenInfo?.scope || '');
      const hasSendScope = !scopes || scopes.includes('gmail.send') || scopes.includes('mail.google.com');

      return {
        provider: 'gmail_api',
        mode: 'rest_api',
        configured: true,
        enabled: true,
        reachable: hasSendScope,
        status: hasSendScope ? 'connected' : 'missing_scope',
        host: 'gmail.googleapis.com',
        port: 443,
        senderEmail: info?.email || configuredSender,
        senderVerified: true,
        grantedScopes: scopes.split(/\s+/).filter(Boolean),
        error: hasSendScope ? '' : 'Gmail authorization is missing the gmail.send scope.',
      };
    } catch (err) {
      const msg = String(err?.message || '');
      const revoked = msg.includes('invalid_grant') || msg.includes('Token has been expired or revoked');
      return {
        provider: 'gmail_api',
        mode: 'rest_api',
        configured: true,
        enabled: true,
        reachable: false,
        status: revoked ? 'revoked' : 'error',
        host: 'gmail.googleapis.com',
        port: 443,
        senderEmail: configuredSender,
        error: revoked
          ? 'Gmail authorization expired or was revoked. Reconnect Gmail API.'
          : msg || 'Gmail API check failed',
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
      category = 'transactional',
      isBulkCampaign = false,
      timeoutMs = 15000,
    }
  ) {
    if (!this.isConfigured(cfg)) {
      throw Object.assign(
        new Error('Gmail API provider is disabled or missing authorized sender OAuth credentials.'),
        { status: 400, responseCode: 530 }
      );
    }

    if (
      (isBulkCampaign || category === 'newsletter' || category === 'marketing' || category === 'app_update') &&
      !cfg.gmail.allowBulkNewsletter
    ) {
      throw Object.assign(
        new Error(
          'Gmail API is restricted from bulk newsletter/marketing campaign sending by policy. Configure Brevo REST API for bulk campaigns.'
        ),
        { status: 403, responseCode: 554 }
      );
    }

    const effectiveFrom = senderEmail || cfg.gmail.connectedAccountEmail || cfg.gmail.userEmail;
    if (!effectiveFrom) {
      throw Object.assign(new Error('Gmail API sender email address is missing'), {
        status: 400,
        responseCode: 530,
      });
    }

    const client = createGmailOAuthClient(cfg);
    if (!client) {
      throw Object.assign(new Error('Gmail API OAuth credentials missing'), {
        status: 401,
        responseCode: 535,
      });
    }

    let accessToken;
    try {
      if (testTokenProvider && !env.isProduction) {
        accessToken = await testTokenProvider(cfg);
      } else {
        const tokenResp = await client.getAccessToken();
        accessToken = tokenResp?.token;
      }
    } catch (authErr) {
      throw Object.assign(
        new Error(`Gmail API authorization failed (${authErr?.message || 'invalid_grant'}). Reconnect Gmail API.`),
        { status: 401, responseCode: 535, ambiguousDelivery: false }
      );
    }

    if (!accessToken) {
      throw Object.assign(new Error('Gmail API did not yield an access token'), {
        status: 401,
        responseCode: 535,
        ambiguousDelivery: false,
      });
    }

    const { rawBase64Url, toList } = buildRfc2822MimeMessage({
      fromName: senderName || cfg.gmail.senderName || 'Meridian',
      fromEmail: effectiveFrom,
      to,
      replyToName,
      replyToEmail,
      subject,
      html,
      text,
      attachments,
    });

    let res;
    try {
      res = await fetch(GMAIL_SEND_ENDPOINT, {
        method: 'POST',
        signal: AbortSignal.timeout(Math.max(3000, Number(timeoutMs) || 15000)),
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
          accept: 'application/json',
        },
        body: JSON.stringify({ raw: rawBase64Url }),
      });
    } catch (networkErr) {
      const name = String(networkErr?.name || '');
      const msg = String(networkErr?.message || '');
      const ambiguousDelivery =
        name === 'TimeoutError' ||
        name === 'AbortError' ||
        msg.toLowerCase().includes('aborted') ||
        msg.toLowerCase().includes('timeout');
      throw Object.assign(new Error(`Gmail API send failed: ${msg || 'Network error'}`), {
        ambiguousDelivery,
        status: 504,
        responseCode: 421,
      });
    }

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      const status = res.status;
      throw Object.assign(
        new Error(`Gmail API HTTP ${status}: ${errBody.slice(0, 260)}`),
        {
          status,
          responseCode: status === 401 || status === 403 ? 535 : status >= 500 || status === 429 ? 421 : 550,
          ambiguousDelivery: false,
        }
      );
    }

    const data = await res.json().catch(() => ({}));
    return {
      provider: 'gmail_api',
      messageId: String(data?.id || `gmail-api-${Date.now()}`),
      accepted: toList,
      rejected: [],
      status: 'accepted',
      providerResponse: `${res.status} Gmail REST API v1`,
      from: effectiveFrom,
      replyTo: replyToEmail || '',
    };
  },
};
