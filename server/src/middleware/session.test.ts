import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sessionCookieName } from './session.js';

describe('session cookie name', () => {
  it('uses the __Host- prefix in production, where the cookie is Secure', () => {
    assert.equal(sessionCookieName({ isProduction: true }), '__Host-hati_session');
  });

  it('keeps the plain name for local http development', () => {
    assert.equal(sessionCookieName({ isProduction: false }), 'hati_session');
  });
});
