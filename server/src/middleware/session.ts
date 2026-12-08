import type { CookieOptions, RequestHandler, Response } from 'express';
import type { Config } from '../config.js';
import type { Ctx } from '../context.js';
import type { SessionWithUser } from '../data/sessions.js';
import { setupRequired, unauthorized } from '../errors.js';
import { resolveSession, signSessionToken, TOKEN_MAX_AGE_SECONDS } from '../services/auth.js';

// __Host- makes the browser accept the cookie only from this exact host, over HTTPS, for
// every path. It needs Secure, so local http development keeps the plain name.
export const sessionCookieName = (config: Pick<Config, 'isProduction'>): string =>
  config.isProduction ? '__Host-hati_session' : 'hati_session';

// httpOnly keeps the token away from scripts; Lax stops other sites sending it on POSTs.
// Clearing uses the same attributes, or the browser ignores it for a __Host- cookie.
export const sessionCookieBase = (config: Config): CookieOptions => ({
  httpOnly: true,
  secure: config.isProduction,
  sameSite: 'lax',
  path: '/',
});

export const sessionCookieOptions = (config: Config): CookieOptions => ({
  ...sessionCookieBase(config),
  maxAge: TOKEN_MAX_AGE_SECONDS * 1000,
});

export const loadSession =
  (ctx: Ctx): RequestHandler =>
  async (req, res, next) => {
    const auth = await resolveSession(ctx, req.cookies?.[sessionCookieName(ctx.config)]);
    // The cookie and its token have a fixed lifetime, so they are renewed whenever the
    // session's idle expiry slides; otherwise an active user would be signed out after 30 days.
    if (auth?.slid) {
      res.cookie(
        sessionCookieName(ctx.config),
        signSessionToken(auth.sessionId, ctx.config.jwtSecret),
        sessionCookieOptions(ctx.config),
      );
    }
    res.locals.auth = auth;
    next();
  };

export function currentAuth(res: Response): SessionWithUser {
  const auth = res.locals.auth as SessionWithUser | undefined;
  if (!auth) throw unauthorized();
  return auth;
}

export const currentUser = (res: Response) => currentAuth(res).user;

// An account still in setup may only read its profile, finish setup, or sign out.
export const requireActive: RequestHandler = (_req, res, next) => {
  if (currentUser(res).status !== 'active') throw setupRequired();
  next();
};
