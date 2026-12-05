import { createRemoteJWKSet, customFetch, decodeJwt, decodeProtectedHeader, errors, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { Env } from './env';
import { isDemoProject } from './env';
import { HttpError } from './errors';

// Firebase ID token verification (PLAN.md §7.3): RS256 signature against Google's securetoken
// JWKS, aud = project id, iss = securetoken.google.com/<project>, exp/iat/auth_time, a uid (sub),
// and a verified email.

const JWKS_URL = 'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';
const CLOCK_SKEW_SEC = 30;

export interface Caller {
  uid: string;
  token: string;
}

// One key set per isolate: jose caches the keys (and refetches on an unknown kid, rate-limited).
let remoteJwks: JWTVerifyGetKey | null = null;
export function googleJwks(fetchFn: typeof fetch): JWTVerifyGetKey {
  remoteJwks ??= createRemoteJWKSet(new URL(JWKS_URL), {
    cacheMaxAge: 6 * 60 * 60 * 1000,
    cooldownDuration: 30_000,
    [customFetch]: (url, options) => fetchFn(url, options as RequestInit),
  });
  return remoteJwks;
}

const unauthenticated = (why: string) => new HttpError(401, 'unauthenticated', why);

export function bearerToken(header: string | undefined): string {
  const m = /^Bearer ([A-Za-z0-9_\-.=]{20,4096})$/.exec(header ?? '');
  if (!m?.[1]) throw unauthenticated('Missing or malformed bearer token');
  return m[1];
}

function checkClaims(p: JWTPayload, env: Env, nowSec: number): string {
  const project = env.FIREBASE_PROJECT_ID;
  if (p.iss !== `https://securetoken.google.com/${project}`) throw unauthenticated('Wrong issuer');
  if (p.aud !== project) throw unauthenticated('Wrong audience');
  if (typeof p.exp !== 'number' || p.exp <= nowSec - CLOCK_SKEW_SEC) throw unauthenticated('Token expired');
  if (typeof p.iat !== 'number' || p.iat > nowSec + CLOCK_SKEW_SEC) throw unauthenticated('Token issued in the future');
  const authTime = (p as { auth_time?: unknown }).auth_time;
  if (typeof authTime !== 'number' || authTime > nowSec + CLOCK_SKEW_SEC) throw unauthenticated('Bad auth_time');
  if (typeof p.sub !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(p.sub)) throw unauthenticated('Bad subject');
  if ((p as { email_verified?: unknown }).email_verified !== true) throw new HttpError(403, 'email_unverified', 'Email address is not verified');
  return p.sub;
}

export async function verifyCaller(
  authorization: string | undefined,
  env: Env,
  deps: { fetch: typeof fetch; now: () => number; jwks?: JWTVerifyGetKey },
): Promise<Caller> {
  const token = bearerToken(authorization);
  const nowSec = Math.floor(deps.now() / 1000);

  // The Auth emulator signs nothing (alg "none"). Accepted only for demo- projects, which never
  // reach real Firebase, and only when explicitly switched on.
  if (isDemoProject(env) && env.AUTH_EMULATOR === 'true') {
    try {
      if (decodeProtectedHeader(token).alg === 'none') return { uid: checkClaims(decodeJwt(token), env, nowSec), token };
    } catch (e) {
      if (e instanceof HttpError) throw e;
      throw unauthenticated('Malformed token');
    }
  }

  try {
    const { payload } = await jwtVerify(token, deps.jwks ?? googleJwks(deps.fetch), {
      algorithms: ['RS256'],
      issuer: `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`,
      audience: env.FIREBASE_PROJECT_ID,
      currentDate: new Date(deps.now()),
      clockTolerance: CLOCK_SKEW_SEC,
    });
    return { uid: checkClaims(payload, env, nowSec), token };
  } catch (e) {
    if (e instanceof HttpError) throw e;
    if (e instanceof errors.JOSEError) throw unauthenticated('Invalid token');
    throw new HttpError(502, 'upstream', 'Could not load signing keys');
  }
}
