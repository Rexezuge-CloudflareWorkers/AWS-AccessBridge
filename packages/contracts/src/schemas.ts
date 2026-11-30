import { z } from 'zod';

/**
 * The request and response shapes the SPA and the worker share.
 *
 * Only the endpoints converted so far live here: `/user/me` and the personal-access-token
 * group. `docs/agents/contracts-todo.md` lists the rest. This package imports nothing but zod
 * and the kit's contracts, so the few validators it needs are declared here rather than
 * imported from `shared`; the same rules stay in `packages/shared/src/schema/common.ts` for the
 * routes that have not moved yet.
 */

const nonEmptyStringSchema = (fieldName: string, maxLength: number = 2048) =>
  z
    .string()
    .min(1, `${fieldName} is required.`)
    .max(maxLength, `${fieldName} must be ${maxLength} characters or less.`)
    .refine((value: string): boolean => value.trim().length > 0, `${fieldName} is required.`);

const UuidSchema = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Must be a UUID.');

// ─── Current user ───

const CurrentUserSchema = z.object({
  email: z.string(),
  isSuperAdmin: z.boolean(),
  demoMode: z.boolean(),
  preferredLanguage: z.string().nullable(),
});

const UpdateCurrentUserBodySchema = z.object({
  preferredLanguage: nonEmptyStringSchema('preferredLanguage', 12).nullish(),
});

const UpdateCurrentUserResultSchema = z.object({
  success: z.boolean(),
  preferredLanguage: z.string().nullable(),
});

// ─── Personal access tokens ───

const TokenMetadataSchema = z.object({
  tokenId: z.string(),
  name: z.string(),
  createdAt: z.number(),
  expiresAt: z.number(),
  lastUsedAt: z.number().optional(),
});

const ListTokensResultSchema = z.object({ tokens: z.array(TokenMetadataSchema) });

const CreateTokenBodySchema = z.object({
  name: nonEmptyStringSchema('name', 128),
  expiresInDays: z.number().int().min(1, 'expiresInDays must be at least 1.').optional(),
});

/**
 * The plaintext `token` is returned exactly once, here, and never stored (only its digest is).
 */
const CreateTokenResultSchema = z.object({
  tokenId: z.string(),
  token: z.string(),
  name: z.string(),
  expiresAt: z.number(),
});

const DeleteTokenBodySchema = z.object({ tokenId: UuidSchema });

const SuccessSchema = z.object({ success: z.boolean() });

export {
  CreateTokenBodySchema,
  CreateTokenResultSchema,
  CurrentUserSchema,
  DeleteTokenBodySchema,
  ListTokensResultSchema,
  SuccessSchema,
  UpdateCurrentUserBodySchema,
  UpdateCurrentUserResultSchema,
};
