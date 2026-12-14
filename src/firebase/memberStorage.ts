import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import { auth } from "./firebaseConfig";
import storage from "./firebaseStorage";

export type MemberFileKind = "profile" | "identity";

type FilePolicy = {
  folder: string;
  types: string[];
  maxBytes: number;
  label: string;
};

const policy: Record<MemberFileKind, FilePolicy> = {
  profile: {
    folder: "profiles",
    types: ["image/jpeg", "image/png", "image/webp"],
    maxBytes: 5 * 1024 * 1024,
    label: "photo",
  },
  identity: {
    folder: "identity",
    types: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
    maxBytes: 10 * 1024 * 1024,
    label: "document",
  },
};

const extensions: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
};

export function memberFileError(error: unknown) {
  const code = (error as { code?: string })?.code;

  if (code === "storage/unauthorized" || code === "permission-denied")
    return "ASBESOC: Your account cannot upload this file. Verify your email address and try again.";
  if (code === "storage/bucket-not-found" || code === "storage/project-not-found")
    return "ASBESOC: File storage is not enabled for this project yet.";
  if (code === "storage/quota-exceeded")
    return "ASBESOC: The storage quota is full. Please try again later.";
  if (code === "storage/retry-limit-exceeded" || code === "storage/canceled")
    return "ASBESOC: The upload was interrupted. Please try again.";
  if (code === "storage/object-not-found")
    return "ASBESOC: This file is no longer available.";

  return error instanceof Error
    ? error.message
    : "ASBESOC: The upload failed. Please try again.";
}

export function isMemberFilePath(
  path: string,
  uid: string,
  kind: MemberFileKind,
) {
  if (!path || path.length > 300 || path.includes("..") || path.startsWith("/"))
    return false;
  return path.startsWith(`${policy[kind].folder}/${uid}/`);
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

  const path = `${rule.folder}/${user.uid}/${Date.now()}.${extensions[file.type]}`;
  await uploadBytes(ref(storage, path), file, { contentType: file.type });
  return path;
}

export async function memberFileUrl(path: string) {
  const user = auth.currentUser;
  if (!user) throw new Error("ASBESOC: Sign in to view this file.");
  if (!path || path.length > 300 || path.includes("..") || path.startsWith("/"))
    throw new Error("ASBESOC: Invalid file reference.");
  return getDownloadURL(ref(storage, path));
}
