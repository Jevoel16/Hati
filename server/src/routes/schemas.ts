import { z } from 'zod';
import { CATEGORIES, CURRENCIES, MAX_AMOUNT_CENTAVOS } from '../domain/money.js';
import { MAX_QR_LENGTH } from '../domain/qrph.js';
import { PASSWORD_MIN_LENGTH } from '../services/auth.js';
import { INVITE_CODE_PATTERN } from '../services/groups.js';

const MAX_PEOPLE = 50;

export const id = z.uuid();
const date = z.iso.date();
// Up to tomorrow in UTC, because it is already tomorrow for people east of it.
const entryDate = date.refine(
  (day) => day <= new Date(Date.now() + 86_400_000).toISOString().slice(0, 10),
  'Pick today or an earlier date.',
);
const amount = z.number().int().min(1).max(MAX_AMOUNT_CENTAVOS);

export const inviteCode = z
  .string()
  .transform((code) => code.toUpperCase())
  .pipe(z.string().regex(INVITE_CODE_PATTERN));

export const signIn = z.object({
  email: z.string().trim().max(254),
  password: z.string().max(200),
});

export const USERNAME_PATTERN = /^[a-z0-9_]{3,20}$/;
const usernameRule = 'Use 3 to 20 lowercase letters, numbers or underscores.';
const newPassword = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters.`);

// The password is optional: a new account can always sign in with Google or GitHub.
export const setup = z.object({
  username: z.string(usernameRule).trim().toLowerCase().regex(USERNAME_PATTERN, usernameRule),
  password: newPassword.optional(),
});

export const password = z.object({
  password: newPassword,
  currentPassword: z.string().max(200).optional(),
});

export const deleteAccount = z.object({ currentPassword: z.string().max(200).optional() });

const currency = z.enum(CURRENCIES, `Pick one of ${CURRENCIES.join(', ')}.`);
export const groupName = z.object({ name: z.string().trim().min(1).max(60) });
export const newGroup = groupName.extend({ currency: currency.default('PHP') });
export const groupCurrency = z.object({ currency });
export const role = z.object({ role: z.enum(['admin', 'member']) });

// NFC joins a letter and a separately typed accent. LIKE compares one character at a time, so
// descriptions and the text that searches them have to use the same form.
const searchable = z.string().normalize('NFC').trim();

export const expense = z.object({
  description: searchable.min(1).max(120),
  amountCentavos: amount,
  category: z.enum(CATEGORIES),
  spentOn: entryDate,
  paidBy: id,
  split: z.discriminatedUnion('type', [
    z.object({ type: z.literal('equal'), participants: z.array(id).min(1).max(MAX_PEOPLE) }),
    z.object({
      type: z.literal('exact'),
      shares: z
        .array(z.object({ userId: id, amountCentavos: z.number().int().min(0) }))
        .min(1)
        .max(MAX_PEOPLE),
    }),
    z.object({
      type: z.literal('percent'),
      shares: z
        .array(z.object({ userId: id, percent: z.number().min(0).max(100) }))
        .min(1)
        .max(MAX_PEOPLE),
    }),
  ]),
});

// GCash and Maya show references with spaces ("1234 567 890123"), so spaces and dashes are dropped.
const referenceNo = z
  .string()
  .transform((ref) => ref.replace(/[\s-]/g, '').toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{6,32}$/, 'Use the 6 to 32 letters or digits from the receipt.'))
  .nullable()
  .default(null);

export const settlement = z.object({
  fromUser: id,
  toUser: id,
  amountCentavos: amount,
  settledOn: entryDate,
  referenceNo,
});

export const paymentQr = z.object({
  label: z.string().trim().min(1).max(40),
  payload: z.string().trim().min(1).max(MAX_QR_LENGTH),
});
export const paymentQrQuery = z.object({ from: id, to: id });

export const reportQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month like 2026-11.'),
});

// Every list endpoint is paginated, with a hard ceiling on the page size.
export const page = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(100_000).default(0),
});

export const expenseList = page.extend({
  q: searchable.min(1).max(120).optional(),
  category: z.enum(CATEGORIES).optional(),
  paidBy: id.optional(),
  from: date.optional(),
  to: date.optional(),
});
