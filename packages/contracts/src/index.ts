import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import {
  CreateTokenBodySchema,
  CreateTokenResultSchema,
  CurrentUserSchema,
  DeleteTokenBodySchema,
  ListTokensResultSchema,
  SuccessSchema,
  UpdateCurrentUserBodySchema,
  UpdateCurrentUserResultSchema,
} from './schemas';

/**
 * The account endpoints, served behind Cloudflare Access and called by the SPA through `createContractClient`.
 */
const userContract = defineContract({
  getCurrentUser: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'Get current user',
    description: 'The signed-in address, whether it is a super admin, the demo flag and the stored language preference.',
    tags: ['User'],
    auth: 'access',
    response: CurrentUserSchema,
  }),
  updateCurrentUser: defineEndpoint({
    method: 'PUT',
    path: '/user/me',
    summary: 'Update current user preferences',
    tags: ['User'],
    auth: 'access',
    body: UpdateCurrentUserBodySchema,
    response: UpdateCurrentUserResultSchema,
  }),
});

/**
 * Personal access tokens: the credential the programmatic `/api/*` surface authenticates with. The plaintext is shown
 * once, at creation.
 */
const tokenContract = defineContract({
  listTokens: defineEndpoint({
    method: 'GET',
    path: '/user/tokens',
    summary: 'List personal access tokens',
    tags: ['User'],
    auth: 'access',
    response: ListTokensResultSchema,
  }),
  createToken: defineEndpoint({
    method: 'POST',
    path: '/user/tokens',
    summary: 'Create a personal access token',
    tags: ['User'],
    auth: 'access',
    body: CreateTokenBodySchema,
    response: CreateTokenResultSchema,
  }),
  deleteToken: defineEndpoint({
    method: 'DELETE',
    path: '/user/tokens',
    summary: 'Delete a personal access token',
    tags: ['User'],
    auth: 'access',
    body: DeleteTokenBodySchema,
    response: SuccessSchema,
  }),
});

export { tokenContract, userContract };
