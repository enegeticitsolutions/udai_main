import React, { useEffect, useMemo, useState } from "react";
import { getAdminBootstrap } from "../services/adminApi";

const getIstDateOffset = (days = 0) => {
  const d = new Date(Date.now() + days * 86400000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
};

export default function WalkinBookingsPage() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState("");
  const [therapists, setTherapists] = useState([]);

  const [search, setSearch] = useState("");
  const [dateFilter, setDateFilter] = useState("");
  const [timeFilter, setTimeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("All");

  const [modal, setModal] = useState(null);
  const [saving, setSaving] = useState(false);
  const [modalSlots, setModalSlots] = useState([]);
  const [modalSlotsLoading, setModalSlotsLoading] = useState(false);
  const [modalClosedReason, setModalClosedReason] = useState("");

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  };

  const fetchWalkins = async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/admin/walkin-bookings");
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setItems(json.data);
      }
    } catch {
      notify("Failed to load walk-in bookings");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchWalkins();
    getAdminBootstrap()
      .then((data) => {
        const list = Array.isArray(data?.therapists) ? data.therapists : [];
        setTherapists(
          list
            .filter((t) => t.active !== false)
            .map((t) => ({ name: String(t.name || t.therapistName || "").trim(), department: t.department || "" }))
            .filter((t) => t.name)
        );
      })
      .catch(() => {});
  }, []);

  const filtered = useMemo(() => {
    const q = search.toLowerCase().trim();
    return items.filter((item) => {
      const matchesSearch =
        !q ||
        String(item.childName || "").toLowerCase().includes(q) ||
        String(item.parentName || "").toLowerCase().includes(q) ||
        String(item.phone || "").toLowerCase().includes(q) ||
        String(item.therapistName || "").toLowerCase().includes(q) ||
        String(item.department || "").toLowerCase().includes(q) ||
        String(item.appointmentDate || "").toLowerCase().includes(q) ||
        String(item.appointmentTime || "").toLowerCase().includes(q);
      const matchesDate = !dateFilter || item.appointmentDate === dateFilter;
      const matchesTime = !timeFilter || item.appointmentTime === timeFilter;
      const st = String(item.status || "confirmed").toLowerCase();
      const matchesStatus = statusFilter === "All" || st === statusFilter;
      return matchesSearch && matchesDate && matchesTime && matchesStatus;
    });
  }, [items, search, dateFilter, timeFilter, statusFilter]);

  const timeOptions = useMemo(() => {
    const set = new Set(["10:00", "10:45", "11:30", "12:15", "13:30", "14:15", "15:00", "15:45", "16:30"]);
    items.forEach((i) => {
      if (i.appointmentTime) set.add(String(i.appointmentTime).trim());
    });
    return Array.from(set).sort();
  }, [items]);

  const todayStr = getIstDateOffset(0);

  const normalizeDeptKey = (val) => {
    const s = String(val || "").trim().toLowerCase();
    if (!s) return "";
    if (s.includes("speech")) return "speech";
    if (s === "ot" || s.includes("occupational")) return "ot";
    if (s.includes("physio") || s.includes("physical")) return "physio";
    if (s.includes("special")) return "special_ed";
    if (s.includes("counsel")) return "counselling";
    return s;
  };

  const departmentOptions = useMemo(() => {
    const base = [
      "Speech Therapy",
      "OT",
      "Physiotherapy",
      "Special Education",
      "Child and Parental Counselling",
    ];
    const seen = new Set(base.map(normalizeDeptKey));
    const extras = [];
    therapists.forEach((t) => {
      const d = String(t.department || "").trim();
      const k = normalizeDeptKey(d);
      if (d && k && !seen.has(k)) {
        seen.add(k);
        extras.push(d);
      }
    });
    return [...base, ...extras];
  }, [therapists]);

  const getTherapistsForDept = (dept) => {
    if (!dept) return therapists;
    const targetKey = normalizeDeptKey(dept);
    const MULTI_DEPT_ROSTER = {
      counselling: ["tanu", "harsimran", "sonia"],
      special_ed: ["sonia", "shobha", "ranjana"],
      "academic support": ["sonia", "shobha"],
      ot: ["nikki", "harsimran"],
      speech: ["sakshi", "atal"],
      physio: ["divya", "durgesh", "vaishali"],
    };
    const rosterHints = MULTI_DEPT_ROSTER[targetKey] || [];
    return therapists.filter((t) => {
      const tKey = normalizeDeptKey(t.department);
      const tName = String(t.name || "").toLowerCase();
      return (
        tKey === targetKey ||
        String(t.department || "").toLowerCase().includes(String(dept).toLowerCase()) ||
        rosterHints.some((hint) => tName.includes(hint))
      );
    });
  };

  const filteredModalTherapists = useMemo(
    () => getTherapistsForDept(modal?.department),
    [therapists, modal?.department]
  );

  const openNewModal = () => {
    const defaultDept = "Speech Therapy";
    const defaultKey = normalizeDeptKey(defaultDept);
    const firstMatch = therapists.find((t) => normalizeDeptKey(t.department) === defaultKey) || therapists[0];
    setModal({
      childName: "",
      parentName: "",
      phone: "",
      age: "",
      date: dateFilter || todayStr,
      time: timeFilter || "",
      department: defaultDept,
      therapist: firstMatch?.name || "",
      fee: "800",
      paymentStatus: "completed",
      paymentMethod: "cash",
      problem: "Walk-in / Urgent Slot",
    });
  };

  useEffect(() => {
    if (!modal?.date) return;
    let cancelled = false;
    setModalSlotsLoading(true);
    setModalClosedReason("");
    const qs = new URLSearchParams({ date: modal.date });
    if (modal.therapist) qs.set("therapist", modal.therapist);
    fetch(`/api/admin/availability/free-slots?${qs.toString()}`)
      .then((r) => r.json())
      .then((json) => {
        if (cancelled) return;
        if (json.closed) {
          setModalSlots([]);
          setModalClosedReason(json.reason || "Clinic is closed on this date");
          return;
        }
        const slots = Array.isArray(json.slots) ? json.slots : [];
        setModalSlots(slots);
        // Auto-select first available free slot if current time isn't free
        const firstFree = slots.find((s) => s.available);
        if (firstFree && (!modal.time || !slots.some((s) => s.time === modal.time && s.available))) {
          setModal((prev) => (prev ? { ...prev, time: firstFree.time } : prev));
        }
      })
      .catch(() => {
        if (!cancelled) setModalSlots([]);
      })
      .finally(() => {
        if (!cancelled) setModalSlotsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [modal?.date, modal?.therapist]);

  const handleCreate = async (e) => {
    e.preventDefault();
    const cleanPhone = String(modal?.phone || "").replace(/\D/g, "");
    if (!/^\d{10}$/.test(cleanPhone)) {
      notify("Please enter a valid 10-digit Parent Phone number");
      return;
    }
    if (!modal?.time) {
      notify("Please select an available free time slot");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/admin/webhook/urgent-booking", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(modal),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        notify(json.message || "Failed to book walk-in slot");
        return;
      }
      notify(`⚡ Walk-in booked for ${modal.childName} (${modal.date} ${modal.time})`);
      setModal(null);
      fetchWalkins();
    } catch {
      notify("Network error saving walk-in");
    } finally {
      setSaving(false);
    }
  };

  const handlePatch = async (id, body, msg) => {
    try {
      const res = await fetch(`/api/admin/walkin-bookings/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = await res.json();
      if (json.success) {
        notify(msg);
        fetchWalkins();
      } else {
        notify(json.message || "Update failed");
      }
    } catch {
      notify("Error updating record");
    }
  };

  const handleDelete = async (id) => {
    if (!window.confirm("Delete this walk-in booking and free the slot?")) return;
    try {
      const res = await fetch(`/api/admin/walkin-bookings/${id}`, { method: "DELETE" });
      const json = await res.json();
      if (json.success) {
        notify("Walk-in booking deleted & slot freed");
        fetchWalkins();
      }
    } catch {
      notify("Error deleting record");
    }
  };

  return (
    <div style={{ padding: "8px 4px", fontFamily: "Inter, system-ui, sans-serif" }}>
      {toast && (
        <div
          style={{
            position: "fixed",
            bottom: 20,
            right: 20,
            background: "#0f172a",
            color: "#fff",
            padding: "10px 16px",
            borderRadius: 10,
            fontSize: 13,
            fontWeight: 600,
            zIndex: 10000,
            boxShadow: "0 10px 25px rgba(0,0,0,0.2)",
          }}
        >
          {toast}
        </div>
      )}

      {/* Header */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 10 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700, color: "#0f172a" }}>
            ⚡ Walk-in / Urgent Slot Bookings
          </h2>
          <p style={{ margin: "3px 0 0", fontSize: 12.5, color: "#64748b" }}>
            Dedicated view for walk-in and urgent slot bookings, kept separate from permanent WhatsApp bookings.
          </p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button
            type="button"
            onClick={openNewModal}
            style={{
              padding: "7px 14px",
              borderRadius: 8,
              border: "none",
              background: "#059669",
              color: "#fff",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ⚡ + New Walk-in Booking
          </button>
          <button
            type="button"
            onClick={fetchWalkins}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1px solid #cbd5e1",
              background: "#fff",
              color: "#334155",
              fontSize: 12.5,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            ↻ Refresh
          </button>
        </div>
      </div>

      {/* Stats */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(4, minmax(0, 1fr))", gap: 10, marginBottom: 12 }}>
        {[
          { label: "Total Walk-ins", value: items.length, icon: "⚡", bg: "#eef2ff", color: "#4f46e5" },
          { label: "Today's Walk-ins", value: items.filter((i) => i.appointmentDate === todayStr && i.status !== "cancelled").length, icon: "📅", bg: "#ecfdf5", color: "#059669" },
          { label: "Paid", value: items.filter((i) => i.paymentStatus === "completed" || i.paymentStatus === "paid").length, icon: "✅", bg: "#eff6ff", color: "#2563eb" },
          { label: "Pending Payment", value: items.filter((i) => i.paymentStatus === "pending").length, icon: "⏳", bg: "#fff7ed", color: "#ea580c" },
        ].map((s) => (
          <div key={s.label} style={{ background: s.bg, borderRadius: 10, padding: "10px 12px", display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 18 }}>{s.icon}</span>
            <div>
              <div style={{ fontSize: 17, fontWeight: 700, color: s.color }}>{s.value}</div>
              <div style={{ fontSize: 11, color: "#475569", fontWeight: 500 }}>{s.label}</div>
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center", marginBottom: 12, background: "#f8fafc", padding: 10, borderRadius: 10, border: "1px solid #e2e8f0" }}>
        <input
          type="text"
          placeholder="Search child, phone, therapist, date, time..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ padding: "6px 10px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12.5, flex: 1, minWidth: 200 }}
        />
        {[
          { label: "All Dates", val: "" },
          { label: "Today", val: getIstDateOffset(0) },
          { label: "Tomorrow", val: getIstDateOffset(1) },
        ].map((b) => (
          <button
            key={b.label}
            type="button"
            onClick={() => setDateFilter(b.val)}
            style={{
              padding: "5px 10px",
              borderRadius: 7,
              border: dateFilter === b.val ? "1px solid #2563eb" : "1px solid #cbd5e1",
              background: dateFilter === b.val ? "#2563eb" : "#fff",
              color: dateFilter === b.val ? "#fff" : "#334155",
              fontSize: 12,
              fontWeight: 600,
              cursor: "pointer",
            }}
          >
            {b.label}
          </button>
        ))}
        <input
          type="date"
          value={dateFilter}
          onChange={(e) => setDateFilter(e.target.value)}
          style={{ padding: "5px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12, background: "#fff" }}
        />
        <select
          value={timeFilter}
          onChange={(e) => setTimeFilter(e.target.value)}
          style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12, background: "#fff" }}
        >
          <option value="">All Times</option>
          {timeOptions.map((t) => (
            <option key={t} value={t}>🕒 {t}</option>
          ))}
        </select>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          style={{ padding: "6px 8px", borderRadius: 7, border: "1px solid #cbd5e1", fontSize: 12, background: "#fff" }}
        >
          <option value="All">All Statuses</option>
          <option value="confirmed">Confirmed</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
        </select>
      </div>

      {/* Table */}
      <div style={{ background: "#fff", borderRadius: 12, border: "1px solid #e2e8f0", overflowX: "auto" }}>
        {loading ? (
          <div style={{ padding: 36, textAlign: "center", color: "#64748b", fontSize: 13 }}>Loading walk-in bookings...</div>
        ) : filtered.length === 0 ? (
          <div style={{ padding: 36, textAlign: "center", color: "#64748b", fontSize: 13 }}>
            No walk-in bookings found. Click "+ New Walk-in Booking" above or select a free slot from the Daily Slot Board.
          </div>
        ) : (
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12.5 }}>
            <thead>
              <tr style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0", textAlign: "left", color: "#64748b", fontSize: 11, textTransform: "uppercase" }}>
                <th style={{ padding: "10px 12px" }}>Child &amp; Phone</th>
                <th style={{ padding: "10px 12px" }}>Department &amp; Therapist</th>
                <th style={{ padding: "10px 12px" }}>Date &amp; Time</th>
                <th style={{ padding: "10px 12px" }}>Fee &amp; Payment</th>
                <th style={{ padding: "10px 12px" }}>Status</th>
                <th style={{ padding: "10px 12px", textAlign: "right" }}>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((row) => {
                const isCancelled = String(row.status || "").toLowerCase() === "cancelled";
                const isPaid = row.paymentStatus === "completed" || row.paymentStatus === "paid";
                return (
                  <tr key={row.id} style={{ borderBottom: "1px solid #f1f5f9" }}>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ fontWeight: 700, color: "#0f172a" }}>{row.childName}</div>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>{row.phone} {row.parentName ? `• ${row.parentName}` : ""}</div>
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ fontWeight: 600, color: "#334155" }}>{row.department}</div>
                      <div style={{ fontSize: 11.5, color: "#64748b" }}>{row.therapistName || "Unassigned"}</div>
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <span style={{ background: "#eff6ff", color: "#1d4ed8", padding: "3px 8px", borderRadius: 6, fontWeight: 700, fontSize: 12 }}>
                        📅 {row.appointmentDate} • 🕒 {row.appointmentTime}
                      </span>
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <div style={{ fontWeight: 700 }}>₹{row.fee || 0}</div>
                      <span style={{ fontSize: 11, fontWeight: 600, color: isPaid ? "#15803d" : "#c2410c" }}>
                        {isPaid ? `Paid (${String(row.paymentMethod || "cash").toUpperCase()})` : "Pending"}
                      </span>
                    </td>
                    <td style={{ padding: "10px 12px" }}>
                      <span
                        style={{
                          padding: "3px 9px",
                          borderRadius: 999,
                          fontSize: 11.5,
                          fontWeight: 700,
                          background: isCancelled ? "#fee2e2" : "#dcfce7",
                          color: isCancelled ? "#b91c1c" : "#15803d",
                        }}
                      >
                        {isCancelled ? "Cancelled" : String(row.status || "Confirmed")}
                      </span>
                    </td>
                    <td style={{ padding: "10px 12px", textAlign: "right", whiteSpace: "nowrap" }}>
                      {!isPaid && !isCancelled && (
                        <button
                          type="button"
                          onClick={() => handlePatch(row.id, { paymentStatus: "completed" }, "Marked as Paid")}
                          style={{ marginRight: 6, padding: "4px 9px", borderRadius: 6, border: "1px solid #86efac", background: "#f0fdf4", color: "#15803d", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                        >
                          💵 Mark Paid
                        </button>
                      )}
                      {!isCancelled ? (
                        <button
                          type="button"
                          onClick={() => handlePatch(row.id, { status: "cancelled" }, "Walk-in cancelled & slot freed")}
                          style={{ marginRight: 6, padding: "4px 9px", borderRadius: 6, border: "1px solid #fecaca", background: "#fef2f2", color: "#b91c1c", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                        >
                          Cancel
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => handlePatch(row.id, { status: "confirmed" }, "Walk-in restored")}
                          style={{ marginRight: 6, padding: "4px 9px", borderRadius: 6, border: "1px solid #bfdbfe", background: "#eff6ff", color: "#1d4ed8", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                        >
                          Restore
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDelete(row.id)}
                        style={{ padding: "4px 9px", borderRadius: 6, border: "1px solid #e2e8f0", background: "#fff", color: "#64748b", fontSize: 11.5, fontWeight: 600, cursor: "pointer" }}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* New Walk-in Modal */}
      {modal && (
        <div
          style={{ position: "fixed", inset: 0, background: "rgba(15,23,42,0.5)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 9999, padding: 16 }}
          onClick={() => setModal(null)}
        >
          <div style={{ background: "#fff", borderRadius: 16, width: "100%", maxWidth: 500, padding: 22 }} onClick={(e) => e.stopPropagation()}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14 }}>
              <h3 style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>⚡ New Walk-in / Urgent Booking</h3>
              <button type="button" onClick={() => setModal(null)} style={{ background: "none", border: "none", fontSize: 18, cursor: "pointer", color: "#94a3b8" }}>✕</button>
            </div>
            <form onSubmit={handleCreate} style={{ display: "grid", gap: 10 }}>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Child Name *</label>
                  <input required value={modal.childName} onChange={(e) => setModal({ ...modal, childName: e.target.value })} style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }} />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Parent Phone *</label>
                  <input
                    required
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    pattern="\d{10}"
                    title="Enter 10-digit mobile number"
                    placeholder="10-digit number"
                    value={modal.phone}
                    onChange={(e) => setModal({ ...modal, phone: e.target.value.replace(/\D/g, "").slice(0, 10) })}
                    style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                  />
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>1. Department *</label>
                  <select
                    value={modal.department}
                    onChange={(e) => {
                      const nextDept = e.target.value;
                      const matching = getTherapistsForDept(nextDept);
                      setModal({
                        ...modal,
                        department: nextDept,
                        therapist: matching[0]?.name || "",
                        time: "",
                      });
                    }}
                    style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                  >
                    {departmentOptions.map((dept) => (
                      <option key={dept} value={dept}>{dept}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    2. Therapist ({filteredModalTherapists.length} available)
                  </label>
                  <select
                    value={modal.therapist}
                    onChange={(e) => setModal({ ...modal, therapist: e.target.value, time: "" })}
                    style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}
                  >
                    {filteredModalTherapists.length === 0 ? (
                      <option value="">Any / Unassigned</option>
                    ) : (
                      <>
                        {filteredModalTherapists.map((t) => (
                          <option key={t.name} value={t.name}>{t.name}</option>
                        ))}
                        <option value="">Any / Unassigned</option>
                      </>
                    )}
                  </select>
                </div>
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>3. Date *</label>
                <input type="date" required min={todayStr} value={modal.date} onChange={(e) => setModal({ ...modal, date: e.target.value })} style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }} />
              </div>
              <div>
                <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 6 }}>
                  4. Available Free Slots ({modal.date}) *
                </label>
                {modalSlotsLoading ? (
                  <div style={{ fontSize: 12, color: "#64748b", padding: "6px 0" }}>Checking free slots...</div>
                ) : modalClosedReason ? (
                  <div style={{ fontSize: 12, color: "#b91c1c", background: "#fef2f2", border: "1px solid #fecaca", padding: "8px 10px", borderRadius: 8, fontWeight: 600 }}>
                    🚫 {modalClosedReason}
                  </div>
                ) : modalSlots.length === 0 ? (
                  <div style={{ fontSize: 12, color: "#c2410c", background: "#fff7ed", border: "1px solid #fed7aa", padding: "8px 10px", borderRadius: 8 }}>
                    No remaining slots available for this date.
                  </div>
                ) : (
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                    {modalSlots.map((sl) => {
                      const selected = modal.time === sl.time;
                      if (!sl.available) {
                        return (
                          <span
                            key={sl.time}
                            style={{ padding: "5px 9px", borderRadius: 7, border: "1px solid #fecaca", background: "#fef2f2", color: "#b91c1c", fontSize: 11.5, fontWeight: 600, textDecoration: "line-through", opacity: 0.75 }}
                            title="Already booked"
                          >
                            🔴 {sl.time}
                          </span>
                        );
                      }
                      return (
                        <button
                          key={sl.time}
                          type="button"
                          onClick={() => setModal({ ...modal, time: sl.time })}
                          style={{
                            padding: "5px 10px",
                            borderRadius: 7,
                            border: selected ? "2px solid #059669" : "1px solid #86efac",
                            background: selected ? "#059669" : "#f0fdf4",
                            color: selected ? "#fff" : "#15803d",
                            fontSize: 12,
                            fontWeight: 700,
                            cursor: "pointer",
                          }}
                        >
                          {selected ? `✓ ${sl.time}` : `🟢 ${sl.time}`}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 10 }}>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Fee (₹)</label>
                  <input type="number" value={modal.fee} onChange={(e) => setModal({ ...modal, fee: e.target.value })} style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }} />
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Payment</label>
                  <select value={modal.paymentStatus} onChange={(e) => setModal({ ...modal, paymentStatus: e.target.value })} style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}>
                    <option value="completed">Paid</option>
                    <option value="pending">Pending</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: "block", fontSize: 12, fontWeight: 600, marginBottom: 4 }}>Mode</label>
                  <select value={modal.paymentMethod} onChange={(e) => setModal({ ...modal, paymentMethod: e.target.value })} style={{ width: "100%", padding: "8px 10px", borderRadius: 8, border: "1px solid #cbd5e1", boxSizing: "border-box" }}>
                    <option value="cash">Cash</option>
                    <option value="upi">UPI</option>
                    <option value="online">Online</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
                <button type="button" onClick={() => setModal(null)} style={{ padding: "8px 14px", borderRadius: 8, border: "1px solid #cbd5e1", background: "#f8fafc", cursor: "pointer" }}>Cancel</button>
                <button type="submit" disabled={saving || !modal.time} style={{ padding: "8px 16px", borderRadius: 8, border: "none", background: saving || !modal.time ? "#94a3b8" : "#059669", color: "#fff", fontWeight: 600, cursor: saving || !modal.time ? "not-allowed" : "pointer" }}>
                  {saving ? "Saving..." : "✓ Confirm & Lock Slot"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
