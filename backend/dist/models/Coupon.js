import mongoose, { Schema } from "mongoose";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
const CouponSchema = new Schema({
    code: { type: String, required: true, unique: true, uppercase: true, trim: true },
    discountType: { type: String, enum: ["flat", "percent", "per_session"], default: "flat" },
    discountValue: { type: Number, required: true, min: 1 },
    description: { type: String, default: "" },
    minAmount: { type: Number, default: 0 },
    expiresAt: { type: String, default: "" },
    isActive: { type: Boolean, default: true },
    autoApply: { type: Boolean, default: false },
    usageCount: { type: Number, default: 0 },
}, { timestamps: true, collection: "coupons" });
export const CouponModel = mongoose.models.Coupon || mongoose.model("Coupon", CouponSchema);
function getTodayIST() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}
export async function getActiveCoupons() {
    try {
        if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
            await connectMongoDb();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db)
            return [];
        const today = getTodayIST();
        const docs = await db
            .collection("coupons")
            .find({ isActive: true })
            .sort({ createdAt: -1 })
            .toArray();
        return docs
            .filter((d) => !d.expiresAt || String(d.expiresAt).trim() >= today)
            .map((d) => ({
            _id: d._id,
            code: String(d.code).toUpperCase().trim(),
            discountType: (d.discountType === "percent" || d.discountType === "per_session" ? d.discountType : "flat"),
            discountValue: Number(d.discountValue || 0),
            description: String(d.description || ""),
            minAmount: Number(d.minAmount || 0),
            expiresAt: String(d.expiresAt || ""),
            isActive: d.isActive !== false,
            autoApply: Boolean(d.autoApply),
            usageCount: Number(d.usageCount || 0),
        }));
    }
    catch (err) {
        console.warn("[Coupon] Error loading active coupons:", err?.message);
        return [];
    }
}
export function formatCouponsForWhatsApp(coupons) {
    if (!Array.isArray(coupons) || coupons.length === 0)
        return "";
    return coupons
        .map((c) => {
        const offLabel = c.discountType === "percent"
            ? `${c.discountValue}% OFF`
            : c.discountType === "per_session"
                ? `₹${c.discountValue}/session OFF`
                : `₹${c.discountValue} OFF`;
        return `• *${c.code}* — ${offLabel}${c.description ? ` (${c.description})` : ""}`;
    })
        .join("\n");
}
export async function validateAndApplyCoupon(rawCode, totalAmount, sessionCount = 1) {
    const cleanCode = String(rawCode || "").trim().toUpperCase();
    const baseTotal = Math.max(0, Number(totalAmount || 0));
    if (!cleanCode) {
        return { valid: false, message: "Coupon code is required", discountAmount: 0, finalAmount: baseTotal };
    }
    try {
        if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
            await connectMongoDb();
        }
        const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
        if (!db) {
            return { valid: false, message: "Database not connected", discountAmount: 0, finalAmount: baseTotal };
        }
        const doc = await db.collection("coupons").findOne({ code: cleanCode });
        if (!doc) {
            return { valid: false, message: `Invalid coupon code "${cleanCode}"`, discountAmount: 0, finalAmount: baseTotal };
        }
        if (doc.isActive === false) {
            return { valid: false, message: `Coupon "${cleanCode}" is currently disabled`, discountAmount: 0, finalAmount: baseTotal };
        }
        const today = getTodayIST();
        if (doc.expiresAt && String(doc.expiresAt).trim() < today) {
            return { valid: false, message: `Coupon "${cleanCode}" has expired`, discountAmount: 0, finalAmount: baseTotal };
        }
        const minAmt = Number(doc.minAmount || 0);
        if (minAmt > 0 && baseTotal < minAmt) {
            return {
                valid: false,
                message: `Coupon "${cleanCode}" requires minimum amount ₹${minAmt}`,
                discountAmount: 0,
                finalAmount: baseTotal,
            };
        }
        const dType = doc.discountType === "percent" || doc.discountType === "per_session" ? doc.discountType : "flat";
        const dVal = Number(doc.discountValue || 0);
        const sessions = Math.max(1, Number(sessionCount || 1));
        let discountAmount = dType === "percent"
            ? Math.round((baseTotal * dVal) / 100)
            : dType === "per_session"
                ? dVal * sessions
                : dVal;
        discountAmount = Math.max(0, Math.min(discountAmount, baseTotal));
        const finalAmount = Math.max(0, baseTotal - discountAmount);
        return {
            valid: true,
            message: `Coupon "${cleanCode}" applied (-₹${discountAmount})`,
            discountAmount,
            finalAmount,
            coupon: {
                _id: doc._id,
                code: cleanCode,
                discountType: dType,
                discountValue: dVal,
                description: String(doc.description || ""),
                minAmount: minAmt,
                expiresAt: String(doc.expiresAt || ""),
                isActive: true,
            },
        };
    }
    catch (err) {
        return {
            valid: false,
            message: err?.message || "Failed to validate coupon",
            discountAmount: 0,
            finalAmount: baseTotal,
        };
    }
}
/**
 * Automatically finds the best active, non-expired coupon with `autoApply: true`
 * and applies it to `totalAmount` without requiring the user to type a code.
 */
export async function getAutoApplyDiscount(totalAmount, sessionCount = 1) {
    const baseTotal = Math.max(0, Number(totalAmount || 0));
    const sessions = Math.max(1, Number(sessionCount || 1));
    if (baseTotal <= 0) {
        return { applied: false, couponCode: "", discountAmount: 0, finalAmount: baseTotal, label: "" };
    }
    const active = await getActiveCoupons();
    const autoList = active.filter((c) => c.autoApply && (!c.minAmount || baseTotal >= Number(c.minAmount)));
    if (autoList.length === 0) {
        return { applied: false, couponCode: "", discountAmount: 0, finalAmount: baseTotal, label: "" };
    }
    let best = { applied: false, couponCode: "", discountAmount: 0, finalAmount: baseTotal, label: "" };
    for (const c of autoList) {
        let disc = c.discountType === "percent"
            ? Math.round((baseTotal * c.discountValue) / 100)
            : c.discountType === "per_session"
                ? c.discountValue * sessions
                : c.discountValue;
        disc = Math.max(0, Math.min(disc, baseTotal));
        if (disc > best.discountAmount) {
            best = {
                applied: true,
                couponCode: c.code,
                discountAmount: disc,
                finalAmount: Math.max(0, baseTotal - disc),
                label: c.discountType === "percent"
                    ? `${c.discountValue}% OFF (${c.code})`
                    : c.discountType === "per_session"
                        ? `₹${c.discountValue}/session OFF (${c.code})`
                        : `₹${c.discountValue} OFF (${c.code})`,
            };
        }
    }
    return best;
}
