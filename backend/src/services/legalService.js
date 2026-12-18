import {
  AdminAuditLog,
  LegalDocument,
  LegalSettings,
  PolicyAcceptance,
  User,
} from '../database/models/index.js';
import { LEGAL_SLUGS } from '../database/models/LegalDocument.js';
import {
  DEFAULT_EFFECTIVE_DATE,
  DEFAULT_LEGAL_DOCUMENTS,
  LEGAL_DOC_ORDER,
} from '../modules/legal/defaultLegalContent.js';
import { ApiError } from '../utils/ApiError.js';

let seededOnce = false;

function formatDateDisplay(d) {
  if (!d) return '';
  const dt = new Date(d);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
}

function isPlaceholderValue(val = '') {
  const s = String(val || '').trim();
  return !s || (s.startsWith('[') && s.endsWith(']'));
}

export function detectMissingLegalFields(settings) {
  const checks = [
    { key: 'legalEntityName', label: 'Legal Entity / Owner Name', value: settings?.legalEntityName },
    { key: 'contactEmail', label: 'Contact Email', value: settings?.contactEmail },
    { key: 'privacyEmail', label: 'Privacy Contact Email', value: settings?.privacyEmail },
    { key: 'supportEmail', label: 'Support Email', value: settings?.supportEmail },
    { key: 'countryOfOperation', label: 'Country of Operation', value: settings?.countryOfOperation },
    { key: 'governingLaw', label: 'Governing Law & Jurisdiction', value: settings?.governingLaw },
  ];
  return checks.filter((c) => isPlaceholderValue(c.value)).map(({ key, label }) => ({ key, label }));
}

export function interpolateLegalText(text, settings, doc = null) {
  if (!text) return '';
  const tokens = {
    applicationName: settings?.applicationName || 'Meridian',
    legalEntityName: settings?.legalEntityName || '[OWNER_OR_LEGAL_ENTITY_NAME]',
    contactEmail: settings?.contactEmail || '[CONTACT_EMAIL@EXAMPLE.COM]',
    privacyEmail: settings?.privacyEmail || '[PRIVACY_EMAIL@EXAMPLE.COM]',
    supportEmail: settings?.supportEmail || '[SUPPORT_EMAIL@EXAMPLE.COM]',
    countryOfOperation: settings?.countryOfOperation || '[COUNTRY_OF_OPERATION]',
    governingLaw: settings?.governingLaw || '[GOVERNING_LAW_AND_JURISDICTION]',
    effectiveDate: doc?.effectiveDate ? formatDateDisplay(doc.effectiveDate) : '',
    lastUpdatedDate: doc?.lastUpdatedDate ? formatDateDisplay(doc.lastUpdatedDate) : '',
  };

  return String(text).replace(/\{\{(\w+)\}\}/g, (_, key) =>
    tokens[key] !== undefined ? tokens[key] : ''
  );
}

export function hydrateDocument(doc, settings) {
  if (!doc) return null;
  const plain = doc.toObject ? doc.toObject() : { ...doc };
  return {
    id: String(plain._id),
    slug: plain.slug,
    title: interpolateLegalText(plain.title, settings, plain),
    rawTitle: plain.title,
    summary: interpolateLegalText(plain.summary, settings, plain),
    rawSummary: plain.summary,
    version: plain.version,
    sections: (plain.sections || []).map((sec) => ({
      id: sec.id,
      heading: interpolateLegalText(sec.heading, settings, plain),
      rawHeading: sec.heading,
      body: interpolateLegalText(sec.body, settings, plain),
      rawBody: sec.body,
    })),
    effectiveDate: plain.effectiveDate,
    lastUpdatedDate: plain.lastUpdatedDate,
    effectiveDateDisplay: formatDateDisplay(plain.effectiveDate),
    lastUpdatedDateDisplay: formatDateDisplay(plain.lastUpdatedDate),
    status: plain.status,
    isPublished: plain.isPublished,
    changeNote: plain.changeNote || '',
    publishedAt: plain.publishedAt,
    updatedAt: plain.updatedAt,
  };
}

export async function ensureDefaultLegalData() {
  let settings = await LegalSettings.findOne({ key: 'default' });
  if (!settings) {
    try {
      settings = await LegalSettings.create({ key: 'default' });
    } catch (err) {
      if (err?.code === 11000) {
        settings = await LegalSettings.findOne({ key: 'default' });
      } else {
        throw err;
      }
    }
  }

  if (seededOnce) {
    const count = await LegalDocument.countDocuments();
    if (count >= DEFAULT_LEGAL_DOCUMENTS.length) {
      return settings;
    }
  }

  const existingSlugs = new Set(await LegalDocument.distinct('slug'));
  const missingDocs = DEFAULT_LEGAL_DOCUMENTS.filter((d) => !existingSlugs.has(d.slug));

  for (const def of missingDocs) {
    try {
      await LegalDocument.create({
        slug: def.slug,
        title: def.title,
        summary: def.summary,
        version: def.version,
        sections: def.sections,
        effectiveDate: DEFAULT_EFFECTIVE_DATE,
        lastUpdatedDate: DEFAULT_EFFECTIVE_DATE,
        status: 'published',
        isPublished: true,
        changeNote: def.changeNote,
        publishedAt: DEFAULT_EFFECTIVE_DATE,
      });
    } catch (err) {
      if (err?.code !== 11000) throw err;
    }
  }

  seededOnce = true;
  return settings;
}

export async function getLegalSettings() {
  const settings = await ensureDefaultLegalData();
  const missingFields = detectMissingLegalFields(settings);
  return {
    settings: {
      applicationName: settings.applicationName,
      legalEntityName: settings.legalEntityName,
      contactEmail: settings.contactEmail,
      privacyEmail: settings.privacyEmail,
      supportEmail: settings.supportEmail,
      countryOfOperation: settings.countryOfOperation,
      governingLaw: settings.governingLaw,
      updatedAt: settings.updatedAt,
    },
    missingFields,
    hasUnfilledPlaceholders: missingFields.length > 0,
  };
}

export async function getActiveRequiredVersions() {
  await ensureDefaultLegalData();
  const [termsDoc, privacyDoc, recordingDoc] = await Promise.all([
    LegalDocument.findOne({ slug: 'terms', isPublished: true }).sort({ publishedAt: -1 }),
    LegalDocument.findOne({ slug: 'privacy-policy', isPublished: true }).sort({ publishedAt: -1 }),
    LegalDocument.findOne({ slug: 'recording-policy', isPublished: true }).sort({ publishedAt: -1 }),
  ]);
  return {
    terms: termsDoc?.version || '1.0.0',
    privacy: privacyDoc?.version || '1.0.0',
    recording: recordingDoc?.version || '1.0.0',
  };
}

export async function getPublicLegalOverview() {
  const { settings, missingFields, hasUnfilledPlaceholders } = await getLegalSettings();
  const docs = await LegalDocument.find({ isPublished: true }).sort({ publishedAt: -1 });

  const latestBySlug = new Map();
  for (const d of docs) {
    if (!latestBySlug.has(d.slug)) {
      latestBySlug.set(d.slug, d);
    }
  }

  const ordered = LEGAL_DOC_ORDER.map((slug) => latestBySlug.get(slug))
    .filter(Boolean)
    .map((d) => ({
      slug: d.slug,
      title: interpolateLegalText(d.title, settings, d),
      summary: interpolateLegalText(d.summary, settings, d),
      version: d.version,
      effectiveDate: d.effectiveDate,
      lastUpdatedDate: d.lastUpdatedDate,
      effectiveDateDisplay: formatDateDisplay(d.effectiveDate),
      lastUpdatedDateDisplay: formatDateDisplay(d.lastUpdatedDate),
    }));

  const requiredVersions = {
    terms: latestBySlug.get('terms')?.version || '1.0.0',
    privacy: latestBySlug.get('privacy-policy')?.version || '1.0.0',
    recording: latestBySlug.get('recording-policy')?.version || '1.0.0',
  };

  return {
    settings,
    documents: ordered,
    requiredVersions,
    missingFields,
    hasUnfilledPlaceholders,
  };
}

export async function getPublicLegalDocument(slug) {
  if (!LEGAL_SLUGS.includes(slug)) {
    throw ApiError.notFound('Legal document not found', 'LEGAL_DOCUMENT_NOT_FOUND');
  }
  const overview = await getPublicLegalOverview();
  const doc = await LegalDocument.findOne({ slug, isPublished: true }).sort({ publishedAt: -1 });
  if (!doc) {
    throw ApiError.notFound(
      'This policy is currently unpublished or unavailable.',
      'LEGAL_DOCUMENT_UNPUBLISHED'
    );
  }

  return {
    document: hydrateDocument(doc, overview.settings),
    settings: overview.settings,
    navigation: overview.documents,
    missingFields: overview.missingFields,
    hasUnfilledPlaceholders: overview.hasUnfilledPlaceholders,
  };
}

export async function recordPolicyAcceptance({
  user,
  documentSlug = 'registration_bundle',
  termsVersion,
  privacyVersion,
  recordingPolicyVersion = '',
  source = 'register',
  ipAddress = '',
  userAgent = '',
}) {
  const active = await getActiveRequiredVersions();
  const resolvedTerms = termsVersion || active.terms;
  const resolvedPrivacy = privacyVersion || active.privacy;
  const resolvedRecording = recordingPolicyVersion || active.recording;

  const acceptedAt = new Date();
  const record = await PolicyAcceptance.create({
    userId: user._id,
    userEmail: user.email,
    userName: user.name,
    documentSlug,
    termsVersion: resolvedTerms,
    privacyVersion: resolvedPrivacy,
    recordingPolicyVersion: resolvedRecording,
    acceptedAt,
    source,
    ipAddress: String(ipAddress || '').slice(0, 120),
    userAgent: String(userAgent || '').slice(0, 400),
  });

  await User.findByIdAndUpdate(user._id, {
    $set: {
      legalAcceptance: {
        termsVersion: resolvedTerms,
        privacyVersion: resolvedPrivacy,
        acceptedAt,
      },
    },
  });

  return record;
}

export async function getUserLegalAcceptances(userId) {
  const [user, history, requiredVersions] = await Promise.all([
    User.findById(userId).select('legalAcceptance'),
    PolicyAcceptance.find({ userId }).sort({ acceptedAt: -1 }).limit(25),
    getActiveRequiredVersions(),
  ]);

  const current = user?.legalAcceptance || {};
  const needsReacceptance =
    !current.termsVersion ||
    !current.privacyVersion ||
    current.termsVersion !== requiredVersions.terms ||
    current.privacyVersion !== requiredVersions.privacy;

  return {
    currentAcceptance: {
      termsVersion: current.termsVersion || null,
      privacyVersion: current.privacyVersion || null,
      acceptedAt: current.acceptedAt || null,
    },
    requiredVersions,
    needsReacceptance,
    history,
  };
}

// ==========================================
// OWNER ADMIN MANAGEMENT FUNCTIONS
// ==========================================

async function writeLegalAudit(actor, action, targetId, targetLabel, metadata, ipAddress) {
  await AdminAuditLog.create({
    actorUserId: actor._id,
    actorEmail: actor.email,
    actorName: actor.name,
    action,
    targetType: 'legal',
    targetId: String(targetId || ''),
    targetLabel,
    metadata,
    ipAddress: ipAddress || '',
  });
}

export async function getAdminLegalOverview() {
  const { settings, missingFields, hasUnfilledPlaceholders } = await getLegalSettings();
  const docs = await LegalDocument.find().sort({ slug: 1, createdAt: -1 });

  const grouped = {};
  for (const slug of LEGAL_DOC_ORDER) {
    grouped[slug] = [];
  }
  for (const doc of docs) {
    if (!grouped[doc.slug]) grouped[doc.slug] = [];
    grouped[doc.slug].push(hydrateDocument(doc, settings));
  }

  return {
    settings,
    missingFields,
    hasUnfilledPlaceholders,
    documentsBySlug: grouped,
    orderedSlugs: LEGAL_DOC_ORDER,
  };
}

export async function updateLegalSettings(actor, payload, ipAddress) {
  await ensureDefaultLegalData();
  const updates = {};
  for (const field of [
    'applicationName',
    'legalEntityName',
    'contactEmail',
    'privacyEmail',
    'supportEmail',
    'countryOfOperation',
    'governingLaw',
  ]) {
    if (payload[field] !== undefined) {
      updates[field] = String(payload[field]).trim();
    }
  }
  updates.updatedByUserId = actor._id;

  const updated = await LegalSettings.findOneAndUpdate(
    { key: 'default' },
    { $set: updates },
    { new: true, upsert: true }
  );

  await writeLegalAudit(
    actor,
    'legal.settings_updated',
    updated._id,
    updated.applicationName,
    { updatedFields: Object.keys(updates) },
    ipAddress
  );

  return getLegalSettings();
}

export async function createLegalRevision(actor, slug, payload, ipAddress) {
  if (!LEGAL_SLUGS.includes(slug)) {
    throw ApiError.badRequest('Unsupported legal document slug');
  }
  await ensureDefaultLegalData();

  const existingSameVersion = await LegalDocument.exists({ slug, version: payload.version });
  if (existingSameVersion) {
    throw ApiError.conflict(`Version ${payload.version} already exists for ${slug}`);
  }

  const publishNow = payload.publish === true;
  if (publishNow) {
    await LegalDocument.updateMany(
      { slug, isPublished: true },
      { $set: { isPublished: false, status: 'archived' } }
    );
  }

  const now = new Date();
  const created = await LegalDocument.create({
    slug,
    title: payload.title,
    summary: payload.summary,
    version: payload.version,
    sections: payload.sections,
    effectiveDate: new Date(payload.effectiveDate),
    lastUpdatedDate: new Date(payload.lastUpdatedDate || now),
    status: publishNow ? 'published' : 'draft',
    isPublished: publishNow,
    changeNote: payload.changeNote || '',
    publishedAt: publishNow ? now : null,
    updatedByUserId: actor._id,
  });

  await writeLegalAudit(
    actor,
    publishNow ? 'legal.revision_published' : 'legal.revision_created',
    created._id,
    `${slug} v${created.version}`,
    { slug, version: created.version, publishNow },
    ipAddress
  );

  const { settings } = await getLegalSettings();
  return hydrateDocument(created, settings);
}

export async function updateLegalRevision(actor, docId, payload, ipAddress) {
  const doc = await LegalDocument.findById(docId);
  if (!doc) throw ApiError.notFound('Legal document revision not found');

  if (payload.version && payload.version !== doc.version) {
    const dup = await LegalDocument.exists({
      slug: doc.slug,
      version: payload.version,
      _id: { $ne: doc._id },
    });
    if (dup) throw ApiError.conflict(`Version ${payload.version} already exists for ${doc.slug}`);
    doc.version = payload.version;
  }

  if (payload.title !== undefined) doc.title = payload.title;
  if (payload.summary !== undefined) doc.summary = payload.summary;
  if (payload.sections !== undefined) doc.sections = payload.sections;
  if (payload.effectiveDate !== undefined) doc.effectiveDate = new Date(payload.effectiveDate);
  if (payload.lastUpdatedDate !== undefined) {
    doc.lastUpdatedDate = new Date(payload.lastUpdatedDate);
  }
  if (payload.changeNote !== undefined) doc.changeNote = payload.changeNote;
  doc.updatedByUserId = actor._id;
  await doc.save();

  await writeLegalAudit(
    actor,
    'legal.revision_updated',
    doc._id,
    `${doc.slug} v${doc.version}`,
    { slug: doc.slug, version: doc.version },
    ipAddress
  );

  const { settings } = await getLegalSettings();
  return hydrateDocument(doc, settings);
}

export async function setLegalRevisionPublishState(actor, docId, publish, ipAddress) {
  const doc = await LegalDocument.findById(docId);
  if (!doc) throw ApiError.notFound('Legal document revision not found');

  if (publish) {
    await LegalDocument.updateMany(
      { slug: doc.slug, isPublished: true, _id: { $ne: doc._id } },
      { $set: { isPublished: false, status: 'archived' } }
    );
    doc.isPublished = true;
    doc.status = 'published';
    doc.publishedAt = doc.publishedAt || new Date();
  } else {
    doc.isPublished = false;
    doc.status = 'draft';
  }
  doc.updatedByUserId = actor._id;
  await doc.save();

  await writeLegalAudit(
    actor,
    publish ? 'legal.revision_published' : 'legal.revision_unpublished',
    doc._id,
    `${doc.slug} v${doc.version}`,
    { slug: doc.slug, version: doc.version, published: publish },
    ipAddress
  );

  const { settings } = await getLegalSettings();
  return hydrateDocument(doc, settings);
}

export async function listAdminPolicyAcceptances({ q = '', version = '', limit = 100 } = {}) {
  const query = {};
  if (q && q.trim()) {
    const safe = q.trim();
    query.$or = [
      { userEmail: { $regex: safe, $options: 'i' } },
      { userName: { $regex: safe, $options: 'i' } },
    ];
  }
  if (version && version.trim()) {
    const v = version.trim();
    query.$or = [{ termsVersion: v }, { privacyVersion: v }];
  }

  const boundedLimit = Math.min(Math.max(Number(limit) || 100, 1), 250);
  const records = await PolicyAcceptance.find(query)
    .sort({ acceptedAt: -1 })
    .limit(boundedLimit)
    .select('userId userEmail userName documentSlug termsVersion privacyVersion recordingPolicyVersion source acceptedAt ipAddress userAgent');

  const requiredVersions = await getActiveRequiredVersions();
  return { records, requiredVersions };
}
