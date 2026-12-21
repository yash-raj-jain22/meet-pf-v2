import jwt from 'jsonwebtoken';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { NewsletterSubscriber, User } from '../../database/models/index.js';
import { buildNewsletterVerificationEmail, sendEmail } from '../../services/emailService.js';
import { ApiError } from '../../utils/ApiError.js';
import { randomToken, sha256 } from '../../utils/crypto.js';

export function signNewsletterManageToken(subscriber) {
  return jwt.sign(
    {
      type: 'newsletter_manage',
      sub: String(subscriber._id),
      email: subscriber.email,
      ver: subscriber.manageTokenVersion || 1,
    },
    env.jwt.refreshSecret,
    { expiresIn: '365d' }
  );
}

export async function verifyNewsletterManageToken(token) {
  let payload;
  try {
    payload = jwt.verify(String(token || ''), env.jwt.refreshSecret);
  } catch {
    throw ApiError.unauthorized(
      'Invalid or expired preference management link',
      'NEWSLETTER_TOKEN_INVALID'
    );
  }
  if (payload?.type !== 'newsletter_manage' || !payload.sub) {
    throw ApiError.unauthorized('Invalid preference management token', 'NEWSLETTER_TOKEN_INVALID');
  }
  const subscriber = await NewsletterSubscriber.findById(payload.sub);
  if (!subscriber || subscriber.email !== payload.email) {
    throw ApiError.notFound('Subscription record not found', 'SUBSCRIBER_NOT_FOUND');
  }
  if ((subscriber.manageTokenVersion || 1) !== payload.ver) {
    throw ApiError.unauthorized(
      'This management link has been superseded. Please request a fresh confirmation email.',
      'NEWSLETTER_TOKEN_REVOKED'
    );
  }
  return subscriber;
}

export function sanitizeSubscriber(doc) {
  if (!doc) return null;
  const plain = doc.toObject ? doc.toObject() : doc;
  return {
    id: String(plain._id),
    email: plain.email,
    name: plain.name || '',
    status: plain.status,
    suppressed: Boolean(plain.suppressed),
    suppressionReason: plain.suppressionReason || '',
    preferences: {
      productUpdates: plain.preferences?.productUpdates !== false,
      featureAnnouncements: plain.preferences?.featureAnnouncements !== false,
      newsletters: plain.preferences?.newsletters !== false,
      occasionalPromotions: Boolean(plain.preferences?.occasionalPromotions),
    },
    segments: plain.segments || ['general'],
    consentGiven: Boolean(plain.consentGiven),
    consentSource: plain.consentSource || 'homepage',
    verifiedAt: plain.verifiedAt || null,
    unsubscribedAt: plain.unsubscribedAt || null,
    createdAt: plain.createdAt,
    updatedAt: plain.updatedAt,
  };
}

export async function subscribeToNewsletter({
  email,
  name = '',
  consent = false,
  preferences = {},
  source = 'homepage',
}) {
  if (!consent) {
    throw ApiError.badRequest(
      'Explicit opt-in consent is required to subscribe to newsletters',
      'CONSENT_REQUIRED'
    );
  }
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
    throw ApiError.badRequest('Please enter a valid email address', 'INVALID_EMAIL');
  }

  let existing = await NewsletterSubscriber.findOne({ email: normalizedEmail });

  if (existing && existing.status === 'subscribed' && !existing.suppressed) {
    const manageToken = signNewsletterManageToken(existing);
    return {
      alreadySubscribed: true,
      requiresVerification: false,
      subscriber: sanitizeSubscriber(existing),
      manageToken,
      message: 'This email is already subscribed and verified.',
    };
  }

  if (existing && existing.suppressed && existing.suppressionReason === 'bounced') {
    throw ApiError.badRequest(
      'This email address was previously suppressed due to bounce/delivery failure. Contact support to reactivate.',
      'RECIPIENT_SUPPRESSED'
    );
  }

  const rawVerifyToken = randomToken(32);
  const verificationTokenHash = sha256(rawVerifyToken);
  const verificationExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

  if (!existing) {
    existing = await NewsletterSubscriber.create({
      email: normalizedEmail,
      name: String(name || '').trim().slice(0, 80),
      status: 'pending_verification',
      consentGiven: true,
      consentTimestamp: new Date(),
      consentSource: source,
      verificationTokenHash,
      verificationExpiresAt,
      preferences: {
        productUpdates: preferences.productUpdates !== false,
        featureAnnouncements: preferences.featureAnnouncements !== false,
        newsletters: preferences.newsletters !== false,
        occasionalPromotions: Boolean(preferences.occasionalPromotions),
      },
    });
  } else {
    if (name) existing.name = String(name).trim().slice(0, 80);
    existing.status = 'pending_verification';
    existing.consentGiven = true;
    existing.consentTimestamp = new Date();
    existing.consentSource = source;
    existing.suppressed = false;
    existing.suppressionReason = '';
    existing.suppressedAt = null;
    existing.unsubscribedAt = null;
    existing.verificationTokenHash = verificationTokenHash;
    existing.verificationExpiresAt = verificationExpiresAt;
    if (typeof preferences.productUpdates === 'boolean') {
      existing.preferences.productUpdates = preferences.productUpdates;
    }
    if (typeof preferences.featureAnnouncements === 'boolean') {
      existing.preferences.featureAnnouncements = preferences.featureAnnouncements;
    }
    if (typeof preferences.newsletters === 'boolean') {
      existing.preferences.newsletters = preferences.newsletters;
    }
    if (typeof preferences.occasionalPromotions === 'boolean') {
      existing.preferences.occasionalPromotions = preferences.occasionalPromotions;
    }
    await existing.save();
  }

  const manageToken = signNewsletterManageToken(existing);
  const verifyUrl = `${env.frontendUrl}/newsletter/verify?token=${encodeURIComponent(rawVerifyToken)}`;
  const preferencesUrl = `${env.frontendUrl}/newsletter/preferences?token=${encodeURIComponent(manageToken)}`;

  let deliveryStatus = 'pending_send';
  try {
    const mail = buildNewsletterVerificationEmail({
      name: existing.name,
      verifyUrl,
      preferencesUrl,
    });
    const sendRes = await sendEmail({
      to: existing.email,
      category: 'newsletter',
      templateKey: 'newsletter_verification',
      ...mail,
    });
    deliveryStatus = sendRes?.skipped ? 'email_unconfigured' : 'sent';
  } catch (err) {
    logger.warn({ err: err?.message, email: existing.email }, 'Newsletter verification email failed');
    deliveryStatus = 'delivery_failed';
  }

  return {
    alreadySubscribed: false,
    requiresVerification: true,
    deliveryStatus,
    subscriber: sanitizeSubscriber(existing),
    // In non-production tests, expose manageToken for preference tests without needing SMTP scrape
    ...(env.isTest ? { manageToken, verificationToken: rawVerifyToken } : {}),
    message:
      deliveryStatus === 'sent'
        ? 'Check your inbox to confirm your newsletter subscription.'
        : 'Subscription recorded. Double opt-in confirmation is pending email delivery.',
  };
}

export async function verifyNewsletterToken(rawToken) {
  if (!rawToken) {
    throw ApiError.badRequest('Verification token is required', 'TOKEN_REQUIRED');
  }
  const hash = sha256(String(rawToken).trim());
  const subscriber = await NewsletterSubscriber.findOne({
    verificationTokenHash: hash,
    verificationExpiresAt: { $gt: new Date() },
  }).select('+verificationTokenHash +verificationExpiresAt');

  if (!subscriber) {
    throw ApiError.badRequest(
      'Verification link is invalid or has expired. Please subscribe again.',
      'VERIFICATION_EXPIRED'
    );
  }

  subscriber.status = 'subscribed';
  subscriber.verifiedAt = new Date();
  subscriber.suppressed = false;
  subscriber.suppressionReason = '';
  subscriber.suppressedAt = null;
  subscriber.verificationTokenHash = '';
  subscriber.verificationExpiresAt = null;
  await subscriber.save();

  return {
    subscriber: sanitizeSubscriber(subscriber),
    manageToken: signNewsletterManageToken(subscriber),
  };
}

export async function updateSubscriberPreferences(token, updates = {}) {
  const subscriber = await verifyNewsletterManageToken(token);

  if (updates.unsubscribe === true) {
    subscriber.status = 'unsubscribed';
    subscriber.suppressed = true;
    subscriber.suppressionReason = 'unsubscribed';
    subscriber.suppressedAt = new Date();
    subscriber.unsubscribedAt = new Date();
    if (updates.reason) {
      subscriber.unsubscribeReason = String(updates.reason).trim().slice(0, 300);
    }
    await subscriber.save();
    return { subscriber: sanitizeSubscriber(subscriber), unsubscribed: true };
  }

  const nextPrefs = updates.preferences || updates;
  if (typeof nextPrefs.productUpdates === 'boolean') {
    subscriber.preferences.productUpdates = nextPrefs.productUpdates;
  }
  if (typeof nextPrefs.featureAnnouncements === 'boolean') {
    subscriber.preferences.featureAnnouncements = nextPrefs.featureAnnouncements;
  }
  if (typeof nextPrefs.newsletters === 'boolean') {
    subscriber.preferences.newsletters = nextPrefs.newsletters;
  }
  if (typeof nextPrefs.occasionalPromotions === 'boolean') {
    subscriber.preferences.occasionalPromotions = nextPrefs.occasionalPromotions;
  }
  if (updates.resubscribe === true && subscriber.status === 'unsubscribed') {
    subscriber.status = subscriber.verifiedAt ? 'subscribed' : 'pending_verification';
    subscriber.suppressed = false;
    subscriber.suppressionReason = '';
    subscriber.suppressedAt = null;
    subscriber.unsubscribedAt = null;
  }
  await subscriber.save();
  return { subscriber: sanitizeSubscriber(subscriber), unsubscribed: false };
}

export async function unsubscribeSubscriber(token, reason = '') {
  return updateSubscriberPreferences(token, { unsubscribe: true, reason });
}

export async function getUserNewsletterStatus(user) {
  const sub = await NewsletterSubscriber.findOne({ email: user.email.toLowerCase() });
  const manageToken = sub ? signNewsletterManageToken(sub) : '';
  const isSubscribed = Boolean(sub && sub.status === 'subscribed' && !sub.suppressed);
  const isDismissed = Boolean(user?.newsletter?.promptDismissedAt);

  return {
    subscribed: isSubscribed,
    status: sub?.status || (user?.newsletter?.optedIn ? 'subscribed' : 'not_subscribed'),
    suppressed: Boolean(sub?.suppressed),
    promptDismissed: isDismissed,
    shouldShowDashboardInvite: !isSubscribed && !isDismissed && sub?.status !== 'unsubscribed',
    consentTimestamp: sub?.consentTimestamp || user?.newsletter?.consentTimestamp || null,
    preferences: sub
      ? sanitizeSubscriber(sub).preferences
      : {
          productUpdates: false,
          featureAnnouncements: false,
          newsletters: false,
          occasionalPromotions: false,
        },
    manageToken,
  };
}

export async function optInAuthenticatedUserNewsletter(
  user,
  {
    source = 'dashboard',
    preferences = {
      productUpdates: true,
      featureAnnouncements: true,
      newsletters: true,
      occasionalPromotions: false,
    },
  } = {}
) {
  const normalizedEmail = String(user.email || '').trim().toLowerCase();
  const now = new Date();
  let sub = await NewsletterSubscriber.findOne({ email: normalizedEmail });

  if (!sub) {
    sub = await NewsletterSubscriber.create({
      email: normalizedEmail,
      name: user.name || '',
      userId: user._id,
      status: 'subscribed',
      consentGiven: true,
      consentTimestamp: now,
      consentSource: source,
      verifiedAt: now,
      preferences: {
        productUpdates: preferences.productUpdates !== false,
        featureAnnouncements: preferences.featureAnnouncements !== false,
        newsletters: preferences.newsletters !== false,
        occasionalPromotions: Boolean(preferences.occasionalPromotions),
      },
    });
  } else {
    sub.userId = user._id;
    if (user.name) sub.name = user.name;
    sub.status = 'subscribed';
    sub.consentGiven = true;
    sub.consentTimestamp = now;
    sub.consentSource = source;
    sub.suppressed = false;
    sub.suppressionReason = '';
    sub.suppressedAt = null;
    sub.unsubscribedAt = null;
    sub.verifiedAt = sub.verifiedAt || now;
    if (typeof preferences.productUpdates === 'boolean') {
      sub.preferences.productUpdates = preferences.productUpdates;
    }
    if (typeof preferences.featureAnnouncements === 'boolean') {
      sub.preferences.featureAnnouncements = preferences.featureAnnouncements;
    }
    if (typeof preferences.newsletters === 'boolean') {
      sub.preferences.newsletters = preferences.newsletters;
    }
    if (typeof preferences.occasionalPromotions === 'boolean') {
      sub.preferences.occasionalPromotions = preferences.occasionalPromotions;
    }
    await sub.save();
  }

  await User.updateOne(
    { _id: user._id },
    {
      $set: {
        'newsletter.optedIn': true,
        'newsletter.consentTimestamp': now,
      },
    }
  );

  return getUserNewsletterStatus(await User.findById(user._id));
}

export async function dismissDashboardNewsletterInvite(userId) {
  await User.updateOne(
    { _id: userId },
    { $set: { 'newsletter.promptDismissedAt': new Date() } }
  );
  return { dismissed: true };
}

export async function updateAuthenticatedUserNewsletterPreferences(user, updates = {}) {
  const normalizedEmail = String(user.email || '').trim().toLowerCase();
  if (updates.unsubscribe === true) {
    const sub = await NewsletterSubscriber.findOne({ email: normalizedEmail });
    if (sub) {
      sub.status = 'unsubscribed';
      sub.suppressed = true;
      sub.suppressionReason = 'unsubscribed';
      sub.suppressedAt = new Date();
      sub.unsubscribedAt = new Date();
      await sub.save();
    }
    await User.updateOne({ _id: user._id }, { $set: { 'newsletter.optedIn': false } });
    return getUserNewsletterStatus(await User.findById(user._id));
  }

  return optInAuthenticatedUserNewsletter(user, {
    source: 'preference_center',
    preferences: updates.preferences || updates,
  });
}
