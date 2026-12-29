import React, { useEffect, useState, useCallback } from "react";
import Button from "./Button";

export default function CouponsPage() {
  const [coupons, setCoupons] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [saving, setSaving] = useState(false);

  const [code, setCode] = useState("");
  const [discountType, setDiscountType] = useState("flat");
  const [discountValue, setDiscountValue] = useState("");
  const [minAmount, setMinAmount] = useState("");
  const [expiresAt, setExpiresAt] = useState("");
  const [description, setDescription] = useState("");
  const [autoApply, setAutoApply] = useState(true);

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  };

  const loadCoupons = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/coupons");
      const json = await res.json();
      if (res.ok && Array.isArray(json?.data)) {
        setCoupons(json.data);
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  const handleCreateCoupon = async (e) => {
    e.preventDefault();
    const cleanCode = code.trim().toUpperCase();
    const val = Number(discountValue);
    if (!cleanCode || !val || val <= 0) {
      alert("Please enter a valid Coupon Code and positive Discount Amount.");
      return;
    }
    if (discountType === "percent" && val > 100) {
      alert("Percentage discount cannot exceed 100%.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/coupons", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: cleanCode,
          discountType,
          discountValue: val,
          minAmount: minAmount ? Number(minAmount) : 0,
          expiresAt: expiresAt || "",
          description: description.trim(),
          isActive: true,
          autoApply,
        }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to create coupon");
      setCoupons(json.data || []);
      setCode("");
      setDiscountValue("");
      setMinAmount("");
      setExpiresAt("");
      setDescription("");
      setAutoApply(true);
      notify(`Coupon "${cleanCode}" created & activated!`);
    } catch (err) {
      alert(err.message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (coupon) => {
    const id = coupon._id || coupon.id;
    const nextActive = coupon.isActive === false;
    try {
      const res = await fetch(`/api/admin/coupons/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: nextActive }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to update coupon");
      setCoupons((prev) => prev.map((c) => ((c._id || c.id) === id ? json.data : c)));
      notify(`Coupon "${coupon.code}" ${nextActive ? "Enabled" : "Disabled"}!`);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleToggleAutoApply = async (coupon) => {
    const id = coupon._id || coupon.id;
    const nextAuto = !Boolean(coupon.autoApply);
    try {
      const res = await fetch(`/api/admin/coupons/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoApply: nextAuto }),
      });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to update coupon");
      setCoupons((prev) => prev.map((c) => ((c._id || c.id) === id ? json.data : c)));
      notify(`Coupon "${coupon.code}" ${nextAuto ? "Auto-Apply ON for all users!" : "switched to Manual Code only."}`);
    } catch (err) {
      alert(err.message);
    }
  };

  const handleDelete = async (coupon) => {
    if (!window.confirm(`Delete coupon "${coupon.code}" permanently?`)) return;
    const id = coupon._id || coupon.id;
    try {
      const res = await fetch(`/api/admin/coupons/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (!res.ok || !json?.success) throw new Error(json?.message || "Failed to delete coupon");
      setCoupons((prev) => prev.filter((c) => (c._id || c.id) !== id));
      notify(`Coupon "${coupon.code}" deleted.`);
    } catch (err) {
      alert(err.message);
    }
  };

  const activeCount = coupons.filter((c) => c.isActive !== false).length;

  return (
    <div style={{ display: "grid", gap: 18 }}>
      {toast && (
        <div style={{ padding: "10px 14px", borderRadius: 8, background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", fontWeight: 700, fontSize: 13 }}>
          ✓ {toast}
        </div>
      )}

      {/* Header & Summary */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12, padding: 18, borderRadius: 12, background: "#fff", border: "1px solid #e2e8f0" }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 800, color: "#0f172a" }}>🎟️ Dynamic Coupons &amp; Discounts</h2>
          <p style={{ margin: "4px 0 0", fontSize: 13, color: "#64748b" }}>
            Create, enable, disable, or delete discount codes anytime. Only active coupons work during WhatsApp booking.
          </p>
        </div>
        <div style={{ display: "flex", gap: 10 }}>
          <span style={{ padding: "6px 12px", borderRadius: 8, background: "#dcfce7", color: "#15803d", fontWeight: 700, fontSize: 12.5 }}>
            ✓ {activeCount} Active
          </span>
          <span style={{ padding: "6px 12px", borderRadius: 8, background: "#f1f5f9", color: "#475569", fontWeight: 700, fontSize: 12.5 }}>
            Total: {coupons.length}
          </span>
        </div>
      </div>

      {/* Create New Coupon Form */}
      <form onSubmit={handleCreateCoupon} style={{ padding: 18, borderRadius: 12, background: "#fff", border: "1px solid #e2e8f0", display: "grid", gap: 14 }}>
        <h3 style={{ margin: 0, fontSize: 15.5, fontWeight: 700, color: "#1e293b" }}>+ Create New Coupon</h3>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))", gap: 12 }}>
          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>Coupon Code *</label>
            <input
              type="text"
              required
              placeholder="e.g. UDAI500"
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, fontWeight: 700, boxSizing: "border-box" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>Discount Type *</label>
            <select
              value={discountType}
              onChange={(e) => setDiscountType(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, background: "#fff", boxSizing: "border-box" }}
            >
              <option value="flat">Flat Amount (₹ OFF Total)</option>
              <option value="per_session">Per Session (₹ OFF / Session)</option>
              <option value="percent">Percentage (% OFF)</option>
            </select>
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>
              {discountType === "percent"
                ? "Discount % *"
                : discountType === "per_session"
                ? "Discount / Session (₹) *"
                : "Discount Amount (₹) *"}
            </label>
            <input
              type="number"
              required
              min="1"
              max={discountType === "percent" ? 100 : undefined}
              placeholder={
                discountType === "percent" ? "e.g. 20" : discountType === "per_session" ? "e.g. 100" : "e.g. 500"
              }
              value={discountValue}
              onChange={(e) => setDiscountValue(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>Min Order Amount (₹)</label>
            <input
              type="number"
              min="0"
              placeholder="Optional (0 = any)"
              value={minAmount}
              onChange={(e) => setMinAmount(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>Expiry Date (Optional)</label>
            <input
              type="date"
              value={expiresAt}
              onChange={(e) => setExpiresAt(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box" }}
            />
          </div>

          <div>
            <label style={{ display: "block", fontSize: 12, fontWeight: 700, color: "#475569", marginBottom: 4 }}>Note / Description</label>
            <input
              type="text"
              placeholder="e.g. New Year Offer"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", fontSize: 13, boxSizing: "border-box" }}
            />
          </div>
        </div>

        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 12 }}>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, fontWeight: 700, color: "#1e293b", padding: "6px 10px", borderRadius: 8, background: autoApply ? "#eff6ff" : "#f8fafc", border: autoApply ? "1px solid #93c5fd" : "1px solid #e2e8f0" }}>
            <input
              type="checkbox"
              checked={autoApply}
              onChange={(e) => setAutoApply(e.target.checked)}
              style={{ width: 16, height: 16, accentColor: "#2563eb", cursor: "pointer" }}
            />
            <span>⚡ Apply to All Users Automatically (No code needed on WhatsApp)</span>
          </label>
          <Button type="submit" disabled={saving}>
            {saving ? "Creating..." : "+ Create & Activate Coupon"}
          </Button>
        </div>
      </form>

      {/* Coupons List */}
      <div style={{ padding: 18, borderRadius: 12, background: "#fff", border: "1px solid #e2e8f0" }}>
        <h3 style={{ margin: "0 0 12px", fontSize: 15.5, fontWeight: 700, color: "#1e293b" }}>All Coupons</h3>
        {loading ? (
          <div style={{ fontSize: 13, color: "#64748b" }}>Loading coupons...</div>
        ) : coupons.length === 0 ? (
          <div style={{ fontSize: 13, color: "#64748b", padding: 14, background: "#f8fafc", borderRadius: 8 }}>
            No coupons created yet. Create a coupon above to offer dynamic discounts on WhatsApp bookings.
          </div>
        ) : (
          <div style={{ overflowX: "auto" }}>
            <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: "2px solid #e2e8f0", textAlign: "left", color: "#475569", fontSize: 12 }}>
                  <th style={{ padding: "8px 10px" }}>CODE</th>
                  <th style={{ padding: "8px 10px" }}>DISCOUNT</th>
                  <th style={{ padding: "8px 10px" }}>MIN ORDER</th>
                  <th style={{ padding: "8px 10px" }}>EXPIRY</th>
                  <th style={{ padding: "8px 10px" }}>NOTE</th>
                  <th style={{ padding: "8px 10px" }}>APPLY MODE</th>
                  <th style={{ padding: "8px 10px" }}>STATUS</th>
                  <th style={{ padding: "8px 10px", textAlign: "right" }}>ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {coupons.map((c) => {
                  const active = c.isActive !== false;
                  return (
                    <tr key={c._id || c.code} style={{ borderBottom: "1px solid #f1f5f9" }}>
                      <td style={{ padding: "10px", fontWeight: 800, fontFamily: "monospace", color: "#1e293b" }}>{c.code}</td>
                      <td style={{ padding: "10px", fontWeight: 700, color: "#2563eb" }}>
                        {c.discountType === "percent"
                          ? `${c.discountValue}% OFF`
                          : c.discountType === "per_session"
                          ? `₹${c.discountValue} / session OFF`
                          : `₹${c.discountValue} OFF`}
                      </td>
                      <td style={{ padding: "10px", color: "#475569" }}>
                        {Number(c.minAmount || 0) > 0 ? `₹${c.minAmount}` : "Any"}
                      </td>
                      <td style={{ padding: "10px", color: "#475569" }}>{c.expiresAt || "No Expiry"}</td>
                      <td style={{ padding: "10px", color: "#64748b" }}>{c.description || "—"}</td>
                      <td style={{ padding: "10px" }}>
                        <button
                          type="button"
                          onClick={() => handleToggleAutoApply(c)}
                          style={{
                            padding: "4px 9px",
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            border: "1px solid",
                            borderColor: c.autoApply ? "#93c5fd" : "#cbd5e1",
                            background: c.autoApply ? "#eff6ff" : "#f8fafc",
                            color: c.autoApply ? "#1d4ed8" : "#475569",
                            cursor: "pointer",
                          }}
                          title="Click to toggle Auto-Apply to All Users vs Manual Code"
                        >
                          {c.autoApply ? "⚡ Apply to All" : "Manual Code"}
                        </button>
                      </td>
                      <td style={{ padding: "10px" }}>
                        <span
                          style={{
                            padding: "3px 8px",
                            borderRadius: 999,
                            fontSize: 11,
                            fontWeight: 700,
                            background: active ? "#dcfce7" : "#fee2e2",
                            color: active ? "#15803d" : "#991b1b",
                          }}
                        >
                          {active ? "Active (Enabled)" : "Disabled"}
                        </span>
                      </td>
                      <td style={{ padding: "10px", textAlign: "right", display: "flex", gap: 8, justifyContent: "flex-end" }}>
                        <button
                          type="button"
                          onClick={() => handleToggleActive(c)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid #cbd5e1",
                            background: active ? "#fffbeb" : "#ecfdf5",
                            color: active ? "#b45309" : "#047857",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          {active ? "Disable" : "Enable"}
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDelete(c)}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 6,
                            border: "1px solid #fecaca",
                            background: "#fef2f2",
                            color: "#dc2626",
                            fontSize: 11.5,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
