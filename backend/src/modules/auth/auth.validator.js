import { z } from 'zod';

export const registerSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(80),
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z
    .string()
    .min(8, 'Password must be at least 8 characters')
    .max(128),
  acceptedTerms: z.literal(true, {
    errorMap: () => ({ message: 'You must accept the Terms and Conditions to create an account' }),
  }),
  acknowledgedPrivacy: z.literal(true, {
    errorMap: () => ({ message: 'You must acknowledge the Privacy Policy to create an account' }),
  }),
  acceptedTermsVersion: z.string().trim().max(40).optional(),
  acknowledgedPrivacyVersion: z.string().trim().max(40).optional(),
  newsletterOptIn: z.boolean().optional().default(false),
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
  newsletterOptIn: z.boolean().optional().default(false),
});

export const verifyTwoFactorLoginSchema = z.object({
  tempToken: z.string().min(10),
  code: z.string().trim().min(6).max(24),
});

export const twoFactorCodeSchema = z.object({
  code: z.string().trim().min(6).max(12),
});

export const disableTwoFactorSchema = z.object({
  password: z.string().min(1),
  code: z.string().trim().min(6).max(24),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).optional().default(''),
  newPassword: z.string().min(8).max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20),
  newPassword: z.string().min(8).max(128),
});

export const googleSignInSchema = z.object({
  idToken: z.string().trim().min(10).optional(),
  signupToken: z.string().trim().min(10).optional(),
  acceptedTerms: z.boolean().optional().default(false),
  acknowledgedPrivacy: z.boolean().optional().default(false),
  acceptedTermsVersion: z.string().trim().max(40).optional(),
  acknowledgedPrivacyVersion: z.string().trim().max(40).optional(),
  newsletterOptIn: z.boolean().optional().default(false),
});

export const googleLinkSchema = z.object({
  linkToken: z.string().trim().min(10),
  password: z.string().optional().default(''),
  twoFactorCode: z.string().trim().optional().default(''),
  otpCode: z.string().trim().optional().default(''),
  newsletterOptIn: z.boolean().optional().default(false),
});

export const googleOAuthUrlSchema = z.object({
  mode: z.enum(['login', 'register']).optional().default('login'),
  redirect: z.string().trim().max(300).optional().default('/'),
  newsletterOptIn: z.boolean().optional().default(false),
  acceptedTerms: z.boolean().optional().default(false),
  acknowledgedPrivacy: z.boolean().optional().default(false),
});

export const googleOAuthExchangeSchema = z.object({
  code: z.string().trim().min(16, 'Invalid OAuth exchange code').max(256),
});

export const otpRequestSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase().optional(),
  newEmail: z.string().trim().email('Valid new email is required').toLowerCase().optional(),
  purpose: z.enum(['register_verify', 'login_otp', 'email_change', 'sensitive_action', 'google_link']),
});

export const otpVerifySchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase().optional(),
  purpose: z.enum(['register_verify', 'email_change', 'sensitive_action']),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter a 6-digit verification code'),
  newEmail: z.string().trim().email().toLowerCase().optional(),
});

export const otpLoginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter a 6-digit verification code'),
  newsletterOptIn: z.boolean().optional().default(false),
});
