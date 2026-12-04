import "server-only";
import { cache } from "react";
import { redirect } from "next/navigation";
import { createAuthDeadline } from "./deadline";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { createReadOnlyClient } from "@/lib/supabase/server";
import { usernameForUser } from "./usernames";
import { isInvalidSession, providerError, unauthenticated } from "./errors";
import { loginPath, setupPasswordPath } from "./paths";

/** Provider-verified identity. Guards return this without any username lookup. */
export type AuthIdentity = { id: string; email: string | null; emailVerified: boolean };
export type AuthUser = AuthIdentity & { username: string | null };

export function safeUser(user: User): AuthIdentity {
  return { id: user.id, email: user.email ?? null, emailVerified: Boolean(user.email_confirmed_at) };
}

/**
 * Returns false for OAuth-only accounts (e.g. Google sign-in) that have never configured an
 * email/password login. Defaults to true when provider metadata is absent (minimal test fixtures).
 */
export function userHasPassword(user: User): boolean {
  if (user.user_metadata?.password_configured === true) return true;
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && providers.length > 0) {
    return providers.includes("email");
  }
  if (Array.isArray(user.identities) && user.identities.length > 0) {
    return user.identities.some((identity) => identity.provider === "email");
  }
  const primary = user.app_metadata?.provider;
  if (typeof primary === "string" && primary.length > 0) {
    return primary === "email";
  }
  return true;
}

/**
 * Verify the session with the provider and return the raw Supabase User.
 * Returns null when signed out; throws on outages.
 */
export async function getRawUser(client: SupabaseClient, accessToken?: string): Promise<User | null> {
  const { data, error } = await (accessToken ? client.auth.getUser(accessToken) : client.auth.getUser());
  if (error) {
    if (isInvalidSession(error)) return null;
    throw providerError(error);
  }
  return data.user ?? null;
}

/**
 * Verify the session with the provider. Returns null when signed out; throws on outages.
 * Pass `accessToken` to verify a bearer token instead of the client's cookie session.
 */
export async function getIdentity(client: SupabaseClient, accessToken?: string): Promise<AuthIdentity | null> {
  const user = await getRawUser(client, accessToken);
  return user ? safeUser(user) : null;
}

// React cache deduplicates only within this render/request, never across users.
const getPageRawUser = cache(async (): Promise<User | null> => {
  const deadline = createAuthDeadline();
  const client = await createReadOnlyClient(deadline.signal);
  return deadline.execute(() => getRawUser(client));
});

const getPageIdentity = cache(async (): Promise<AuthIdentity | null> => {
  const user = await getPageRawUser();
  return user ? safeUser(user) : null;
});

/** True when the current page visitor is signed in with a password-enabled account (or signed out). */
export async function pageUserHasPassword(): Promise<boolean> {
  const user = await getPageRawUser();
  return user ? userHasPassword(user) : true;
}

/** Route Handlers pass their client; Server Components omit it and use the page request's cookies. */
function identityFor(client?: SupabaseClient): Promise<AuthIdentity | null> {
  return client ? getIdentity(client) : getPageIdentity();
}

/** Full safe user including the display username. */
export async function getCurrentUser(client?: SupabaseClient): Promise<AuthUser | null> {
  const identity = await identityFor(client);
  return identity && withUsername(identity);
}

/**
 * Use inside every protected backend operation. Always derive ownership from the returned ID.
 * Skips the username lookup so protected operations do not depend on the username registry.
 */
export async function requireUser(client?: SupabaseClient): Promise<AuthIdentity> {
  const identity = await identityFor(client);
  if (!identity) throw unauthenticated();
  return identity;
}

/**
 * Page adapter: unauthenticated visitors navigate to the frontend-owned login page.
 * OAuth-only users without a password are sent to /setup-password unless `allowWithoutPassword` is set.
 * Pass the current path as `returnTo` to send it as a validated `next` parameter.
 */
export async function requirePageUser(
  returnTo?: string,
  options?: { allowWithoutPassword?: boolean },
): Promise<AuthIdentity> {
  const rawUser = await getPageRawUser();
  if (!rawUser) redirect(loginPath({ next: returnTo }));
  if (!options?.allowWithoutPassword && !userHasPassword(rawUser)) {
    redirect(setupPasswordPath(returnTo));
  }
  return safeUser(rawUser);
}

/** Username is presentation/login identity, never a role or resource ownership key. */
async function withUsername(identity: AuthIdentity): Promise<AuthUser> {
  return { ...identity, username: await usernameForUser(identity.id) };
}

export async function authUser(user: User): Promise<AuthUser> {
  return withUsername(safeUser(user));
}
