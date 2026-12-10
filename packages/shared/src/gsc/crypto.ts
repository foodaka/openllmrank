// Google refresh tokens at rest: AES-256-GCM with a key from the environment.
//
//   GSC_TOKEN_KEY = base64 of 32 random bytes (openssl rand -base64 32)
//
// Stored form: "v1.<iv>.<tag>.<ciphertext>", each part base64url. The version
// prefix lets us rotate the scheme later. A refresh token is a long-lived
// credential for the customer's Search Console, so it never sits in the
// database in plain text and never reaches the browser.

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const VERSION = "v1";

export function gscTokenKey(env: Record<string, string | undefined> = process.env): Buffer {
  const raw = env.GSC_TOKEN_KEY;
  if (!raw) throw new Error("GSC_TOKEN_KEY is not set (openssl rand -base64 32).");
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new Error("GSC_TOKEN_KEY must be base64 of exactly 32 bytes.");
  return key;
}

export function encryptToken(plain: string, key: Buffer): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ct = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [VERSION, iv.toString("base64url"), tag.toString("base64url"), ct.toString("base64url")].join(".");
}

export function decryptToken(stored: string, key: Buffer): string {
  const [version, iv, tag, ct] = stored.split(".");
  if (version !== VERSION || !iv || !tag || !ct) throw new Error("Unrecognized token format.");
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(ct, "base64url")), decipher.final()]).toString("utf8");
}
