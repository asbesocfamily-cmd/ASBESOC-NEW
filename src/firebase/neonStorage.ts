import { auth } from "./firebaseConfig";

const apiBase = String(import.meta.env.VITE_STORAGE_API_URL || "").replace(/\/$/, "");

export type NeonStorageType = "profile" | "identity";

async function authorizedFetch(
  path: string,
  init: RequestInit = {},
  timeoutMs = 20000,
) {
  const user = auth.currentUser;
  if (!user) throw new Error("ASBESOC: Sign in to upload or view files.");
  if (!apiBase) throw new Error("ASBESOC: Storage API URL is not configured.");
  const token = await user.getIdToken();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;

  try {
    response = await fetch(`${apiBase}${path}`, {
      ...init,
      signal: controller.signal,
      headers: { ...(init.headers || {}), Authorization: `Bearer ${token}` },
    });
  } catch {
    throw new Error(
      "ASBESOC: The file service could not be reached. Please try again in a moment.",
    );
  } finally {
    clearTimeout(timer);
  }
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(`ASBESOC: ${body.error || "Storage request failed."}`);
  }
  return response;
}

export async function uploadNeonFile(type: NeonStorageType, file: File) {
  const body = new FormData();
  body.append("file", file);
  const response = await authorizedFetch(
    `/api/storage/upload?type=${type}`,
    { method: "POST", body },
    60000,
  );
  const result = await response.json();
  if (!result?.success || typeof result.key !== "string") {
    throw new Error("ASBESOC: Storage did not return a valid file reference.");
  }
  return result.key as string;
}

export async function getNeonFileUrl(type: NeonStorageType, key: string) {
  if (!key || key.length > 300 || key.includes("..") || key.startsWith("/")) {
    throw new Error("ASBESOC: Invalid file reference.");
  }
  const query = new URLSearchParams({ type, key });
  const response = await authorizedFetch(`/api/storage/download?${query.toString()}`);
  const result = await response.json();
  if (typeof result?.url !== "string") throw new Error("ASBESOC: Could not retrieve this file.");
  return result.url as string;
}
