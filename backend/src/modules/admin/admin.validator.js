import { z } from 'zod';

export const updateUserStatusSchema = z.object({
  isActive: z.boolean(),
});

const legalSectionInput = z.object({
  id: z.string().trim().min(1).max(100),
  heading: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(12000),
});

export const legalSettingsSchema = z.object({
  applicationName: z.string().trim().min(1).max(120).optional(),
  legalEntityName: z.string().trim().min(1).max(180).optional(),
  contactEmail: z.string().trim().min(3).max(160).optional(),
  privacyEmail: z.string().trim().min(3).max(160).optional(),
  supportEmail: z.string().trim().min(3).max(160).optional(),
  countryOfOperation: z.string().trim().min(1).max(140).optional(),
  governingLaw: z.string().trim().min(1).max(200).optional(),
});

export const createLegalRevisionSchema = z.object({
  title: z.string().trim().min(2).max(160),
  summary: z.string().trim().min(5).max(1000),
  version: z.string().trim().min(1).max(40),
  sections: z.array(legalSectionInput).min(1),
  effectiveDate: z.string().min(4),
  lastUpdatedDate: z.string().min(4).optional(),
  changeNote: z.string().trim().max(400).optional().default(''),
  publish: z.boolean().optional().default(false),
});

export const updateLegalRevisionSchema = z.object({
  title: z.string().trim().min(2).max(160).optional(),
  summary: z.string().trim().min(5).max(1000).optional(),
  version: z.string().trim().min(1).max(40).optional(),
  sections: z.array(legalSectionInput).min(1).optional(),
  effectiveDate: z.string().min(4).optional(),
  lastUpdatedDate: z.string().min(4).optional(),
  changeNote: z.string().trim().max(400).optional(),
});
