import "dotenv/config";
import Fastify from "fastify";
import cors from "@fastify/cors";
import multipart from "@fastify/multipart";
import path from "node:path";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";

import { initializeApp, cert } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  HeadBucketCommand
} from "@aws-sdk/client-s3";

import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

const app = Fastify({ logger: true });

const credentialPath = process.env.GOOGLE_APPLICATION_CREDENTIALS;
if (!credentialPath) throw new Error("Firebase credentials path is missing.");

const serviceAccount = JSON.parse(
  readFileSync(path.resolve(credentialPath), "utf8")
);

const firebaseApp = initializeApp({
  credential: cert(serviceAccount),
  projectId: process.env.FIREBASE_PROJECT_ID || "asbesoc-nigeria"
});

const firebaseAuth = getAuth(firebaseApp);
if (!process.env.ADMIN_UID) {
  throw new Error("ADMIN_UID must be configured to protect administrator storage actions.");
}

const buckets = {
  profile: "member-photos",
  identity: "identity-documents",
  feed: "feed-media",
  certificates: "membership-certificates",
  applications: "application-attachments",
  support: "support-attachments"
};

const allowed = {
  profile: ["image/jpeg", "image/png", "image/webp"],
  identity: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  feed: ["image/jpeg", "image/png", "image/webp", "video/mp4", "video/webm"],
  certificates: ["application/pdf"],
  applications: ["image/jpeg", "image/png", "image/webp", "application/pdf"],
  support: ["image/jpeg", "image/png", "image/webp", "application/pdf"]
};

const maxSize = {
  profile: 5 * 1024 * 1024,
  identity: 10 * 1024 * 1024,
  feed: 25 * 1024 * 1024,
  certificates: 10 * 1024 * 1024,
  applications: 10 * 1024 * 1024,
  support: 10 * 1024 * 1024
};

const extensions = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "video/mp4": ".mp4",
  "video/webm": ".webm"
};

const s3 = new S3Client({
  region: process.env.AWS_REGION,
  endpoint: process.env.AWS_ENDPOINT_URL_S3,
  forcePathStyle: true,
  requestChecksumCalculation: "WHEN_REQUIRED",
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY
  }
});

await app.register(cors, {
  origin: process.env.FRONTEND_URL || "http://localhost:5173"
});

await app.register(multipart, {
  limits: { files: 1, fileSize: 25 * 1024 * 1024 }
});

function isAdmin(user) {
  const configuredAdminUid = process.env.ADMIN_UID;
  return Boolean(configuredAdminUid && user?.uid === configuredAdminUid);
}

function validFileSignature(buffer, mime) {
  if (mime === "image/jpeg") {
    return buffer.length >= 3 &&
      buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }

  if (mime === "image/png") {
    return buffer.length >= 8 &&
      buffer.subarray(0, 8).equals(
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
      );
  }

  if (mime === "image/webp") {
    return buffer.length >= 12 &&
      buffer.toString("ascii", 0, 4) === "RIFF" &&
      buffer.toString("ascii", 8, 12) === "WEBP";
  }

  if (mime === "application/pdf") {
    return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  }

  if (mime === "video/webm") {
    return buffer.length >= 4 &&
      buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]));
  }

  if (mime === "video/mp4") {
    return buffer.length >= 12 &&
      buffer.toString("ascii", 4, 8) === "ftyp";
  }

  return false;
}

async function auth(req, reply) {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";

    if (!token) throw new Error("Missing token");

    req.user = await firebaseAuth.verifyIdToken(token);
  } catch {
    return reply.code(401).send({ error: "Authentication required" });
  }
}

app.get("/health", async () => ({
  status: "online",
  service: "ASBESOC Storage API"
}));

app.get("/api/storage/health", { preHandler: auth }, async (req, reply) => {
  try {
    const results = {};

    for (const [type, bucket] of Object.entries(buckets)) {
      await s3.send(new HeadBucketCommand({ Bucket: bucket }));
      results[type] = "connected";
    }

    return { status: "connected", buckets: results };
  } catch (error) {
    req.log.error(error);
    return reply.code(503).send({ error: "Storage unavailable" });
  }
});

app.post("/api/storage/upload", { preHandler: auth }, async (req, reply) => {
  try {
    const type = req.query.type;

    if (!Object.hasOwn(allowed, type)) {
      return reply.code(400).send({ error: "Invalid upload category" });
    }

    const admin = isAdmin(req.user);

    if (type === "certificates" && !admin) {
      return reply.code(403).send({ error: "Administrator access required" });
    }

    const targetUid = admin && typeof req.query.ownerUid === "string"
      ? req.query.ownerUid.trim()
      : req.user.uid;

    if (!targetUid || targetUid.length > 128 || targetUid.includes("/")) {
      return reply.code(400).send({ error: "Invalid file owner" });
    }

    if (!admin && req.query.ownerUid) {
      return reply.code(403).send({ error: "Cannot upload for another member" });
    }

    const file = await req.file();

    if (!file) {
      return reply.code(400).send({ error: "Select a file" });
    }

    if (!allowed[type].includes(file.mimetype)) {
      return reply.code(415).send({ error: "File type not supported" });
    }

    const buffer = await file.toBuffer();

    if (file.file.truncated || buffer.length > maxSize[type]) {
      return reply.code(413).send({ error: "File too large" });
    }

    if (!validFileSignature(buffer, file.mimetype)) {
      return reply.code(415).send({ error: "File content does not match its file type" });
    }

    const key = `${targetUid}/${randomUUID()}${extensions[file.mimetype]}`;

    await s3.send(new PutObjectCommand({
      Bucket: buckets[type],
      Key: key,
      Body: buffer,
      ContentLength: buffer.length,
      ContentType: file.mimetype,
      Metadata: {
        owner: targetUid,
        category: type,
        uploadedby: req.user.uid
      }
    }));

    return reply.code(201).send({
      success: true,
      category: type,
      key,
      ownerUid: targetUid
    });
  } catch (error) {
    req.log.error(error);
    return reply.code(500).send({ error: "Upload failed" });
  }
});

app.get("/api/storage/download", { preHandler: auth }, async (req, reply) => {
  try {
    const { type, key } = req.query;

    if (
      !Object.hasOwn(buckets, type) ||
      typeof key !== "string" ||
      key.length > 300 ||
      key.includes("..") ||
      key.includes("\\") ||
      key.startsWith("/")
    ) {
      return reply.code(400).send({ error: "Invalid file reference" });
    }

    const object = await s3.send(new HeadObjectCommand({
      Bucket: buckets[type],
      Key: key
    }));

    const owner = object.Metadata?.owner;

    if (!owner) {
      return reply.code(403).send({ error: "File ownership could not be verified" });
    }

    if (key.split("/")[0] !== owner) {
      return reply.code(403).send({ error: "Invalid file ownership" });
    }

    if (owner !== req.user.uid && !isAdmin(req.user)) {
      return reply.code(403).send({ error: "Access denied" });
    }

    const url = await getSignedUrl(
      s3,
      new GetObjectCommand({
        Bucket: buckets[type],
        Key: key
      }),
      { expiresIn: 3600 }
    );

    return { success: true, url, expiresIn: 3600 };
  } catch (error) {
    if (error.name === "NotFound" || error.$metadata?.httpStatusCode === 404) {
      return reply.code(404).send({ error: "File not found" });
    }

    req.log.error(error);
    return reply.code(500).send({ error: "Download failed" });
  }
});

const port = Number(process.env.PORT || 4000);
await app.listen({ port, host: "0.0.0.0" });

console.log(`ASBESOC Storage API running on port ${port}`);
