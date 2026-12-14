import { Hono } from "hono";
import type { Context } from "hono";
import {
  deleteCookie,
  getCookie,
  getSignedCookie,
  setCookie,
} from "hono/cookie";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { isoBase64URL } from "@simplewebauthn/server/helpers";
import type { Env, Variables } from "./env";

type AuthContext = Context<{ Bindings: Env; Variables: Variables }>;
type AuthUser = {
  id: string;
  email: string;
  name: string | null;
  picture: string | null;
};
type ChallengeRow = {
  challenge: string;
  user_id: string | null;
  type: "registration" | "authentication";
};
type PasskeyRow = {
  id: string;
  user_id: string;
  credential_id: string;
  public_key: string;
  counter: number;
  transports: string | null;
};

const SESSION_COOKIE = "uikit_auth";
const SESSION_DAYS = 30;
const CHALLENGE_MINUTES = 5;

const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer))
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");

const hashToken = async (value: string) =>
  toHex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));

const randomToken = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return Array.from(bytes)
    .map(value => value.toString(16).padStart(2, "0"))
    .join("");
};

const authOrigin = (c: AuthContext) =>
  c.env.AUTH_ORIGIN ??
  c.env.APP_ORIGIN?.split(",")[0]?.trim() ??
  "http://localhost:5173";

const rpID = (c: AuthContext) =>
  c.env.AUTH_RP_ID ?? new URL(authOrigin(c)).hostname;

const userById = async (env: Env, id: string) =>
  env.DB.prepare("SELECT id, email, name, picture FROM users WHERE id = ?")
    .bind(id)
    .first<AuthUser>();

export const getAuthUser = async (c: AuthContext): Promise<AuthUser | null> => {
  const devUser =
    c.env.ENVIRONMENT === "development" ? c.env.DEV_USER_ID?.trim() : "";
  if (devUser) {
    const email = devUser.includes("@") ? devUser : `${devUser}@local.dev`;
    return upsertUser(c.env, email);
  }
  const token = getCookie(c, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = await hashToken(token);
  try {
    return await c.env.DB.prepare(
      `SELECT u.id, u.email, u.name, u.picture
       FROM sessions s JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
    )
      .bind(tokenHash, Date.now())
      .first<AuthUser>();
  } catch {
    return null;
  }
};

export const setAuthSession = async (c: AuthContext, userId: string) => {
  const token = randomToken();
  const now = Date.now();
  await c.env.DB.prepare(
    "INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(
      await hashToken(token),
      userId,
      now + SESSION_DAYS * 24 * 60 * 60 * 1000,
      now,
    )
    .run();
  setCookie(c, SESSION_COOKIE, token, {
    path: "/",
    httpOnly: true,
    secure: c.env.ENVIRONMENT !== "development",
    sameSite: "Lax",
    maxAge: SESSION_DAYS * 24 * 60 * 60,
  });
};

const clearAuthSession = async (c: AuthContext) => {
  const token = getCookie(c, SESSION_COOKIE);
  if (token) {
    await c.env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?")
      .bind(await hashToken(token))
      .run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
};

export const getAnonymousId = async (c: AuthContext) => {
  if (!c.env.SESSION_SECRET) return null;
  const value = await getSignedCookie(c, c.env.SESSION_SECRET, "uikit_session");
  return value || null;
};

export const upsertUser = async (env: Env, email: string) => {
  const now = Date.now();
  const existing = await env.DB.prepare(
    "SELECT id, email, name, picture FROM users WHERE email = ?",
  )
    .bind(email)
    .first<AuthUser>();
  if (existing) {
    await env.DB.prepare("UPDATE users SET email_verified_at = ? WHERE id = ?")
      .bind(now, existing.id)
      .run();
    return existing;
  }
  const user = {
    id: `usr-${crypto.randomUUID()}`,
    email,
    name: null,
    picture: null,
  };
  await env.DB.prepare(
    "INSERT INTO users (id, email, email_verified_at, created_at) VALUES (?, ?, ?, ?)",
  )
    .bind(user.id, email, now, now)
    .run();
  return user;
};

export const claimAnonymousDocs = async (
  env: Env,
  anonymousId: string,
  userId: string,
) => {
  if (!anonymousId || anonymousId === userId) return;
  const owned = await env.DB.prepare("SELECT id FROM docs WHERE owner_id = ?")
    .bind(anonymousId)
    .all<{ id: string }>();
  const memberships = await env.DB.prepare(
    "SELECT doc_id, role FROM doc_members WHERE user_id = ?",
  )
    .bind(anonymousId)
    .all<{ doc_id: string; role: string }>();
  const roles = new Map(
    (memberships.results ?? []).map(row => [row.doc_id, row.role]),
  );
  const now = Date.now();
  for (const row of owned.results ?? []) roles.set(row.id, "owner");
  for (const [docId, role] of roles) {
    await env.DB.batch([
      env.DB.prepare(
        "INSERT OR IGNORE INTO doc_members (doc_id, user_id, role, created_at) VALUES (?, ?, ?, ?)",
      ).bind(docId, userId, role, now),
      env.DB.prepare(
        "UPDATE docs SET owner_id = ? WHERE id = ? AND owner_id = ?",
      ).bind(userId, docId, anonymousId),
      env.DB.prepare(
        "DELETE FROM doc_members WHERE doc_id = ? AND user_id = ?",
      ).bind(docId, anonymousId),
    ]);
  }
};

const storeChallenge = async (
  env: Env,
  challenge: string,
  userId: string | null,
  type: ChallengeRow["type"],
) => {
  const id = randomToken();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("DELETE FROM auth_challenges WHERE expires_at <= ?").bind(
      now,
    ),
    env.DB.prepare(
      "INSERT INTO auth_challenges (id, challenge, user_id, type, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ).bind(
      id,
      challenge,
      userId,
      type,
      now + CHALLENGE_MINUTES * 60 * 1000,
      now,
    ),
  ]);
  return id;
};

export const takeChallenge = async (
  env: Env,
  id: string,
  type: ChallengeRow["type"],
) => {
  const result = await env.DB.prepare(
    "DELETE FROM auth_challenges WHERE id = ? AND type = ? AND expires_at > ? RETURNING challenge, user_id, type",
  )
    .bind(id, type, Date.now())
    .all<ChallengeRow>();
  return result.results?.[0] ?? null;
};

const parseJsonBody = async <T>(c: AuthContext) =>
  (await c.req.json().catch(() => null)) as T | null;

const passkeyOptions = async (c: AuthContext) => {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const passkeys = await c.env.DB.prepare(
    "SELECT credential_id, transports FROM passkeys WHERE user_id = ?",
  )
    .bind(user.id)
    .all<{ credential_id: string; transports: string | null }>();
  const options = await generateRegistrationOptions({
    rpName: "Board",
    rpID: rpID(c),
    userName: user.email,
    userDisplayName: user.email,
    userID: new TextEncoder().encode(user.id),
    attestationType: "none",
    excludeCredentials: (passkeys.results ?? []).map(passkey => ({
      id: passkey.credential_id,
      transports: passkey.transports
        ? (JSON.parse(passkey.transports) as string[])
        : undefined,
    })),
    authenticatorSelection: {
      residentKey: "required",
      userVerification: "required",
    },
  });
  const challengeId = await storeChallenge(
    c.env,
    options.challenge,
    user.id,
    "registration",
  );
  return c.json({ options, challengeId });
};

const verifyPasskeyRegistration = async (
  c: AuthContext,
  response: RegistrationResponseJSON,
  challenge: string,
) => {
  try {
    const verification = await verifyRegistrationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: authOrigin(c),
      expectedRPID: rpID(c),
      requireUserVerification: true,
    });
    return verification.verified
      ? verification.registrationInfo.credential
      : null;
  } catch {
    return null;
  }
};

const storePasskey = async (
  env: Env,
  userId: string,
  credential: {
    id: string;
    publicKey: Uint8Array;
    counter: number;
    transports?: string[];
  },
) => {
  await env.DB.prepare(
    "INSERT INTO passkeys (id, user_id, credential_id, public_key, counter, transports, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
  )
    .bind(
      crypto.randomUUID(),
      userId,
      credential.id,
      isoBase64URL.fromBuffer(credential.publicKey as Uint8Array<ArrayBuffer>),
      credential.counter,
      JSON.stringify(credential.transports ?? []),
      Date.now(),
    )
    .run();
};

const passkeyRegister = async (c: AuthContext) => {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const body = await parseJsonBody<{
    challengeId?: string;
    response?: RegistrationResponseJSON;
  }>(c);
  if (!body?.challengeId || !body.response) {
    return c.json({ error: "Invalid passkey response" }, 400);
  }
  const challenge = await takeChallenge(
    c.env,
    body.challengeId,
    "registration",
  );
  if (!challenge || challenge.user_id !== user.id) {
    return c.json({ error: "Challenge expired" }, 400);
  }
  const credential = await verifyPasskeyRegistration(
    c,
    body.response,
    challenge.challenge,
  );
  if (!credential) {
    return c.json({ error: "Passkey verification failed" }, 400);
  }
  await storePasskey(c.env, user.id, credential);
  return c.json({ ok: true });
};

const loginOptions = async (c: AuthContext) => {
  const options = await generateAuthenticationOptions({
    rpID: rpID(c),
    userVerification: "required",
  });
  const challengeId = await storeChallenge(
    c.env,
    options.challenge,
    null,
    "authentication",
  );
  return c.json({ options, challengeId });
};
const verifyPasskeyLogin = async (
  c: AuthContext,
  response: AuthenticationResponseJSON,
  challenge: string,
  passkey: PasskeyRow,
) => {
  try {
    const verification = await verifyAuthenticationResponse({
      response,
      expectedChallenge: challenge,
      expectedOrigin: authOrigin(c),
      expectedRPID: rpID(c),
      credential: {
        id: passkey.credential_id,
        publicKey: isoBase64URL.toBuffer(passkey.public_key),
        counter: passkey.counter,
        transports: passkey.transports
          ? (JSON.parse(passkey.transports) as string[])
          : undefined,
      },
      requireUserVerification: true,
    });
    return verification.verified ? verification.authenticationInfo : null;
  } catch {
    return null;
  }
};

const loginVerify = async (c: AuthContext) => {
  const body = await parseJsonBody<{
    challengeId?: string;
    response?: AuthenticationResponseJSON;
  }>(c);
  if (!body?.challengeId || !body.response) {
    return c.json({ error: "Invalid passkey response" }, 400);
  }
  const challenge = await takeChallenge(
    c.env,
    body.challengeId,
    "authentication",
  );
  const passkey = await c.env.DB.prepare(
    "SELECT * FROM passkeys WHERE credential_id = ?",
  )
    .bind(body.response.id)
    .first<PasskeyRow>();
  if (!challenge || !passkey) {
    return c.json({ error: "Passkey not found" }, 400);
  }
  const authentication = await verifyPasskeyLogin(
    c,
    body.response,
    challenge.challenge,
    passkey,
  );
  if (!authentication) {
    return c.json({ error: "Passkey verification failed" }, 400);
  }
  await c.env.DB.prepare(
    "UPDATE passkeys SET counter = ?, last_used_at = ? WHERE id = ?",
  )
    .bind(authentication.newCounter, Date.now(), passkey.id)
    .run();
  const user = await userById(c.env, passkey.user_id);
  if (!user) return c.json({ error: "Account not found" }, 400);
  await setAuthSession(c, user.id);
  return c.json({ ok: true, user: { id: user.id, email: user.email } });
};

const listPasskeys = async (c: AuthContext) => {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  const rows = await c.env.DB.prepare(
    "SELECT id, created_at, last_used_at FROM passkeys WHERE user_id = ? ORDER BY created_at DESC",
  )
    .bind(user.id)
    .all<{ id: string; created_at: number; last_used_at: number | null }>();
  return c.json({
    passkeys: (rows.results ?? []).map(row => ({
      id: row.id,
      createdAt: row.created_at,
      lastUsedAt: row.last_used_at,
    })),
  });
};

const removePasskey = async (c: AuthContext) => {
  const user = await getAuthUser(c);
  if (!user) return c.json({ error: "Unauthorized" }, 401);
  await c.env.DB.prepare("DELETE FROM passkeys WHERE id = ? AND user_id = ?")
    .bind(c.req.param("id"), user.id)
    .run();
  return c.json({ ok: true });
};

const sessionInfo = async (c: AuthContext) => {
  const user = await getAuthUser(c);
  if (!user) return c.json({ user: null, hasPasskey: false });
  const count = await c.env.DB.prepare(
    "SELECT COUNT(*) AS count FROM passkeys WHERE user_id = ?",
  )
    .bind(user.id)
    .first<{ count: number }>();
  return c.json({
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      picture: user.picture,
    },
    hasPasskey: (count?.count ?? 0) > 0,
  });
};

const logout = async (c: AuthContext) => {
  await clearAuthSession(c);
  return c.json({ ok: true });
};

export const authRoutes = new Hono<{
  Bindings: Env;
  Variables: Variables;
}>()
  .get("/session", sessionInfo)
  .get("/passkeys", listPasskeys)
  .delete("/passkeys/:id", removePasskey)
  .post("/logout", logout)
  .post("/passkey/register/options", passkeyOptions)
  .post("/passkey/register/verify", passkeyRegister)
  .post("/passkey/login/options", loginOptions)
  .post("/passkey/login/verify", loginVerify);
