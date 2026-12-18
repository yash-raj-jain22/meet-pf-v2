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
});

export const loginSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
  password: z.string().min(1, 'Password is required'),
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
  currentPassword: z.string().min(1),
  newPassword: z.string().min(8).max(128),
});

export const forgotPasswordSchema = z.object({
  email: z.string().trim().email('Valid email is required').toLowerCase(),
});

export const resetPasswordSchema = z.object({
  token: z.string().trim().min(20),
  newPassword: z.string().min(8).max(128),
});
