import { GmailApiProvider } from './gmailApiProvider.js';

// Backward-compatible export preserving HTTPS-only Gmail API delivery
export const GmailSmtpProvider = GmailApiProvider;
export { GmailApiProvider };
