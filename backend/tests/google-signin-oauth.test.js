import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { MongoMemoryServer } from 'mongodb-memory-server';

process.env.NODE_ENV = 'test';
process.env.GOOGLE_CLIENT_ID = 'test-google-client-id.apps.googleusercontent.com';
process.env.GOOGLE_CLIENT_SECRET = 'test-google-client-secret';
process.env.GOOGLE_REDIRECT_URI = 'http://localhost:5000/api/v1/integrations/google-drive/callback';

const { connectDatabase, disconnectDatabase } = await import('../src/database/connect.js');
const { createApp } = await import('../src/app.js');
const { OAuthExchange, SystemSetting, User } = await import('../src/database/models/index.js');
const {
  setGoogleSignInOAuthTestHandlers,
  setGoogleSignInTestVerifier,
} = await import('../src/modules/auth/auth.service.js');
const { setGoogleDriveTestHandlers } = await import('../src/services/googleDriveService.js');

let mongod;
let app;

describe('Google Sign-In Server-Side OAuth Code Flow', () => {
  before(async () => {
    mongod = await MongoMemoryServer.create();
    await connectDatabase(mongod.getUri());
    app = createApp();
  });

  after(async () => {
    setGoogleSignInOAuthTestHandlers(null);
    setGoogleSignInTestVerifier(null);
    setGoogleDriveTestHandlers(null);
    await disconnectDatabase();
    if (mongod) await mongod.stop();
  });

  it('generates Google OAuth Sign-In URL reusing shared Drive redirect URI with identity-only scopes', async () => {
    const res = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({ mode: 'login', redirect: '/dashboard', newsletterOptIn: false });

    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);

    const parsed = new URL(res.body.data.authUrl);
    assert.equal(parsed.origin, 'https://accounts.google.com');
    assert.equal(
      parsed.searchParams.get('client_id'),
      'test-google-client-id.apps.googleusercontent.com'
    );
    assert.equal(
      parsed.searchParams.get('redirect_uri'),
      'http://localhost:5000/api/v1/integrations/google-drive/callback'
    );
    const scope = parsed.searchParams.get('scope') || '';
    assert.match(scope, /openid/);
    assert.match(scope, /email/);
    assert.match(scope, /profile/);
    assert.doesNotMatch(scope, /drive/);
  });

  it('handles login OAuth callback on shared callback route -> consent -> returning user single-use exchange', async () => {
    setGoogleSignInOAuthTestHandlers({
      exchangeCode: async (code) => {
        assert.equal(code, 'mock-oauth-code-new');
        return {
          payload: {
            sub: 'google-sub-alice-001',
            email: 'alice.google@example.com',
            name: 'Alice Google',
            picture: 'https://example.com/alice.png',
            email_verified: true,
          },
        };
      },
    });

    // 1. Start from /login
    const urlRes = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({ mode: 'login', redirect: '/meetings/abc-defg-hij' });
    assert.equal(urlRes.status, 200);
    const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');
    assert.ok(state);

    // 2. Callback hits shared /api/v1/integrations/google-drive/callback
    const cbRes = await request(app)
      .get('/api/v1/integrations/google-drive/callback')
      .query({ code: 'mock-oauth-code-new', state });
    assert.equal(cbRes.status, 302);

    const loc = new URL(cbRes.headers.location);
    assert.equal(loc.origin, 'http://localhost:5173');
    assert.equal(loc.pathname, '/login');
    assert.equal(loc.searchParams.get('redirect'), '/meetings/abc-defg-hij');
    const oauthCode = loc.searchParams.get('google_oauth_code');
    assert.ok(oauthCode && oauthCode.length >= 16);

    // 3. Frontend exchanges single-use code -> receives requiresConsent
    const ex1 = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: oauthCode });
    assert.equal(ex1.status, 200);
    assert.equal(ex1.body.data.requiresConsent, true);
    assert.equal(ex1.body.data.email, 'alice.google@example.com');
    assert.ok(ex1.body.data.signupToken);

    // Code must be single-use
    const replay = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: oauthCode });
    assert.equal(replay.status, 401);
    assert.equal(replay.body.error?.code, 'OAUTH_CODE_EXPIRED');

    // 4. Complete consent signup
    const signupRes = await request(app).post('/api/v1/auth/google').send({
      signupToken: ex1.body.data.signupToken,
      acceptedTerms: true,
      acknowledgedPrivacy: true,
    });
    assert.equal(signupRes.status, 200);
    assert.equal(signupRes.body.data.user.email, 'alice.google@example.com');
    assert.ok(signupRes.body.data.accessToken);

    // 5. Subsequent OAuth sign-in via /api/v1/auth/google/callback logs right in
    const urlRes2 = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({ mode: 'login' });
    const state2 = new URL(urlRes2.body.data.authUrl).searchParams.get('state');

    const cbRes2 = await request(app)
      .get('/api/v1/auth/google/callback')
      .query({ code: 'mock-oauth-code-new', state: state2 });
    assert.equal(cbRes2.status, 302);
    const oauthCode2 = new URL(cbRes2.headers.location).searchParams.get('google_oauth_code');

    const ex2 = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: oauthCode2 });
    assert.equal(ex2.status, 200);
    assert.equal(ex2.body.data.user.email, 'alice.google@example.com');
    assert.ok(ex2.body.data.accessToken);
    assert.ok(ex2.body.data.refreshToken);
    assert.equal(await OAuthExchange.countDocuments(), 0);
  });

  it('registers directly when Legal checkboxes were accepted on /register before redirect', async () => {
    setGoogleSignInOAuthTestHandlers({
      exchangeCode: async () => ({
        payload: {
          sub: 'google-sub-bob-002',
          email: 'bob.google@example.com',
          name: 'Bob Google',
          email_verified: true,
        },
      }),
    });

    const urlRes = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({
        mode: 'register',
        acceptedTerms: true,
        acknowledgedPrivacy: true,
      });
    assert.equal(urlRes.status, 200);
    const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');

    const cbRes = await request(app)
      .get('/api/v1/integrations/google-drive/callback')
      .query({ code: 'mock-reg-code', state });
    assert.equal(cbRes.status, 302);

    const loc = new URL(cbRes.headers.location);
    assert.equal(loc.pathname, '/register');
    const oauthCode = loc.searchParams.get('google_oauth_code');

    const exRes = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: oauthCode });
    assert.equal(exRes.status, 200);
    assert.equal(exRes.body.data.user.email, 'bob.google@example.com');
    assert.ok(exRes.body.data.accessToken);

    const dbUser = await User.findOne({ email: 'bob.google@example.com' });
    assert.equal(dbUser?.authProviders?.google?.sub, 'google-sub-bob-002');
  });

  it('returns clean error on OAuth cancellation and still allows Google Drive callback unchanged', async () => {
    const urlRes = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({ mode: 'login' });
    const state = new URL(urlRes.body.data.authUrl).searchParams.get('state');

    const cancelRes = await request(app)
      .get('/api/v1/integrations/google-drive/callback')
      .query({ error: 'access_denied', state });
    assert.equal(cancelRes.status, 302);
    const cancelCode = new URL(cancelRes.headers.location).searchParams.get('google_oauth_code');

    const exErr = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: cancelCode });
    assert.equal(exErr.status, 400);
    assert.equal(exErr.body.error?.code, 'GOOGLE_OAUTH_CANCELLED');

    // Verify normal Google Drive callback still routes to Drive connection flow
    const alice = await User.findOne({ email: 'alice.google@example.com' });
    setGoogleDriveTestHandlers({
      exchangeCode: async () => ({
        tokens: { access_token: 'atk', refresh_token: 'rtk', expiry_date: Date.now() + 3600000 },
        email: 'alice.drive@gmail.com',
        googleSub: 'drive-sub-1',
      }),
    });

    const loginRes = await request(app).post('/api/v1/auth/google/url');
    assert.equal(loginRes.status, 200);

    const { buildGoogleDriveAuthUrl } = await import('../src/services/googleDriveService.js');
    const driveUrl = buildGoogleDriveAuthUrl({ userId: alice._id, returnTo: '/settings?tab=recording' });
    const driveState = new URL(driveUrl).searchParams.get('state');

    const driveCb = await request(app)
      .get('/api/v1/integrations/google-drive/callback')
      .query({ code: 'drive-code-123', state: driveState });
    assert.equal(driveCb.status, 302);
    assert.match(driveCb.headers.location, /drive=connected/);
  });

  it('falls back to server GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET when SystemSetting has a stale googleClientId', async () => {
    await SystemSetting.findOneAndUpdate(
      { key: 'auth' },
      {
        $set: {
          value: {
            googleSignInEnabled: true,
            googleClientId: 'stale-old-client-id.apps.googleusercontent.com',
          },
        },
      },
      { upsert: true }
    );

    const res = await request(app)
      .post('/api/v1/auth/google/url')
      .set('Origin', 'http://localhost:5173')
      .send({ mode: 'login' });

    assert.equal(res.status, 200);
    const parsed = new URL(res.body.data.authUrl);
    assert.equal(
      parsed.searchParams.get('client_id'),
      'test-google-client-id.apps.googleusercontent.com'
    );
    assert.equal(
      parsed.searchParams.get('redirect_uri'),
      'http://localhost:5000/api/v1/integrations/google-drive/callback'
    );

    const state = parsed.searchParams.get('state');
    setGoogleSignInOAuthTestHandlers({
      exchangeCode: async () => ({ idToken: 'mock-id-token-stale-setting-check' }),
    });
    setGoogleSignInTestVerifier(async (_token, expectedAud) => {
      assert.equal(expectedAud, 'test-google-client-id.apps.googleusercontent.com');
      return {
        sub: 'google-sub-stale-003',
        email: 'stale.fallback@example.com',
        name: 'Stale Fallback',
        email_verified: true,
      };
    });

    const cbRes = await request(app)
      .get('/api/v1/integrations/google-drive/callback')
      .query({ code: 'mock-code-stale', state });
    assert.equal(cbRes.status, 302);
    const exCode = new URL(cbRes.headers.location).searchParams.get('google_oauth_code');
    const exRes = await request(app)
      .post('/api/v1/auth/google/exchange')
      .send({ code: exCode });
    assert.equal(exRes.status, 200);
    assert.equal(exRes.body.data.requiresConsent, true);
    assert.equal(exRes.body.data.email, 'stale.fallback@example.com');

    await SystemSetting.deleteOne({ key: 'auth' });
  });
});
