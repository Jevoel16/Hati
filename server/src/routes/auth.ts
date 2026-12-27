import { Router, type CookieOptions, type Response } from 'express';
import jwt from 'jsonwebtoken';
import type { Ctx } from '../context.js';
import type { SessionWithUser } from '../data/sessions.js';
import { rateLimit } from '../middleware/guards.js';
import {
  currentAuth,
  sessionCookieBase,
  sessionCookieName,
  sessionCookieOptions,
} from '../middleware/session.js';
import { notFound } from '../errors.js';
import * as auth from '../services/auth.js';
import * as paymentQr from '../services/paymentQr.js';
import { authorizationUrl, createPkce, fetchProfile, isProvider } from '../services/oauth.js';
import * as schemas from './schemas.js';

const OAUTH_COOKIE = 'hati_oauth';
const OAUTH_MAX_AGE_SECONDS = 600;
// Only same-site paths may be used as the post-login destination (no open redirect).
const SAFE_NEXT_PATH = /^\/(?!\/)[\w\-/]*$/;

type OAuthState = { state: string; verifier: string; provider: string; next: string };

export function authRoutes(ctx: Ctx): Router {
  const { config } = ctx;
  const router = Router();
  const limit = rateLimit(ctx, { name: 'auth', limit: ctx.authLimit, windowSeconds: 60 });
  const oauthCookieOptions: CookieOptions = {
    httpOnly: true,
    secure: config.isProduction,
    sameSite: 'lax',
    path: '/api/auth',
    maxAge: OAUTH_MAX_AGE_SECONDS * 1000,
  };

  const startSession = (res: Response, token: string) =>
    res.cookie(sessionCookieName(config), token, sessionCookieOptions(config));

  router.get('/providers', (_req, res) => {
    res.json({
      google: Boolean(config.google),
      github: Boolean(config.github),
    });
  });

  // Answers null instead of 401 when signed out, so a first visit logs no error in the console.
  router.get('/me', (_req, res) => {
    const auth = res.locals.auth as SessionWithUser | undefined;
    res.json(
      auth
        ? {
            user: auth.user,
            authMethod: auth.authMethod,
            recentOAuth: auth.recentOAuth,
            hasPassword: auth.hasPassword,
          }
        : null,
    );
  });

  router.post('/sign-in', limit, async (req, res) => {
    const { email, password } = schemas.signIn.parse(req.body);
    startSession(res, await auth.signInWithPassword(ctx, email, password));
    res.status(204).end();
  });

  router.post('/setup', limit, async (req, res) => {
    const token = await auth.completeSetup(ctx, currentAuth(res), schemas.setup.parse(req.body));
    if (token) startSession(res, token);
    res.status(204).end();
  });

  router.post('/password', limit, async (req, res) => {
    const token = await auth.setPassword(ctx, currentAuth(res), schemas.password.parse(req.body));
    startSession(res, token);
    res.status(204).end();
  });

  router.post('/onboarded', async (_req, res) => {
    await auth.markOnboarded(ctx, currentAuth(res).user);
    res.status(204).end();
  });

  router.get('/payment-qrs', async (_req, res) => {
    res.json({ methods: await paymentQr.listOwnQrs(ctx, currentAuth(res).user) });
  });

  router.post('/payment-qrs', limit, async (req, res) => {
    const input = schemas.paymentQr.parse(req.body);
    res.status(201).json(await paymentQr.addOwnQr(ctx, currentAuth(res).user, input));
  });

  router.delete('/payment-qrs/:id', async (req, res) => {
    const id = schemas.id.parse(req.params.id);
    await paymentQr.removeOwnQr(ctx, currentAuth(res).user, id);
    res.status(204).end();
  });

  // Also drops the HTTP cache. Never "cookies" here: browsers apply that to the whole domain, so
  // it would sign people out of every other *.jevoelorbilla.dev site.
  const endSession = (res: Response) => {
    res.clearCookie(sessionCookieName(config), sessionCookieBase(config));
    res.set('Clear-Site-Data', '"cache"');
    res.status(204).end();
  };

  router.post('/sign-out', async (_req, res) => {
    await auth.signOut(ctx, currentAuth(res).sessionId);
    endSession(res);
  });

  router.delete('/account', limit, async (req, res) => {
    await auth.deleteAccount(ctx, currentAuth(res), schemas.deleteAccount.parse(req.body ?? {}));
    endSession(res);
  });

  router.get('/:provider/start', limit, (req, res) => {
    const provider = String(req.params.provider);
    const client = isProvider(provider) ? config[provider] : undefined;
    if (!isProvider(provider) || !client) throw notFound('Sign-in provider');

    const { state, verifier, challenge } = createPkce();
    const requested = typeof req.query.next === 'string' ? req.query.next : '';
    const payload: OAuthState = {
      state,
      verifier,
      provider,
      next: SAFE_NEXT_PATH.test(requested) ? requested : '/groups',
    };
    const cookie = jwt.sign(payload, config.jwtSecret, { expiresIn: OAUTH_MAX_AGE_SECONDS });
    res.cookie(OAUTH_COOKIE, cookie, oauthCookieOptions);
    res.redirect(authorizationUrl(config, provider, client, state, challenge));
  });

  router.get('/:provider/callback', limit, async (req, res) => {
    const provider = String(req.params.provider);
    res.clearCookie(OAUTH_COOKIE, { path: '/api/auth' });
    try {
      const client = isProvider(provider) ? config[provider] : undefined;
      const saved = jwt.verify(req.cookies?.[OAUTH_COOKIE] ?? '', config.jwtSecret, {
        algorithms: ['HS256'],
      }) as OAuthState;
      const { code, state } = req.query;
      if (
        !isProvider(provider) ||
        !client ||
        saved.provider !== provider ||
        typeof code !== 'string' ||
        state !== saved.state
      ) {
        throw new Error('OAuth state did not match.');
      }
      const profile = await fetchProfile(ctx, provider, client, code, saved.verifier);
      startSession(res, await auth.signInWithOAuth(ctx, profile));
      res.redirect(saved.next);
    } catch (error) {
      console.error('OAuth sign-in failed:', error instanceof Error ? error.message : error);
      res.redirect('/sign-in?error=oauth');
    }
  });

  return router;
}
