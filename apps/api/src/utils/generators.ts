import { v4 as uuidv4 } from 'uuid';

/** Generates a unique claim number: CS-CLM-YYYYMMDD-XXXXX */
export const generateClaimNo = (): string => {
  const date = new Date();
  const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `CS-CLM-${dateStr}-${random}`;
};

/** Generates a unique settlement number: CS-STL-YYYYMMDD-XXXXX */
export const generateSettlementNo = (): string => {
  const date = new Date();
  const dateStr = date.toISOString().slice(0, 10).replace(/-/g, '');
  const random = Math.random().toString(36).substring(2, 7).toUpperCase();
  return `CS-STL-${dateStr}-${random}`;
};

/** Generates a unique transfer reference: CS-TRF-UUID */
export const generateTransferRef = (): string => {
  return `CS-TRF-${uuidv4().split('-')[0].toUpperCase()}-${Date.now()}`;
};

/** Generates a secure API key: cs_live_XXXXX or cs_sandbox_XXXXX */
export const generateApiKey = (isSandbox = false): string => {
  const prefix = isSandbox ? 'cs_sandbox' : 'cs_live';
  const key = uuidv4().replace(/-/g, '');
  return `${prefix}_${key}`;
};

/** Generates a slug from a name */
export const generateSlug = (name: string): string => {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .trim();
};

/** Generates a member number: HMO-SLUG-XXXXXX */
export const generateMemberNo = (hmoSlug: string): string => {
  const slug = hmoSlug.toUpperCase().slice(0, 4);
  const random = Math.random().toString(36).substring(2, 8).toUpperCase();
  return `${slug}-${random}`;
};

/** Converts kobo to naira string */
export const formatNaira = (kobo: number): string => {
  return `₦${(kobo / 100).toLocaleString('en-NG', { minimumFractionDigits: 2 })}`;
};
