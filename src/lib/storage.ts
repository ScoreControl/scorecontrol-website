import "server-only";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getAuthConfig, getSecretKey } from "@/lib/auth/config";
import { apiError } from "@/lib/api/errors";

/**
 * Score file bytes in the private `blobs` bucket (supabase/migrations/20261105000000_blobs_bucket.sql),
 * one object per blob at `{projectId}/{sha256}`. Uses the secret key, so callers must check the
 * project role first; the bucket has no policies for anon or signed-in clients.
 */
export const BLOBS_BUCKET = "blobs";
export const blobPath = (projectId: string, sha256: string) => `${projectId}/${sha256}`;

let cached: { url: string; key: string; client: SupabaseClient } | undefined;
function storageClient(): SupabaseClient {
  const { url } = getAuthConfig();
  const key = getSecretKey();
  if (cached?.url !== url || cached.key !== key) {
    cached = { url, key, client: createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      global: { fetch: (input, init) => fetch(input, { ...init, cache: "no-store" }) },
    }) };
  }
  return cached.client;
}

const unavailable = () => apiError("SERVICE_UNAVAILABLE", "File storage is unavailable. Try again shortly.");

export async function downloadBlob(storagePath: string): Promise<Uint8Array> {
  const { data, error } = await storageClient().storage.from(BLOBS_BUCKET).download(storagePath);
  if (error || !data) throw unavailable();
  return new Uint8Array(await data.arrayBuffer());
}

/** Idempotent: blobs are content-addressed, so an existing object already holds these bytes. */
export async function uploadBlob(storagePath: string, bytes: Uint8Array, contentType: string): Promise<void> {
  const { error } = await storageClient().storage.from(BLOBS_BUCKET).upload(storagePath, bytes, { contentType, upsert: false });
  if (error && !/exists|duplicate/i.test(error.message)) throw unavailable();
}

/** How long the engine's download and upload links stay valid. The engine finishes well within this. */
const LINK_SECONDS = 5 * 60;

/** A short-lived download link, for the engine functions (they never get Storage keys). */
export async function signedDownloadUrl(storagePath: string): Promise<string> {
  const { data, error } = await storageClient().storage.from(BLOBS_BUCKET).createSignedUrl(storagePath, LINK_SECONDS);
  if (error || !data?.signedUrl) throw unavailable();
  return data.signedUrl;
}

/** A one-time upload link for `storagePath`, for the engine's merged file. */
export async function signedUploadUrl(storagePath: string): Promise<string> {
  const { data, error } = await storageClient().storage.from(BLOBS_BUCKET).createSignedUploadUrl(storagePath);
  if (error || !data?.signedUrl) throw unavailable();
  return data.signedUrl;
}

/**
 * Moves an object to its content-addressed path. If the destination already exists it holds the same
 * bytes, so the source is just removed.
 */
export async function moveBlob(from: string, to: string): Promise<void> {
  const bucket = storageClient().storage.from(BLOBS_BUCKET);
  const { error } = await bucket.move(from, to);
  if (!error) return;
  if (!/exists|duplicate/i.test(error.message)) throw unavailable();
  await bucket.remove([from]);
}

/**
 * Removes every object under `{projectId}/` after the project's rows are deleted. Best effort:
 * leftover objects are unreachable (no rows point at them) and only cost storage.
 */
export async function deleteProjectBlobs(projectId: string): Promise<void> {
  const bucket = storageClient().storage.from(BLOBS_BUCKET);
  for (let round = 0; round < 1000; round++) {
    const { data, error } = await bucket.list(projectId, { limit: 100 });
    if (error || !data?.length) return;
    const { error: removeError } = await bucket.remove(data.map((object) => `${projectId}/${object.name}`));
    if (removeError) return;
  }
}
