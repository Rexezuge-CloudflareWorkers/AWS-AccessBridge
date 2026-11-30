import { OpenAPIRoute } from 'chanfana';
import { Context } from 'hono';
import type { StatusCode } from 'hono/utils/http-status';
import { validateRequestInput } from '@/schema';
import { getQueryParam, getRequestBaseUrl, isDemoModeEnv } from './route-helpers';

abstract class IActivityAPIRoute<TRequest extends IRequest, TResponse extends IResponse, TEnv extends IEnv> extends OpenAPIRoute {
  async handle(c: ActivityContext<TEnv>) {
    let body: unknown = {};
    try {
      body = await c.req.json();
    } catch {
      body = {};
    }
    const validatedBody: unknown = await validateRequestInput(c.req.raw, body);
    const request: TRequest = { ...(validatedBody as TRequest), raw: c.req.raw };
    // The D1 session is the kit's: `createApiApp` replaced `env.ACCESS_BRIDGE_DB` for this request.
    const env: TEnv = { ...(c.env as TEnv) };
    const response: TResponse | ExtendedResponse<TResponse> = await this.handleRequest(request, env, c);
    return this.toResponse(response, c);
  }

  protected abstract handleRequest(
    request: TRequest,
    env: TEnv,
    cxt: ActivityContext<TEnv>,
  ): Promise<TResponse | ExtendedResponse<TResponse>>;

  protected toResponse(response: TResponse | ExtendedResponse<TResponse>, c: ActivityContext<TEnv>) {
    if (
      response &&
      typeof response === 'object' &&
      ('body' in response || 'rawBody' in response || 'statusCode' in response || 'headers' in response)
    ) {
      const extendedResponse: ExtendedResponse<TResponse> = response;
      const statusCode: number = extendedResponse.statusCode || 200;
      const headers: Record<string, string> = extendedResponse.headers || {};
      Object.entries(headers).forEach(([key, value]) => {
        c.header(key, value);
      });
      c.status(statusCode as StatusCode);
      if (statusCode >= 300 && statusCode < 400) {
        return c.body(null);
      }
      return 'rawBody' in extendedResponse ? c.body((extendedResponse.rawBody ?? null) as never) : c.json(extendedResponse.body);
    }
    return c.json(response);
  }

  protected getQueryParam(request: IRequest, name: string): string | undefined {
    return getQueryParam(request.raw, name);
  }

  protected getAuthenticatedUserEmailAddress(c: ActivityContext<TEnv>): string {
    return c.get('AuthenticatedUserEmailAddress');
  }

  protected getBaseUrl(c: ActivityContext<TEnv>): string {
    return getRequestBaseUrl(c.req.raw, c.env);
  }

  protected isDemoMode(c: ActivityContext<TEnv>): boolean {
    return isDemoModeEnv(c.env);
  }
}

interface IRequest {
  raw: Request;
}

// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface IResponse {}

interface ExtendedResponse<TResponse extends IResponse> {
  body?: TResponse;
  rawBody?: BodyInit | null;
  statusCode?: StatusCode;
  headers?: Record<string, string>;
}

interface IEnv {
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  DEMO_MODE?: string;
  Variables: {
    AuthenticatedUserEmailAddress: string;
    /**
    Stable account key (migration 0032); absent on a database without it.
    */
    AuthenticatedUserId?: string;
  };
  ACCESS_BRIDGE_DB: D1DatabaseSession;
}

type ActivityContext<TEnv extends IEnv> = Context<{ Bindings: Env } & TEnv>;

export { IActivityAPIRoute };
export type { IRequest, IResponse, IEnv, ActivityContext, ExtendedResponse };
