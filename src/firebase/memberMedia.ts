import { auth } from "./firebaseConfig";
import { mediaServiceUrl } from "./cloudinary";

export type MemberFileKind = "profile" | "identity";

type FilePolicy = {
  kind: "photo" | "identity";
  scope: string;
  types: string[];
  maxBytes: number;
  label: string;
};

const policy: Record<MemberFileKind, FilePolicy> = {
  profile: {
    kind: "photo",
    scope: "member_photo",
    types: ["image/jpeg", "image/png", "image/webp"],
    maxBytes: 5 * 1024 * 1024,
    label: "photo",
  },
  identity: {
    kind: "identity",
    scope: "member_identity",
    types: ["image/jpeg", "image/png", "image/webp"],
    maxBytes: 10 * 1024 * 1024,
    label: "document",
  },
};

export function memberFileError(error: unknown) {
  return error instanceof Error
    ? error.message
    : "ASBESOC: The file could not be handled. Please try again.";
}

export function isMemberFilePath(
  path: string,
  uid: string,
  kind: MemberFileKind,
) {
  const rule = policy[kind];
  return path === `media/${rule.scope}/${uid}/${rule.kind}`;
}

async function memberRequest(path: string, init?: RequestInit) {
  const base = mediaServiceUrl();
  const user = auth.currentUser;
  if (!user) throw new Error("ASBESOC: Sign in to continue.");
  const response = await fetch(base + path, {
    ...init,
    headers: {
      ...init?.headers,
      Authorization: `Bearer ${await user.getIdToken()}`,
    },
  });
  if (!response.ok) {
    const details = (await response.json().catch(() => null)) as {
      error?: string;
    } | null;
    throw new Error(
      details?.error ||
        "ASBESOC: The media service could not complete this action.",
    );
  }
  return response;
}

export async function uploadMemberFile(kind: MemberFileKind, file: File) {
  const user = auth.currentUser;
  if (!user) throw new Error("ASBESOC: Sign in to upload a file.");
  if (!user.emailVerified)
    throw new Error("ASBESOC: Verify your email before uploading a file.");

  const rule = policy[kind];

  if (!rule.types.includes(file.type))
    throw new Error(
      `ASBESOC: That file type is not accepted for this ${rule.label}.`,
    );
  if (file.size <= 0 || file.size > rule.maxBytes)
    throw new Error(
      `ASBESOC: Your ${rule.label} must be ${rule.maxBytes / (1024 * 1024)} MB or smaller.`,
    );

  const response = await memberRequest("/sign-member-upload", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ kind: rule.kind }),
  });
  const signed = (await response.json()) as {
    path: string;
    endpoint: string;
    params: Record<string, string | number | boolean>;
  };

  if (
    !/^https:\/\/api\.cloudinary\.com\/v1_1\/[a-zA-Z0-9_-]+\/image\/upload$/.test(
      signed.endpoint,
    ) ||
    !isMemberFilePath(signed.path, user.uid, kind)
  )
    throw new Error("ASBESOC: The upload could not be authorized.");

  const form = new FormData();
  for (const [key, value] of Object.entries(signed.params))
    form.append(key, String(value));
  form.append("file", file);

  const upload = await fetch(signed.endpoint, { method: "POST", body: form });
  const result = (await upload.json().catch(() => null)) as {
    public_id?: string;
    type?: string;
    error?: { message?: string };
  } | null;

  if (!upload.ok)
    throw new Error(
      result?.error?.message ||
        "ASBESOC: The upload failed. Please try again.",
    );
  if (
    result?.public_id !== String(signed.params.public_id) ||
    result?.type !== String(signed.params.type)
  )
    throw new Error("ASBESOC: The uploaded file could not be verified.");

  return signed.path;
}

export async function memberFileUrl(path: string) {
  const user = auth.currentUser;
  if (!user) throw new Error("ASBESOC: Sign in to view this file.");
  if (!path || path.length > 200)
    throw new Error("ASBESOC: Invalid file reference.");
  const response = await memberRequest(
    `/member-file?path=${encodeURIComponent(path)}`,
  );
  return URL.createObjectURL(await response.blob());
}
