import mongoose from 'mongoose';
import { env } from '../../config/env.js';
import { EmailTemplate, SystemSetting } from '../../database/models/index.js';
import { ApiError } from '../../utils/ApiError.js';

const BRANDING_SETTING_KEY = 'email_studio_branding';

export const DEFAULT_EMAIL_BRANDING = {
  brandName: env.appName || 'Meridian',
  logoUrl: '',
  logoWidthPx: 36,
  headerBgColor: '#FFFFFF',
  canvasBgColor: '#F8FAFC',
  accentColor: '#2563EB',
  textColor: '#0F172A',
  footerText: 'Meridian Private Video Conferencing — Calm, simple meetings outside the call.',
  contactEmail: '',
  supportEmail: '',
  websiteUrl: env.frontendUrl || 'http://localhost:5173',
  privacyUrl: `${env.frontendUrl || 'http://localhost:5173'}/privacy-policy`,
  termsUrl: `${env.frontendUrl || 'http://localhost:5173'}/terms`,
  unsubscribeLabel: 'Manage email preferences or unsubscribe',
  socialLinks: [],
};

export const EMAIL_STYLE_PRESETS = {
  minimal_clean: {
    id: 'minimal_clean',
    name: 'Minimal Clean',
    cardBg: '#FFFFFF',
    borderColor: '#E2E8F0',
    headerBandBg: '#FFFFFF',
    headerBandColor: '#0F172A',
    headingFont: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
  editorial_card: {
    id: 'editorial_card',
    name: 'Editorial Digest',
    cardBg: '#FFFFFF',
    borderColor: '#CBD5E1',
    headerBandBg: '#F8FAFC',
    headerBandColor: '#0F172A',
    headingFont: "Georgia, 'Times New Roman', serif",
  },
  executive_bold: {
    id: 'executive_bold',
    name: 'Executive Bold',
    cardBg: '#FFFFFF',
    borderColor: '#CBD5E1',
    headerBandBg: '#1E293B',
    headerBandColor: '#FFFFFF',
    headingFont: "'Plus Jakarta Sans', 'Inter', sans-serif",
  },
  security_alert: {
    id: 'security_alert',
    name: 'Security Notice',
    cardBg: '#FFFFFF',
    borderColor: '#FECACA',
    headerBandBg: '#FEF2F2',
    headerBandColor: '#991B1B',
    headingFont: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif",
  },
};

export const SUPPORTED_BLOCK_TYPES = [
  'header',
  'logo_brand',
  'hero',
  'heading',
  'paragraph',
  'image',
  'cta_button',
  'divider',
  'spacer',
  'two_column',
  'three_column',
  'feature_grid',
  'bullet_list',
  'numbered_list',
  'quote',
  'social_links',
  'contact_details',
  'footer',
  'unsubscribe',
  'custom_html',
];

export function escapeEmailVar(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function sanitizeEmailHtml(html) {
  return String(html || '')
    .replace(/<\s*script[^>]*>[\s\S]*?<\s*\/\s*script>/gi, '')
    .replace(/<\s*(iframe|object|embed|form|link|meta|base)[^>]*>[\s\S]*?(<\s*\/\s*\1>)?/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(['"])\s*(javascript:|vbscript:|data:text\/html)/gi, '$1=$2#blocked:');
}

export function sanitizeEmailUrl(rawUrl) {
  const val = String(rawUrl || '').trim();
  if (!val) return '';
  if (/^\{\{\s*[a-zA-Z0-9_.]+\s*\}\}$/.test(val)) return val;
  if (/^https?:\/\//i.test(val) || val.startsWith('/')) return val;
  return '';
}

function lookupVariableValue(variables, pathKey) {
  if (!variables || !pathKey) return '';
  if (Object.prototype.hasOwnProperty.call(variables, pathKey)) {
    return variables[pathKey] ?? '';
  }
  const parts = String(pathKey).split('.');
  let cur = variables;
  for (const part of parts) {
    if (cur && typeof cur === 'object' && Object.prototype.hasOwnProperty.call(cur, part)) {
      cur = cur[part];
    } else {
      cur = undefined;
      break;
    }
  }
  if (cur !== undefined && cur !== null && typeof cur !== 'object') {
    return cur;
  }
  // Map common dot-notation aliases cleanly onto camelCase fallback keys
  const aliasMap = {
    'user.name': 'userName',
    'user.email': 'userEmail',
    'otp.code': 'otpCode',
    'meeting.title': 'meetingTitle',
    'meeting.url': 'meetingUrl',
    'meeting.date': 'meetingDate',
    'meeting.time': 'meetingTime',
    'meeting.code': 'meetingCode',
    'meeting.host': 'hostName',
    'recording.url': 'recordingLink',
    'application.name': 'appName',
    'application.supportEmail': 'supportEmail',
  };
  const camel = aliasMap[pathKey];
  if (camel && variables[camel] !== undefined) return variables[camel];
  return '';
}

export function buildExtendedVariablesMap(variables = {}, branding = DEFAULT_EMAIL_BRANDING) {
  const baseUrl = branding?.websiteUrl || env.frontendUrl || 'http://localhost:5173';
  const appName =
    variables.application?.name || variables.appName || branding?.brandName || env.appName || 'Meridian';
  const merged = {
    appName,
    userName: variables.user?.name || variables.userName || 'Alex Morgan',
    userEmail: variables.user?.email || variables.userEmail || 'alex@example.com',
    hostName: variables.meeting?.host || variables.hostName || 'Jordan Lee',
    otpCode: variables.otp?.code || variables.otpCode || '482910',
    meetingTitle: variables.meeting?.title || variables.meetingTitle || 'Weekly Architecture Review',
    meetingCode: variables.meeting?.code || variables.meetingCode || 'kxp-4920-mrv',
    meetingDate: variables.meeting?.date || variables.meetingDate || 'Monday, Dec 22',
    meetingTime: variables.meeting?.time || variables.meetingTime || '10:00 AM UTC',
    meetingUrl: variables.meeting?.url || variables.meetingUrl || `${baseUrl}/join/kxp-4920-mrv`,
    recordingLink: variables.recording?.url || variables.recordingLink || `${baseUrl}/recordings`,
    dashboardUrl: variables.dashboardUrl || baseUrl,
    settingsUrl: variables.settingsUrl || `${baseUrl}/settings?tab=recording`,
    resetUrl: variables.resetUrl || `${baseUrl}/reset-password`,
    verifyUrl: variables.verifyUrl || `${baseUrl}/newsletter/verify`,
    preferencesUrl: variables.preferencesUrl || `${baseUrl}/newsletter/preferences`,
    unsubscribeUrl: variables.unsubscribeUrl || variables.preferencesUrl || `${baseUrl}/newsletter/preferences`,
    expiresMinutes: variables.expiresMinutes || '10',
    destination: variables.destination || 'Google Drive',
    providerName: variables.providerName || 'Google Drive',
    errorMessage: variables.errorMessage || 'Network timeout during upload',
    eventTitle: variables.eventTitle || 'New login detected',
    eventDetails: variables.eventDetails || 'Signed in from a recognized browser.',
    timestamp: variables.timestamp || new Date().toUTCString(),
    title: variables.title || 'New Platform Update',
    bodyMessage: variables.bodyMessage || 'Personal cloud storage and upgraded diagnostics are now live.',
    supportEmail:
      variables.application?.supportEmail ||
      variables.supportEmail ||
      branding?.supportEmail ||
      branding?.contactEmail ||
      'support@meridian.local',
    ...variables,
  };
  merged.user = { name: merged.userName, email: merged.userEmail, ...(variables.user || {}) };
  merged.otp = { code: merged.otpCode, ...(variables.otp || {}) };
  merged.meeting = {
    title: merged.meetingTitle,
    code: merged.meetingCode,
    date: merged.meetingDate,
    time: merged.meetingTime,
    url: merged.meetingUrl,
    host: merged.hostName,
    ...(variables.meeting || {}),
  };
  merged.recording = { url: merged.recordingLink, ...(variables.recording || {}) };
  merged.application = {
    name: merged.appName,
    supportEmail: merged.supportEmail,
    ...(variables.application || {}),
  };
  return merged;
}

export function interpolateTemplateString(tpl, variables = {}, { escapeValues = true } = {}) {
  return String(tpl || '').replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_match, key) => {
    const val = lookupVariableValue(variables, key);
    return escapeValues ? escapeEmailVar(val) : String(val);
  });
}

export function extractEmailPlainText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr)>/gi, '\n')
    .replace(/<a[^>]*href=['"]([^'"]+)['"][^>]*>([\s\S]*?)<\/a>/gi, '$2 ($1)')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function validateTemplateBeforeSend({ subject, html, requiredVariables = [], providedVariables = {} }) {
  const missingVars = [];
  for (const reqVar of requiredVariables) {
    const val = lookupVariableValue(providedVariables, reqVar);
    if (val === '' || val === undefined || val === null) {
      missingVars.push(reqVar);
    }
  }
  const hasInvalidLinks = /(href|src)\s*=\s*['"]#blocked:/i.test(String(html || ''));
  const errors = [];
  if (!String(subject || '').trim()) errors.push('Subject line is required');
  if (!String(html || '').trim()) errors.push('Email body HTML cannot be empty');
  if (missingVars.length) errors.push(`Missing required variables: ${missingVars.join(', ')}`);
  if (hasInvalidLinks) errors.push('Unsafe link or image URL scheme was detected');
  return { valid: errors.length === 0, errors, missingVars };
}

export async function getEmailBrandingConfig() {
  if (mongoose.connection.readyState !== 1) return { ...DEFAULT_EMAIL_BRANDING };
  const doc = await SystemSetting.findOne({ key: BRANDING_SETTING_KEY });
  return { ...DEFAULT_EMAIL_BRANDING, ...(doc?.value || {}) };
}

export async function updateEmailBrandingConfig(patch = {}, actorUserId = null) {
  const curr = await getEmailBrandingConfig();
  const next = {
    ...curr,
    ...(typeof patch.brandName === 'string' ? { brandName: patch.brandName.trim() } : {}),
    ...(typeof patch.logoUrl === 'string' ? { logoUrl: sanitizeEmailUrl(patch.logoUrl) } : {}),
    ...(patch.logoWidthPx !== undefined ? { logoWidthPx: Math.max(20, Math.min(200, Number(patch.logoWidthPx) || 36)) } : {}),
    ...(typeof patch.headerBgColor === 'string' ? { headerBgColor: patch.headerBgColor.trim() } : {}),
    ...(typeof patch.canvasBgColor === 'string' ? { canvasBgColor: patch.canvasBgColor.trim() } : {}),
    ...(typeof patch.accentColor === 'string' ? { accentColor: patch.accentColor.trim() } : {}),
    ...(typeof patch.textColor === 'string' ? { textColor: patch.textColor.trim() } : {}),
    ...(typeof patch.footerText === 'string' ? { footerText: patch.footerText.trim() } : {}),
    ...(typeof patch.contactEmail === 'string' ? { contactEmail: patch.contactEmail.trim() } : {}),
    ...(typeof patch.supportEmail === 'string' ? { supportEmail: patch.supportEmail.trim() } : {}),
    ...(typeof patch.websiteUrl === 'string' ? { websiteUrl: sanitizeEmailUrl(patch.websiteUrl) } : {}),
    ...(typeof patch.privacyUrl === 'string' ? { privacyUrl: sanitizeEmailUrl(patch.privacyUrl) } : {}),
    ...(typeof patch.termsUrl === 'string' ? { termsUrl: sanitizeEmailUrl(patch.termsUrl) } : {}),
    ...(typeof patch.unsubscribeLabel === 'string' ? { unsubscribeLabel: patch.unsubscribeLabel.trim() } : {}),
    ...(Array.isArray(patch.socialLinks)
      ? {
          socialLinks: patch.socialLinks
            .slice(0, 8)
            .map((s) => ({ label: String(s.label || '').trim(), url: sanitizeEmailUrl(s.url) }))
            .filter((s) => s.label && s.url),
        }
      : {}),
  };
  await SystemSetting.findOneAndUpdate(
    { key: BRANDING_SETTING_KEY },
    { $set: { value: next, updatedBy: actorUserId } },
    { upsert: true, new: true }
  );
  return next;
}

function renderBlockHtml(block, ctx) {
  if (!block || !block.type) return '';
  const { branding, style, variables } = ctx;
  const accent = branding.accentColor || '#2563EB';
  const interp = (s) => interpolateTemplateString(s || '', variables, { escapeValues: true });
  const interpUrl = (s) => {
    const clean = sanitizeEmailUrl(s);
    return clean ? interpolateTemplateString(clean, variables, { escapeValues: true }) : '#';
  };

  switch (block.type) {
    case 'header':
      return `<div style="margin-bottom:16px;text-align:${block.align === 'center' ? 'center' : 'left'};">
        ${block.eyebrow ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.06em;text-transform:uppercase;color:${accent};margin-bottom:6px;">${interp(block.eyebrow)}</div>` : ''}
        <h1 style="margin:0;font-family:${style.headingFont};font-size:22px;line-height:1.28;color:${branding.textColor || '#0F172A'};">${interp(block.title)}</h1>
      </div>`;

    case 'logo_brand':
      return `<div style="display:flex;align-items:center;gap:10px;padding-bottom:16px;margin-bottom:16px;border-bottom:1px solid ${style.borderColor};">
        ${block.logoUrl || branding.logoUrl ? `<img src="${interpUrl(block.logoUrl || branding.logoUrl)}" alt="${interp(block.brandName || branding.brandName)}" width="${Number(block.logoWidthPx || branding.logoWidthPx || 32)}" style="display:block;border-radius:8px;" />` : ''}
        <div>
          <div style="font-size:14px;font-weight:700;color:${branding.textColor};">${interp(block.brandName || branding.brandName)}</div>
          ${block.tagline ? `<div style="font-size:11px;color:#64748B;">${interp(block.tagline)}</div>` : ''}
        </div>
      </div>`;

    case 'hero':
      return `<div style="background:${block.bgColor || '#F1F5F9'};border-radius:14px;padding:22px;margin:14px 0;">
        ${block.eyebrow ? `<div style="font-size:11px;font-weight:700;letter-spacing:0.05em;text-transform:uppercase;color:${accent};margin-bottom:6px;">${interp(block.eyebrow)}</div>` : ''}
        <h2 style="margin:0 0 8px;font-family:${style.headingFont};font-size:20px;line-height:1.3;color:#0F172A;">${interp(block.title)}</h2>
        ${block.subtitle ? `<p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">${interp(block.subtitle)}</p>` : ''}
        ${block.buttonLabel && block.buttonUrl ? `<a href="${interpUrl(block.buttonUrl)}" style="display:inline-block;background:${accent};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:10px 20px;border-radius:9999px;">${interp(block.buttonLabel)}</a>` : ''}
      </div>`;

    case 'heading': {
      const size = block.level === 'h1' ? '22px' : block.level === 'h3' ? '16px' : '18px';
      return `<div style="margin:16px 0 8px;font-family:${style.headingFont};font-size:${size};font-weight:700;line-height:1.35;color:#0F172A;">${interp(block.text)}</div>`;
    }

    case 'paragraph':
      return `<p style="margin:0 0 12px;font-size:14px;line-height:1.65;color:#334155;">${interp(block.text).replace(/\n/g, '<br/>')}</p>`;

    case 'image':
      if (!block.src) return '';
      return `<div style="margin:14px 0;text-align:center;">
        ${block.linkUrl ? `<a href="${interpUrl(block.linkUrl)}">` : ''}
        <img src="${interpUrl(block.src)}" alt="${interp(block.alt || 'Image')}" style="max-width:100%;width:${Number(block.width) || 520}px;border-radius:12px;display:inline-block;" />
        ${block.linkUrl ? '</a>' : ''}
      </div>`;

    case 'cta_button':
      return `<div style="margin:18px 0;text-align:${block.align || 'left'};">
        <a href="${interpUrl(block.url)}" style="display:inline-block;background:${block.bgColor || accent};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:14px;padding:11px 22px;border-radius:9999px;">${interp(block.label || 'Open Link')}</a>
      </div>`;

    case 'divider':
      return `<hr style="border:none;border-top:1px solid ${block.color || '#E2E8F0'};margin:18px 0;" />`;

    case 'spacer':
      return `<div style="height:${Math.max(4, Math.min(80, Number(block.heightPx) || 16))}px;"></div>`;

    case 'two_column':
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;border-collapse:collapse;">
        <tr>
          <td width="49%" valign="top" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:12px;">
            <div style="font-size:13px;font-weight:600;color:#0F172A;margin-bottom:4px;">${interp(block.leftTitle)}</div>
            <div style="font-size:12px;line-height:1.5;color:#475569;">${interp(block.leftBody)}</div>
          </td>
          <td width="2%"></td>
          <td width="49%" valign="top" style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:10px;padding:12px;">
            <div style="font-size:13px;font-weight:600;color:#0F172A;margin-bottom:4px;">${interp(block.rightTitle)}</div>
            <div style="font-size:12px;line-height:1.5;color:#475569;">${interp(block.rightBody)}</div>
          </td>
        </tr>
      </table>`;

    case 'three_column': {
      const cols = Array.isArray(block.items) ? block.items.slice(0, 3) : [];
      return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:14px 0;border-collapse:collapse;">
        <tr>${cols
          .map(
            (c) => `<td valign="top" style="width:33%;padding:8px;background:#F8FAFC;border:1px solid #E2E8F0;">
              <div style="font-size:12px;font-weight:600;color:#0F172A;">${interp(c.title)}</div>
              <div style="font-size:11px;line-height:1.45;color:#475569;margin-top:4px;">${interp(c.body)}</div>
            </td>`
          )
          .join('')}</tr>
      </table>`;
    }

    case 'feature_grid': {
      const items = Array.isArray(block.items) ? block.items : [];
      return `<div style="margin:14px 0;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:12px;padding:14px;">
        ${block.title ? `<div style="font-size:13px;font-weight:600;color:#0F172A;margin-bottom:8px;">${interp(block.title)}</div>` : ''}
        ${items
          .map(
            (it) => `<div style="margin-bottom:8px;">
              <div style="font-size:13px;font-weight:600;color:#0F172A;">${interp(it.heading)}</div>
              <div style="font-size:12px;color:#475569;">${interp(it.description)}</div>
            </div>`
          )
          .join('')}
      </div>`;
    }

    case 'bullet_list':
    case 'numbered_list': {
      const tag = block.type === 'numbered_list' ? 'ol' : 'ul';
      const list = Array.isArray(block.items) ? block.items : [];
      return `<${tag} style="margin:0 0 14px;padding-left:20px;font-size:14px;line-height:1.65;color:#334155;">
        ${list.map((li) => `<li style="margin-bottom:4px;">${interp(li)}</li>`).join('')}
      </${tag}>`;
    }

    case 'quote':
      return `<blockquote style="margin:14px 0;padding:12px 16px;border-left:3px solid ${accent};background:#F8FAFC;border-radius:0 10px 10px 0;">
        <p style="margin:0;font-size:14px;font-style:italic;color:#1E293B;">“${interp(block.text)}”</p>
        ${block.author ? `<footer style="margin-top:6px;font-size:12px;color:#64748B;">— ${interp(block.author)}</footer>` : ''}
      </blockquote>`;

    case 'social_links': {
      const links = (Array.isArray(block.items) && block.items.length ? block.items : branding.socialLinks) || [];
      if (!links.length) return '';
      return `<div style="margin:14px 0;font-size:12px;color:#475569;">
        ${links
          .map(
            (l) => `<a href="${interpUrl(l.url)}" style="color:${accent};text-decoration:none;margin-right:12px;font-weight:500;">${interp(l.label)}</a>`
          )
          .join('')}
      </div>`;
    }

    case 'contact_details':
      return `<div style="margin:14px 0;font-size:12px;color:#64748B;background:#F8FAFC;border-radius:10px;padding:10px 12px;">
        <div><strong>Support:</strong> ${interp(block.email || branding.supportEmail || branding.contactEmail || variables.supportEmail)}</div>
        ${block.website || branding.websiteUrl ? `<div><strong>Website:</strong> <a href="${interpUrl(block.website || branding.websiteUrl)}" style="color:${accent};">${interp(block.website || branding.websiteUrl)}</a></div>` : ''}
        ${block.note ? `<div style="margin-top:4px;">${interp(block.note)}</div>` : ''}
      </div>`;

    case 'footer':
      return `<div style="margin-top:16px;padding-top:12px;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;">
        <div>${interp(block.text || branding.footerText)}</div>
        ${block.legalNote ? `<div style="margin-top:4px;">${interp(block.legalNote)}</div>` : ''}
      </div>`;

    case 'unsubscribe':
      return `<div style="margin-top:12px;font-size:11px;color:#64748B;">
        ${block.text ? `${interp(block.text)} ` : ''}
        <a href="${interpUrl(block.linkUrl || '{{unsubscribeUrl}}')}" style="color:${accent};text-decoration:underline;">${interp(block.linkLabel || branding.unsubscribeLabel)}</a>
      </div>`;

    case 'custom_html': {
      const cleaned = sanitizeEmailHtml(block.html || '');
      return interpolateTemplateString(cleaned, variables, { escapeValues: true });
    }

    default:
      return '';
  }
}

export function compileEmailDocument({
  previewText = '',
  blocks = [],
  innerHtml = '',
  stylePreset = 'minimal_clean',
  branding = DEFAULT_EMAIL_BRANDING,
  useGlobalHeader = true,
  useGlobalFooter = true,
  variables = {},
  includeUnsubscribeFooter = false,
}) {
  const style = EMAIL_STYLE_PRESETS[stylePreset] || EMAIL_STYLE_PRESETS.minimal_clean;
  const accent = branding.accentColor || '#2563EB';
  const appVars = buildExtendedVariablesMap(variables, branding);

  const compiledContent =
    Array.isArray(blocks) && blocks.length > 0
      ? blocks.map((b) => renderBlockHtml(b, { branding, style, variables: appVars })).join('\n')
      : interpolateTemplateString(sanitizeEmailHtml(innerHtml), appVars, { escapeValues: true });

  const headerHtml = useGlobalHeader
    ? `<div style="padding:18px 28px;background:${style.headerBandBg};border-bottom:1px solid ${style.borderColor};border-radius:16px 16px 0 0;">
        <span style="font-size:13px;font-weight:700;letter-spacing:0.04em;text-transform:uppercase;color:${stylePreset === 'executive_bold' ? '#FFFFFF' : accent};">${escapeEmailVar(branding.brandName || appVars.appName)}</span>
      </div>`
    : '';

  const privacyUrl = sanitizeEmailUrl(branding.privacyUrl || `${appVars.dashboardUrl}/privacy-policy`);
  const termsUrl = sanitizeEmailUrl(branding.termsUrl || `${appVars.dashboardUrl}/terms`);

  const footerHtml = useGlobalFooter
    ? `<div style="padding:16px 28px 22px;border-top:1px solid ${style.borderColor};font-size:11px;line-height:1.55;color:#64748B;">
        <div>${escapeEmailVar(branding.footerText || '')}</div>
        <div style="margin-top:6px;">
          <a href="${escapeEmailVar(privacyUrl)}" style="color:${accent};text-decoration:none;">Privacy Policy</a> ·
          <a href="${escapeEmailVar(termsUrl)}" style="color:${accent};text-decoration:none;">Terms</a>
          ${includeUnsubscribeFooter ? ` · <a href="${escapeEmailVar(appVars.unsubscribeUrl)}" style="color:${accent};text-decoration:underline;">${escapeEmailVar(branding.unsubscribeLabel || 'Unsubscribe')}</a>` : ''}
        </div>
      </div>`
    : '';

  const preheaderHtml = previewText
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;opacity:0;">${escapeEmailVar(interpolateTemplateString(previewText, appVars, { escapeValues: false }))}</div>`
    : '';

  const fullHtml = `
  <!doctype html>
  <html>
  <body style="margin:0;padding:0;background:${branding.canvasBgColor || '#F8FAFC'};font-family:'Inter',-apple-system,BlinkMacSystemFont,sans-serif;color:${branding.textColor || '#0F172A'};">
    ${preheaderHtml}
    <div style="max-width:600px;margin:0 auto;padding:24px 16px;">
      <div style="background:${style.cardBg};border:1px solid ${style.borderColor};border-radius:16px;overflow:hidden;">
        ${headerHtml}
        <div style="padding:26px 28px;color:#334155;font-size:14px;line-height:1.6;">
          ${compiledContent}
        </div>
        ${footerHtml}
      </div>
    </div>
  </body>
  </html>`;

  return { html: fullHtml, appVars };
}

function makeTemplate({
  key,
  name,
  category,
  description,
  stylePreset = 'minimal_clean',
  variables = [],
  requiredVariables = [],
  subject,
  previewText = '',
  blocks = [],
  htmlBody,
  textBody,
}) {
  return {
    key,
    name,
    category,
    description,
    stylePreset,
    variables,
    requiredVariables,
    subject,
    previewText,
    blocks,
    htmlBody,
    textBody,
    isSystem: true,
  };
}

export const DEFAULT_TEMPLATES = [
  // ── AUTHENTICATION & OTP ─────────────────────────────────────────
  makeTemplate({
    key: 'email_otp',
    name: 'Email OTP Verification Code',
    category: 'otp',
    stylePreset: 'security_alert',
    description: 'High-priority 6-digit single-use verification code.',
    variables: ['user.name', 'otp.code', 'expiresMinutes', 'application.name'],
    requiredVariables: ['otp.code'],
    subject: '{{otp.code}} is your {{application.name}} verification code',
    previewText: 'Your single-use verification code expires in {{expiresMinutes}} minutes.',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Security Verification', title: 'Confirm your email address' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, enter this 6-digit verification code to continue. It expires in {{expiresMinutes}} minutes.' },
      { id: 'b3', type: 'hero', eyebrow: 'One-Time Code', title: '{{otp.code}}', subtitle: 'Never share this code with anyone.' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Your 6-digit verification code is <strong>{{otp.code}}</strong>. It expires in {{expiresMinutes}} minutes.</p>',
    textBody: 'Your {{application.name}} verification code is {{otp.code}}. Expires in {{expiresMinutes}} minutes.',
  }),
  makeTemplate({
    key: 'welcome',
    name: 'Welcome to Meridian',
    category: 'transactional',
    stylePreset: 'minimal_clean',
    description: 'Sent after new private account registration.',
    variables: ['user.name', 'application.name', 'dashboardUrl'],
    subject: 'Welcome to {{application.name}}, {{user.name}}',
    previewText: 'Your private video conferencing space is ready.',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Account Ready', title: 'Welcome to {{application.name}}, {{user.name}}' },
      { id: 'b2', type: 'paragraph', text: 'Your private workspace is set up. Launch instant rooms, schedule meetings, and connect your personal cloud drive in Settings.' },
      { id: 'b3', type: 'cta_button', label: 'Open Dashboard', url: '{{dashboardUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Your private <strong>{{application.name}}</strong> account is ready. You can start instant calls, schedule meetings, and connect your personal cloud drive in Settings.</p><p><a href="{{dashboardUrl}}">Open your dashboard</a></p>',
    textBody: 'Hi {{user.name}}, your {{application.name}} account is ready at {{dashboardUrl}}.',
  }),
  makeTemplate({
    key: 'email_verification',
    name: 'Account Email Verification',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Verifies account email ownership.',
    variables: ['user.name', 'application.name', 'verifyUrl'],
    subject: 'Verify your {{application.name}} email address',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Verify Email', title: 'Confirm your email address' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, confirm your email address using the button below.' },
      { id: 'b3', type: 'cta_button', label: 'Verify Email', url: '{{verifyUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Confirm your email address by opening the link below:</p><p><a href="{{verifyUrl}}">Verify email</a></p>',
    textBody: 'Verify your {{application.name}} email: {{verifyUrl}}',
  }),
  makeTemplate({
    key: 'password_reset',
    name: 'Password Reset',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Password recovery email with expiring reset link.',
    variables: ['user.name', 'resetUrl', 'expiresMinutes', 'application.name'],
    subject: 'Reset your {{application.name}} password',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Password Reset', title: 'Reset your password' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, use the link below to reset your password within {{expiresMinutes}} minutes.' },
      { id: 'b3', type: 'cta_button', label: 'Reset Password', url: '{{resetUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>We received a request to reset your password. This link expires in {{expiresMinutes}} minutes.</p><p><a href="{{resetUrl}}">Reset Password</a></p>',
    textBody: 'Reset your {{application.name}} password ({{expiresMinutes}} min): {{resetUrl}}',
  }),
  makeTemplate({
    key: 'security_alert',
    name: 'Account Security Alert',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Sent when passwords, sessions, 2FA, or roles change.',
    variables: ['user.name', 'eventTitle', 'eventDetails', 'timestamp', 'application.name'],
    subject: 'Security alert: {{eventTitle}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Security Notice', title: '{{eventTitle}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, {{eventDetails}}' },
      { id: 'b3', type: 'paragraph', text: 'Recorded at: {{timestamp}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>{{eventDetails}}</p><p><strong>Time:</strong> {{timestamp}}</p>',
    textBody: 'Security alert ({{eventTitle}}): {{eventDetails}} at {{timestamp}}',
  }),
  makeTemplate({
    key: 'new_login_alert',
    name: 'New Sign-In Notification',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Notifies account holders of a sign-in from a new device.',
    variables: ['user.name', 'eventDetails', 'timestamp', 'application.name'],
    subject: 'New sign-in to your {{application.name}} account',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Account Activity', title: 'New sign-in detected' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, a new sign-in occurred: {{eventDetails}} ({{timestamp}}).' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><p>New sign-in detected: {{eventDetails}} at {{timestamp}}.</p>',
    textBody: 'New sign-in to {{application.name}}: {{eventDetails}} at {{timestamp}}.',
  }),

  // ── MEETINGS ───────────────────────────────────────────────────────
  makeTemplate({
    key: 'meeting_invite',
    name: 'Meeting Invitation',
    category: 'meeting_reminder',
    stylePreset: 'minimal_clean',
    description: 'Sent to invited attendees when a meeting is scheduled.',
    variables: ['meeting.host', 'meeting.title', 'meeting.code', 'meeting.date', 'meeting.time', 'meeting.url', 'application.name'],
    subject: 'Invitation: {{meeting.title}} ({{meeting.code}})',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Meeting Invitation', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: '{{meeting.host}} invited you to join on {{meeting.date}} at {{meeting.time}} (Code: {{meeting.code}}).' },
      { id: 'b3', type: 'cta_button', label: 'Join Meeting', url: '{{meeting.url}}' },
    ],
    htmlBody:
      '<p><strong>{{meeting.host}}</strong> invited you to <strong>{{meeting.title}}</strong>.</p><p><strong>When:</strong> {{meeting.date}} at {{meeting.time}}<br/><strong>Code:</strong> {{meeting.code}}</p><p><a href="{{meeting.url}}">Join Meeting</a></p>',
    textBody: '{{meeting.host}} invited you to {{meeting.title}} ({{meeting.code}}): {{meeting.url}}',
  }),
  makeTemplate({
    key: 'meeting_scheduled',
    name: 'Meeting Scheduled Confirmation',
    category: 'meeting_reminder',
    stylePreset: 'minimal_clean',
    description: 'Confirmation sent to the host after scheduling a call.',
    variables: ['meeting.title', 'meeting.code', 'meeting.date', 'meeting.time', 'meeting.url'],
    subject: 'Scheduled: {{meeting.title}} ({{meeting.code}})',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Meeting Scheduled', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Your call is scheduled for {{meeting.date}} at {{meeting.time}}. Share code {{meeting.code}} with participants.' },
      { id: 'b3', type: 'cta_button', label: 'Open Pre-Join', url: '{{meeting.url}}' },
    ],
    htmlBody: '<p>Scheduled <strong>{{meeting.title}}</strong> for {{meeting.date}} at {{meeting.time}}.</p><p><a href="{{meeting.url}}">Open Pre-Join</a></p>',
    textBody: 'Scheduled {{meeting.title}} for {{meeting.date}} {{meeting.time}}: {{meeting.url}}',
  }),
  makeTemplate({
    key: 'meeting_reminder',
    name: 'Scheduled Meeting Reminder',
    category: 'meeting_reminder',
    stylePreset: 'minimal_clean',
    description: 'Sent ahead of a scheduled call.',
    variables: ['user.name', 'meeting.host', 'meeting.title', 'meeting.code', 'meeting.date', 'meeting.time', 'meeting.url'],
    subject: 'Reminder: {{meeting.title}} starts soon ({{meeting.code}})',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Starting Soon', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, reminder that {{meeting.title}} hosted by {{meeting.host}} starts on {{meeting.date}} at {{meeting.time}}.' },
      { id: 'b3', type: 'cta_button', label: 'Join Now', url: '{{meeting.url}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Reminder that <strong>{{meeting.title}}</strong> hosted by {{meeting.host}} begins on {{meeting.date}} at {{meeting.time}}.</p><p><a href="{{meeting.url}}">Join Meeting</a></p>',
    textBody: 'Reminder: {{meeting.title}} begins {{meeting.date}} {{meeting.time}}. Join: {{meeting.url}}',
  }),
  makeTemplate({
    key: 'meeting_updated',
    name: 'Meeting Updated Notification',
    category: 'meeting_reminder',
    stylePreset: 'minimal_clean',
    description: 'Alerts attendees when date, time, or details change.',
    variables: ['meeting.host', 'meeting.title', 'meeting.date', 'meeting.time', 'meeting.url'],
    subject: 'Updated: {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Schedule Updated', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: '{{meeting.host}} updated the meeting time to {{meeting.date}} at {{meeting.time}}.' },
      { id: 'b3', type: 'cta_button', label: 'View Meeting', url: '{{meeting.url}}' },
    ],
    htmlBody: '<p>{{meeting.host}} updated <strong>{{meeting.title}}</strong> to {{meeting.date}} at {{meeting.time}}.</p>',
    textBody: 'Updated {{meeting.title}} to {{meeting.date}} {{meeting.time}}: {{meeting.url}}',
  }),
  makeTemplate({
    key: 'meeting_cancelled',
    name: 'Meeting Cancelled Notification',
    category: 'meeting_reminder',
    stylePreset: 'minimal_clean',
    description: 'Alerts attendees when a scheduled meeting is cancelled.',
    variables: ['meeting.host', 'meeting.title', 'meeting.date', 'meeting.time'],
    subject: 'Cancelled: {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Cancelled', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: '{{meeting.host}} cancelled {{meeting.title}} originally scheduled for {{meeting.date}} at {{meeting.time}}.' },
    ],
    htmlBody: '<p>{{meeting.host}} cancelled <strong>{{meeting.title}}</strong> ({{meeting.date}} {{meeting.time}}).</p>',
    textBody: 'Cancelled: {{meeting.title}} ({{meeting.date}} {{meeting.time}}) by {{meeting.host}}.',
  }),
  makeTemplate({
    key: 'post_meeting_followup',
    name: 'Post-Meeting Follow-Up',
    category: 'transactional',
    stylePreset: 'minimal_clean',
    description: 'Optional follow-up summary link sent after a meeting ends.',
    variables: ['user.name', 'meeting.title', 'meeting.url'],
    subject: 'Follow-up from {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Meeting Recap', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, your meeting has ended. Open your dashboard to review notes, transcripts, or recordings.' },
      { id: 'b3', type: 'cta_button', label: 'Open Recap', url: '{{meeting.url}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Your meeting <strong>{{meeting.title}}</strong> has ended. Review history, notes, or transcripts from your dashboard.</p><p><a href="{{meeting.url}}">View Details</a></p>',
    textBody: 'Follow-up for {{meeting.title}}: {{meeting.url}}',
  }),

  // ── RECORDING & STORAGE ──────────────────────────────────────────
  makeTemplate({
    key: 'recording_started',
    name: 'Recording Started Notice',
    category: 'transactional',
    stylePreset: 'minimal_clean',
    description: 'Optional confirmation when a meeting recording begins.',
    variables: ['user.name', 'meeting.title', 'destination'],
    subject: 'Recording started: {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Recording Active', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, recording has started and will be saved to {{destination}}.' },
    ],
    htmlBody: '<p>Hi {{user.name}}, recording started for <strong>{{meeting.title}}</strong> (destination: {{destination}}).</p>',
    textBody: 'Recording started for {{meeting.title}} -> {{destination}}.',
  }),
  makeTemplate({
    key: 'recording_ready',
    name: 'Recording Ready Notification',
    category: 'transactional',
    stylePreset: 'minimal_clean',
    description: 'Sent to the recording owner when processing finishes.',
    variables: ['user.name', 'meeting.title', 'recording.url', 'destination'],
    subject: 'Recording ready: {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Recording Ready', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, your recording is ready in {{destination}}.' },
      { id: 'b3', type: 'cta_button', label: 'Open Recordings', url: '{{recording.url}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Your recording for <strong>{{meeting.title}}</strong> is saved in {{destination}}.</p><p><a href="{{recording.url}}">Open Recordings</a></p>',
    textBody: 'Recording ready for {{meeting.title}} ({{destination}}): {{recording.url}}',
  }),
  makeTemplate({
    key: 'recording_uploaded',
    name: 'Recording Cloud Upload Completed',
    category: 'transactional',
    stylePreset: 'minimal_clean',
    description: 'Confirms cloud storage verification succeeded.',
    variables: ['user.name', 'meeting.title', 'destination', 'recording.url'],
    subject: 'Upload verified: {{meeting.title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Cloud Upload Complete', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, {{destination}} confirmed your recording upload completed.' },
      { id: 'b3', type: 'cta_button', label: 'View Recording', url: '{{recording.url}}' },
    ],
    htmlBody: '<p>Hi {{user.name}}, upload to {{destination}} verified for <strong>{{meeting.title}}</strong>.</p>',
    textBody: 'Upload verified in {{destination}}: {{recording.url}}',
  }),
  makeTemplate({
    key: 'recording_failed',
    name: 'Recording Upload Failed',
    category: 'transactional',
    stylePreset: 'security_alert',
    description: 'Alerts the owner when a cloud upload fails.',
    variables: ['user.name', 'meeting.title', 'errorMessage', 'recording.url'],
    subject: 'Action needed: Recording upload failed ({{meeting.title}})',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Upload Failed', title: '{{meeting.title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, upload could not finish: {{errorMessage}}' },
      { id: 'b3', type: 'cta_button', label: 'Retry Upload', url: '{{recording.url}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Could not upload recording for <strong>{{meeting.title}}</strong>: {{errorMessage}}</p><p><a href="{{recording.url}}">Retry Upload</a></p>',
    textBody: 'Recording upload failed for {{meeting.title}} ({{errorMessage}}): {{recording.url}}',
  }),
  makeTemplate({
    key: 'storage_disconnected',
    name: 'Cloud Storage Disconnected',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Alerts a user if Google Drive, OneDrive, or Dropbox authorization expired.',
    variables: ['user.name', 'providerName', 'settingsUrl', 'application.name'],
    subject: 'Action needed: Reconnect {{providerName}} on {{application.name}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Storage Connection', title: 'Reconnect {{providerName}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, your {{providerName}} authorization expired or was revoked. Reconnect it in Settings.' },
      { id: 'b3', type: 'cta_button', label: 'Open Storage Settings', url: '{{settingsUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Your <strong>{{providerName}}</strong> connection expired or was revoked. Reconnect it in Settings to resume automatic recording uploads.</p><p><a href="{{settingsUrl}}">Open Storage Settings</a></p>',
    textBody: 'Your {{providerName}} connection expired. Reconnect at {{settingsUrl}}.',
  }),

  // ── APPLICATION & ANNOUNCEMENTS ───────────────────────────────────
  makeTemplate({
    key: 'product_update',
    name: 'Product Release Update',
    category: 'app_update',
    stylePreset: 'executive_bold',
    description: 'Structured release highlights with feature grid.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'application.name'],
    subject: '{{application.name}} Update: {{title}}',
    blocks: [
      { id: 'b1', type: 'hero', eyebrow: 'Product Update', title: '{{title}}', subtitle: '{{bodyMessage}}', buttonLabel: 'Open Workspace', buttonUrl: '{{dashboardUrl}}' },
      { id: 'b2', type: 'two_column', leftTitle: 'HTTPS Email APIs', leftBody: 'Fast transactional delivery with Brevo REST API and Gmail OAuth.', rightTitle: 'Privacy Controls', rightBody: 'Your recordings stay in your own connected cloud storage.' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p>',
    textBody: '{{application.name}} Update — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'new_feature_announcement',
    name: 'New Feature Announcement',
    category: 'app_update',
    stylePreset: 'editorial_card',
    description: 'Highlights major new video, AI, or storage capabilities.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'application.name'],
    subject: 'New in {{application.name}}: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Feature Release', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: '{{bodyMessage}}' },
      { id: 'b3', type: 'cta_button', label: 'Try It Now', url: '{{dashboardUrl}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p>',
    textBody: 'New in {{application.name}} — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'maintenance_notice',
    name: 'Scheduled Maintenance Notice',
    category: 'app_update',
    stylePreset: 'security_alert',
    description: 'Advances notice for planned infrastructure maintenance windows.',
    variables: ['user.name', 'title', 'bodyMessage', 'timestamp'],
    subject: 'Scheduled Maintenance: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Maintenance Window', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: '{{bodyMessage}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><p>{{bodyMessage}}</p>',
    textBody: 'Maintenance Notice — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'system_status_update',
    name: 'System Status Update',
    category: 'app_update',
    stylePreset: 'minimal_clean',
    description: 'Operational status update for administrators and participants.',
    variables: ['user.name', 'title', 'bodyMessage'],
    subject: 'System Status: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'System Status', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: '{{bodyMessage}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><p>{{bodyMessage}}</p>',
    textBody: 'System Status — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'important_security_update',
    name: 'Important Security Bulletin',
    category: 'security',
    stylePreset: 'security_alert',
    description: 'Security advisories or policy updates.',
    variables: ['user.name', 'title', 'bodyMessage'],
    subject: 'Important Security Update: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Security Bulletin', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: '{{bodyMessage}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><p>{{bodyMessage}}</p>',
    textBody: 'Important Security Update — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'app_announcement',
    name: 'Application Announcement & Maintenance',
    category: 'app_update',
    stylePreset: 'minimal_clean',
    description: 'General announcement bulletin template.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'application.name'],
    subject: '{{application.name}} Update: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Announcement', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, {{bodyMessage}}' },
      { id: 'b3', type: 'cta_button', label: 'Open {{application.name}}', url: '{{dashboardUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p><p><a href="{{dashboardUrl}}">Open {{application.name}}</a></p>',
    textBody: '{{application.name}} Update — {{title}}: {{bodyMessage}} ({{dashboardUrl}})',
  }),
  makeTemplate({
    key: 'user_inactivity',
    name: 'Account Inactivity Check-In',
    category: 'app_update',
    stylePreset: 'minimal_clean',
    description: 'Gentle check-in notification configured by admins.',
    variables: ['user.name', 'application.name', 'dashboardUrl'],
    subject: 'Checking in from {{application.name}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Workspace Check-In', title: 'Your room is ready' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, your {{application.name}} workspace stays ready whenever you need to host a call.' },
      { id: 'b3', type: 'cta_button', label: 'Visit Workspace', url: '{{dashboardUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>We wanted to let you know your private {{application.name}} workspace remains active and ready whenever you need it.</p><p><a href="{{dashboardUrl}}">Visit {{application.name}}</a></p>',
    textBody: 'Hi {{user.name}}, your {{application.name}} account awaits at {{dashboardUrl}}.',
  }),

  // ── NEWSLETTER ────────────────────────────────────────────────────
  makeTemplate({
    key: 'monthly_newsletter',
    name: 'Monthly Newsletter Digest',
    category: 'newsletter',
    stylePreset: 'editorial_card',
    description: 'Editorial newsletter layout with highlights and unsubscribe link.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'unsubscribeUrl', 'application.name'],
    subject: '{{application.name}} Digest: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Monthly Digest', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, {{bodyMessage}}' },
      { id: 'b3', type: 'feature_grid', title: 'Highlights this month', items: [{ heading: 'Reliability Upgrades', description: 'Improved media recovery and crystal-clear screen sharing.' }, { heading: 'Personal Storage', description: 'Direct recording exports to Google Drive, OneDrive, and Dropbox.' }] },
      { id: 'b4', type: 'cta_button', label: 'Open Meridian', url: '{{dashboardUrl}}' },
      { id: 'b5', type: 'unsubscribe', text: 'You subscribed to Meridian updates.', linkLabel: 'Manage preferences', linkUrl: '{{unsubscribeUrl}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p>',
    textBody: '{{application.name}} Digest — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'product_highlights',
    name: 'Product Highlights Showcase',
    category: 'newsletter',
    stylePreset: 'executive_bold',
    description: 'Bold highlight banner for subscriber newsletters.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'unsubscribeUrl'],
    subject: 'Highlights: {{title}}',
    blocks: [
      { id: 'b1', type: 'hero', eyebrow: 'Product Highlights', title: '{{title}}', subtitle: '{{bodyMessage}}', buttonLabel: 'See What Is New', buttonUrl: '{{dashboardUrl}}' },
      { id: 'b2', type: 'unsubscribe', text: 'No longer want product highlights?', linkLabel: 'Unsubscribe', linkUrl: '{{unsubscribeUrl}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p>',
    textBody: 'Highlights — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'feature_roundup',
    name: 'Feature Roundup',
    category: 'newsletter',
    stylePreset: 'editorial_card',
    description: 'Multi-column roundup of recent improvements.',
    variables: ['user.name', 'title', 'bodyMessage', 'unsubscribeUrl'],
    subject: 'Feature Roundup: {{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Roundup', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: '{{bodyMessage}}' },
      { id: 'b3', type: 'bullet_list', items: ['One-click instant rooms with clean pre-join checks', 'User-owned recording destinations', 'High-priority OTP security emails'] },
      { id: 'b4', type: 'unsubscribe', linkLabel: 'Update email preferences', linkUrl: '{{unsubscribeUrl}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><p>{{bodyMessage}}</p>',
    textBody: 'Feature Roundup — {{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'newsletter_announcement',
    name: 'Subscriber Announcement',
    category: 'newsletter',
    stylePreset: 'minimal_clean',
    description: 'Direct announcement tailored for opted-in newsletter subscribers.',
    variables: ['user.name', 'title', 'bodyMessage', 'dashboardUrl', 'unsubscribeUrl'],
    subject: '{{title}}',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Newsletter', title: '{{title}}' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, {{bodyMessage}}' },
      { id: 'b3', type: 'cta_button', label: 'Visit Meridian', url: '{{dashboardUrl}}' },
      { id: 'b4', type: 'unsubscribe', linkLabel: 'Unsubscribe anytime', linkUrl: '{{unsubscribeUrl}}' },
    ],
    htmlBody: '<p>Hi {{user.name}},</p><h2>{{title}}</h2><p>{{bodyMessage}}</p>',
    textBody: '{{title}}: {{bodyMessage}}',
  }),
  makeTemplate({
    key: 'newsletter_verification',
    name: 'Newsletter Double Opt-In Verification',
    category: 'newsletter',
    stylePreset: 'minimal_clean',
    description: 'Confirmation email for homepage newsletter subscribers.',
    variables: ['user.name', 'verifyUrl', 'preferencesUrl', 'application.name'],
    subject: 'Confirm your {{application.name}} newsletter subscription',
    blocks: [
      { id: 'b1', type: 'header', eyebrow: 'Confirm Subscription', title: 'One click to confirm' },
      { id: 'b2', type: 'paragraph', text: 'Hi {{user.name}}, confirm your subscription to {{application.name}} product updates below.' },
      { id: 'b3', type: 'cta_button', label: 'Confirm Subscription', url: '{{verifyUrl}}' },
    ],
    htmlBody:
      '<p>Hi {{user.name}},</p><p>Please confirm your subscription to {{application.name}} product updates:</p><p><a href="{{verifyUrl}}">Confirm Subscription</a></p><p>Manage preferences: {{preferencesUrl}}</p>',
    textBody: 'Confirm your {{application.name}} newsletter subscription: {{verifyUrl}}',
  }),
];

export async function ensureDefaultEmailTemplates() {
  if (mongoose.connection.readyState !== 1) return [];
  for (const tpl of DEFAULT_TEMPLATES) {
    await EmailTemplate.findOneAndUpdate(
      { key: tpl.key },
      {
        $setOnInsert: {
          ...tpl,
          defaultSubject: tpl.subject,
          defaultHtmlBody: tpl.htmlBody,
          defaultTextBody: tpl.textBody,
          defaultBlocks: tpl.blocks || [],
          status: 'published',
          version: 1,
          isSystem: true,
          enabled: true,
        },
      },
      { upsert: true, new: true }
    );
  }
  return EmailTemplate.find().sort({ category: 1, key: 1 });
}

export async function listEmailTemplates({ category = '', q = '' } = {}) {
  await ensureDefaultEmailTemplates();
  const filter = {};
  if (category && category !== 'all') filter.category = category;
  if (q && q.trim()) {
    const rx = new RegExp(q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    filter.$or = [{ name: rx }, { key: rx }, { subject: rx }, { description: rx }];
  }
  return EmailTemplate.find(filter).sort({ category: 1, key: 1 });
}

export async function createEmailTemplate(payload = {}, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const branding = await getEmailBrandingConfig();
  const cleanKey = String(payload.key || payload.name || '')
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64);
  if (!cleanKey) {
    throw ApiError.badRequest('Template key or name is required', 'TEMPLATE_KEY_INVALID');
  }
  const exists = await EmailTemplate.exists({ key: cleanKey });
  const finalKey = exists ? `${cleanKey}_${Date.now().toString().slice(-4)}` : cleanKey;

  const blocks = Array.isArray(payload.blocks) ? payload.blocks : [];
  const rawHtml = payload.htmlBody ? sanitizeEmailHtml(payload.htmlBody) : '';
  const compiled = blocks.length
    ? compileEmailDocument({
        blocks,
        stylePreset: payload.stylePreset || 'minimal_clean',
        branding,
        useGlobalHeader: false,
        useGlobalFooter: false,
      }).html
    : rawHtml || '<p>{{bodyMessage}}</p>';
  const textBody = payload.textBody || extractEmailPlainText(compiled);

  return EmailTemplate.create({
    key: finalKey,
    name: String(payload.name || finalKey).trim(),
    category: payload.category || 'transactional',
    description: String(payload.description || '').trim(),
    stylePreset: payload.stylePreset || 'minimal_clean',
    previewText: String(payload.previewText || '').trim(),
    subject: String(payload.subject || 'New Meridian Update').trim(),
    htmlBody: compiled,
    textBody,
    blocks,
    useGlobalHeader: payload.useGlobalHeader !== false,
    useGlobalFooter: payload.useGlobalFooter !== false,
    senderOverrideEnabled: Boolean(payload.senderOverrideEnabled),
    senderName: String(payload.senderName || '').trim(),
    senderEmail: String(payload.senderEmail || '').trim(),
    replyToEmail: String(payload.replyToEmail || '').trim(),
    defaultSubject: String(payload.subject || 'New Meridian Update').trim(),
    defaultHtmlBody: compiled,
    defaultTextBody: textBody,
    defaultBlocks: blocks,
    variables: Array.isArray(payload.variables) ? payload.variables : ['user.name', 'application.name'],
    status: payload.status === 'draft' ? 'draft' : 'published',
    version: 1,
    isSystem: false,
    enabled: true,
    updatedBy: actorUserId,
  });
}

export async function duplicateEmailTemplate(sourceKey, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const src = await EmailTemplate.findOne({ key: sourceKey });
  if (!src) throw ApiError.notFound('Source template not found', 'TEMPLATE_NOT_FOUND');

  return createEmailTemplate(
    {
      key: `${src.key}_copy`,
      name: `${src.name} (Copy)`,
      category: src.category,
      description: src.description,
      stylePreset: src.stylePreset,
      previewText: src.previewText,
      subject: src.subject,
      htmlBody: src.htmlBody,
      textBody: src.textBody,
      blocks: src.blocks || [],
      useGlobalHeader: src.useGlobalHeader,
      useGlobalFooter: src.useGlobalFooter,
      variables: src.variables || [],
      status: 'draft',
    },
    actorUserId
  );
}

export async function deleteEmailTemplate(key) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  if (doc.isSystem) {
    throw ApiError.badRequest(
      'System default templates cannot be deleted; you can disable or restore defaults instead.',
      'SYSTEM_TEMPLATE_PROTECTED'
    );
  }
  await doc.deleteOne();
  return { deleted: true, key };
}

export async function updateEmailTemplate(key, patch = {}, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');

  // Snapshot previous version before overwriting when publishing or bumping revision
  const snapshot = {
    version: doc.version || 1,
    subject: doc.subject,
    previewText: doc.previewText || '',
    htmlBody: doc.htmlBody,
    textBody: doc.textBody || '',
    blocks: doc.blocks || [],
    stylePreset: doc.stylePreset || 'minimal_clean',
    savedAt: new Date(),
    savedBy: actorUserId,
    note: String(patch.versionNote || '').trim(),
  };

  if (typeof patch.name === 'string' && patch.name.trim()) doc.name = patch.name.trim();
  if (typeof patch.category === 'string') doc.category = patch.category;
  if (typeof patch.description === 'string') doc.description = patch.description.trim();
  if (typeof patch.stylePreset === 'string') doc.stylePreset = patch.stylePreset;
  if (typeof patch.previewText === 'string') doc.previewText = patch.previewText.trim();
  if (typeof patch.subject === 'string' && patch.subject.trim()) {
    doc.subject = patch.subject.trim();
  }
  if (Array.isArray(patch.blocks)) {
    doc.blocks = patch.blocks;
  }
  if (typeof patch.htmlBody === 'string') {
    doc.htmlBody = sanitizeEmailHtml(patch.htmlBody);
  } else if (Array.isArray(patch.blocks) && patch.blocks.length > 0 && patch.compileBlocks !== false) {
    const branding = await getEmailBrandingConfig();
    const compiled = compileEmailDocument({
      blocks: patch.blocks,
      stylePreset: doc.stylePreset,
      branding,
      useGlobalHeader: false,
      useGlobalFooter: false,
    });
    doc.htmlBody = sanitizeEmailHtml(compiled.html);
  }
  if (typeof patch.textBody === 'string') {
    doc.textBody = patch.textBody;
  } else if (typeof patch.htmlBody === 'string' || Array.isArray(patch.blocks)) {
    doc.textBody = extractEmailPlainText(doc.htmlBody);
  }

  if (typeof patch.useGlobalHeader === 'boolean') doc.useGlobalHeader = patch.useGlobalHeader;
  if (typeof patch.useGlobalFooter === 'boolean') doc.useGlobalFooter = patch.useGlobalFooter;
  if (typeof patch.senderOverrideEnabled === 'boolean') {
    doc.senderOverrideEnabled = patch.senderOverrideEnabled;
  }
  if (typeof patch.senderName === 'string') doc.senderName = patch.senderName.trim();
  if (typeof patch.senderEmail === 'string') doc.senderEmail = patch.senderEmail.trim();
  if (typeof patch.replyToEmail === 'string') doc.replyToEmail = patch.replyToEmail.trim();
  if (['draft', 'published'].includes(patch.status)) doc.status = patch.status;
  if (typeof patch.enabled === 'boolean') doc.enabled = patch.enabled;

  if (patch.saveVersion !== false) {
    doc.versions = [snapshot, ...(doc.versions || [])].slice(0, 20);
    doc.version = (doc.version || 1) + 1;
  }

  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function restoreTemplateVersion(key, versionNumber, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  const match = (doc.versions || []).find((v) => Number(v.version) === Number(versionNumber));
  if (!match) throw ApiError.notFound('Template version not found', 'TEMPLATE_VERSION_NOT_FOUND');

  doc.versions = [
    {
      version: doc.version || 1,
      subject: doc.subject,
      previewText: doc.previewText || '',
      htmlBody: doc.htmlBody,
      textBody: doc.textBody || '',
      blocks: doc.blocks || [],
      stylePreset: doc.stylePreset || 'minimal_clean',
      savedAt: new Date(),
      savedBy: actorUserId,
      note: `Before restore to v${versionNumber}`,
    },
    ...(doc.versions || []),
  ].slice(0, 20);

  doc.subject = match.subject || doc.subject;
  doc.previewText = match.previewText || '';
  doc.htmlBody = sanitizeEmailHtml(match.htmlBody || doc.htmlBody);
  doc.textBody = match.textBody || '';
  doc.blocks = match.blocks || [];
  doc.stylePreset = match.stylePreset || 'minimal_clean';
  doc.version = (doc.version || 1) + 1;
  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function restoreDefaultEmailTemplate(key, actorUserId = null) {
  await ensureDefaultEmailTemplates();
  const doc = await EmailTemplate.findOne({ key });
  if (!doc) throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  doc.subject = doc.defaultSubject;
  doc.htmlBody = doc.defaultHtmlBody;
  doc.textBody = doc.defaultTextBody;
  doc.blocks = doc.defaultBlocks || [];
  doc.senderOverrideEnabled = false;
  doc.senderName = '';
  doc.senderEmail = '';
  doc.replyToEmail = '';
  doc.enabled = true;
  doc.status = 'published';
  doc.version = (doc.version || 1) + 1;
  doc.updatedBy = actorUserId;
  await doc.save();
  return doc;
}

export async function renderTemplateByKey(key, variables = {}, customOverrides = {}) {
  await ensureDefaultEmailTemplates();
  const [doc, branding] = await Promise.all([
    EmailTemplate.findOne({ key }),
    getEmailBrandingConfig(),
  ]);

  if (!doc && !customOverrides.subject) {
    throw ApiError.notFound('Email template not found', 'TEMPLATE_NOT_FOUND');
  }

  const appVars = buildExtendedVariablesMap(variables, branding);
  const stylePreset = customOverrides.stylePreset || doc?.stylePreset || 'minimal_clean';
  const useGlobalHeader =
    customOverrides.useGlobalHeader !== undefined
      ? customOverrides.useGlobalHeader
      : doc?.useGlobalHeader !== false;
  const useGlobalFooter =
    customOverrides.useGlobalFooter !== undefined
      ? customOverrides.useGlobalFooter
      : doc?.useGlobalFooter !== false;
  const category = customOverrides.category || doc?.category || 'transactional';
  const includeUnsubscribe =
    customOverrides.includeUnsubscribeFooter ??
    ['newsletter', 'marketing', 'app_update'].includes(category);

  const rawSubject = customOverrides.subject ?? doc.subject;
  const previewText = customOverrides.previewText ?? doc?.previewText ?? '';
  const blocks = Array.isArray(customOverrides.blocks)
    ? customOverrides.blocks
    : Array.isArray(doc?.blocks) && doc.blocks.length > 0 && customOverrides.htmlBody === undefined
      ? doc.blocks
      : [];

  const subject = interpolateTemplateString(rawSubject, appVars, { escapeValues: false });
  const { html } = compileEmailDocument({
    previewText,
    blocks,
    innerHtml: customOverrides.htmlBody ?? doc?.htmlBody ?? '',
    stylePreset,
    branding: customOverrides.brandingSnapshot || branding,
    useGlobalHeader,
    useGlobalFooter,
    variables: appVars,
    includeUnsubscribeFooter: includeUnsubscribe,
  });

  const rawText = customOverrides.textBody ?? doc?.textBody;
  const text = rawText
    ? interpolateTemplateString(rawText, appVars, { escapeValues: false })
    : extractEmailPlainText(html);

  const validation = validateTemplateBeforeSend({
    subject,
    html,
    requiredVariables: customOverrides.skipRequiredCheck ? [] : doc?.requiredVariables || [],
    providedVariables: appVars,
  });

  return {
    key,
    enabled: doc ? doc.enabled : true,
    category,
    stylePreset,
    subject,
    previewText: interpolateTemplateString(previewText, appVars, { escapeValues: false }),
    html,
    text,
    validation,
    templateOverride: doc?.senderOverrideEnabled
      ? {
          senderOverrideEnabled: true,
          senderName: doc.senderName,
          senderEmail: doc.senderEmail,
          replyToEmail: doc.replyToEmail,
        }
      : null,
  };
}
