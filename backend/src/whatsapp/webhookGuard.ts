import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";

let warnedMissingSecret = false;

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * Verifies incoming MSG91 webhook requests using either:
 *  1) HMAC-SHA256 signature (`x-msg91-signature`, `x-hub-signature-256`, `x-webhook-signature`)
 *     against `req.rawBody`
 *  2) Direct shared secret header (`x-msg91-webhook-secret`, `x-webhook-secret`)
 *
 * If `MSG91_WEBHOOK_SECRET` is not set in `.env`, verification is skipped cleanly
 * so existing flows are not broken before configuration.
 */
export function verifyMsg91Request(req: Request): { ok: boolean; reason?: string } {
  const secret = (process.env.MSG91_WEBHOOK_SECRET || "").trim();
  if (!secret) {
    if (!warnedMissingSecret) {
      warnedMissingSecret = true;
      console.info("[MSG91 Guard] MSG91_WEBHOOK_SECRET not set — running in permissive mode.");
    }
    return { ok: true };
  }

  // 1. Check HMAC-SHA256 signature headers first
  const rawSig = String(
    req.header("x-msg91-signature") ||
      req.header("x-hub-signature-256") ||
      req.header("x-webhook-signature") ||
      ""
  ).trim();

  if (rawSig) {
    const rawBody = (req as any).rawBody ?? JSON.stringify(req.body ?? {});
    const expectedHex = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    const expectedBase64 = crypto.createHmac("sha256", secret).update(rawBody).digest("base64");
    const cleanedSig = rawSig.replace(/^sha256=/i, "").trim();

    if (
      safeTimingEqual(cleanedSig.toLowerCase(), expectedHex.toLowerCase()) ||
      safeTimingEqual(cleanedSig, expectedBase64)
    ) {
      return { ok: true };
    }
    return { ok: false, reason: "Invalid MSG91 HMAC signature" };
  }

  // 2. Fallback: Direct secret header (for MSG91 Flow Builder nodes)
  const directSecret = String(
    req.header("x-msg91-webhook-secret") || req.header("x-webhook-secret") || ""
  ).trim();

  if (directSecret && safeTimingEqual(directSecret, secret)) {
    return { ok: true };
  }

  return { ok: false, reason: "Missing or invalid MSG91 webhook signature/secret" };
}

/**
 * Express middleware for protecting MSG91-only endpoints.
 */
export function msg91WebhookMiddleware(req: Request, res: Response, next: NextFunction): void {
  const check = verifyMsg91Request(req);
  if (!check.ok) {
    console.warn(`[MSG91 Guard] Blocked unauthorized request to ${req.originalUrl}: ${check.reason}`);
    res.status(401).json({ success: false, message: check.reason || "Unauthorized" });
    return;
  }
  next();
}
