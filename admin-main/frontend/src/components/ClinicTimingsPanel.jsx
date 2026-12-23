import React, { useState, useEffect, useMemo } from "react";
import Button from "./Button";
import { getClinicTimings, saveClinicTimings, getAdminBootstrap } from "../services/adminApi";
import { CLINIC_THERAPISTS_ROSTER } from "./AvailabilityManagerPage";

const CLINIC_DEFAULT_KEY = "CLINIC_DEFAULT";

const DEFAULT_CLINIC_TIMINGS = [
  { dayOfWeek: "Monday", dayIndex: 1, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Tuesday", dayIndex: 2, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Wednesday", dayIndex: 3, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Thursday", dayIndex: 4, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Friday", dayIndex: 5, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Saturday", dayIndex: 6, isOpen: true, startTime: "10:00", endTime: "15:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Sunday", dayIndex: 0, isOpen: false, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
];

function getCanonicalKey(rawName) {
  const cleaned = String(rawName || "")
    .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
    .trim()
    .toLowerCase();
  if (!cleaned) return "";
  if (cleaned.includes("nikki")) return "nikki";
  if (cleaned.includes("harsimran")) return "harsimran";
  return cleaned;
}

export default function ClinicTimingsPanel({ showToast }) {
  const [selectedTherapist, setSelectedTherapist] = useState(CLINIC_DEFAULT_KEY);
  const [liveTherapists, setLiveTherapists] = useState([]);
  const [clinicTimings, setClinicTimings] = useState(DEFAULT_CLINIC_TIMINGS);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [localToast, setLocalToast] = useState("");

  const notify = (msg) => {
    if (showToast) showToast(msg);
    else {
      setLocalToast(msg);
      setTimeout(() => setLocalToast(""), 3500);
    }
  };

  // Load deduplicated therapist list
  useEffect(() => {
    getAdminBootstrap()
      .then((data) => {
        if (Array.isArray(data?.therapists)) setLiveTherapists(data.therapists);
      })
      .catch(() => {});
  }, []);

  const therapistOptions = useMemo(() => {
    const list = [];
    const seen = new Set();
    if (Array.isArray(liveTherapists)) {
      liveTherapists.filter((t) => t.active !== false).forEach((t) => {
        const name = (t.name || t.therapistName || "").trim();
        const key = getCanonicalKey(name);
        if (name && key && !seen.has(key)) {
          seen.add(key);
          list.push(name);
        }
      });
    }
    CLINIC_THERAPISTS_ROSTER.forEach((c) => {
      const key = getCanonicalKey(c.therapistName);
      if (key && !seen.has(key)) {
        seen.add(key);
        list.push(c.therapistName);
      }
    });
    return list;
  }, [liveTherapists]);

  // Load timings whenever selectedTherapist changes
  useEffect(() => {
    let active = true;
    setLoading(true);
    getClinicTimings(selectedTherapist)
      .then((data) => {
        if (active && Array.isArray(data) && data.length > 0) {
          setClinicTimings(data);
        } else if (active) {
          setClinicTimings(DEFAULT_CLINIC_TIMINGS);
        }
      })
      .catch(() => {
        if (active) setClinicTimings(DEFAULT_CLINIC_TIMINGS);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedTherapist]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await saveClinicTimings(clinicTimings, selectedTherapist);
      if (Array.isArray(res?.data)) setClinicTimings(res.data);
      const label = selectedTherapist === CLINIC_DEFAULT_KEY ? "Clinic Default" : selectedTherapist;
      notify(`Day-wise timings saved for ${label}!`);
    } catch (err) {
      notify("Failed to save timings: " + (err?.message || "Error"));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{ background: "var(--surface, #fff)", border: "1px solid var(--line, #e2e8f0)", borderRadius: 12, padding: 18 }}>
      {localToast && (
        <div style={{ marginBottom: 12, padding: "8px 12px", borderRadius: 8, background: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", fontSize: 13, fontWeight: 600 }}>
          ✓ {localToast}
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 14, flexWrap: "wrap", gap: 12 }}>
        <div>
          <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: "var(--text, #0f172a)" }}>
            🕒 Clinic &amp; Therapist Day-Wise Hours (Mon – Sun)
          </h3>
          <p style={{ margin: "4px 0 0", fontSize: 12.5, color: "var(--muted, #64748b)" }}>
            Select <strong>Clinic Default</strong> or any <strong>Individual Therapist</strong> to customize their Monday–Sunday start/end time, slot duration, and lunch break.
          </p>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <select
            value={selectedTherapist}
            onChange={(e) => setSelectedTherapist(e.target.value)}
            style={{
              padding: "7px 12px",
              borderRadius: 8,
              border: "1.5px solid #0284c7",
              background: "#f0f9ff",
              color: "#0369a1",
              fontSize: 13,
              fontWeight: 700,
              cursor: "pointer",
            }}
          >
            <option value={CLINIC_DEFAULT_KEY}>🏥 Clinic Default (Outer Hours)</option>
            {therapistOptions.map((name) => (
              <option key={name} value={name}>
                👤 {name}
              </option>
            ))}
          </select>

          <Button disabled={saving || loading} onClick={handleSave}>
            {saving ? "Saving..." : "💾 Save Timings"}
          </Button>
        </div>
      </div>

      {/* Quick Therapist Pills */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 14 }}>
        <button
          type="button"
          onClick={() => setSelectedTherapist(CLINIC_DEFAULT_KEY)}
          style={{
            padding: "5px 10px",
            borderRadius: 999,
            border: selectedTherapist === CLINIC_DEFAULT_KEY ? "1.5px solid #0284c7" : "1px solid #e2e8f0",
            background: selectedTherapist === CLINIC_DEFAULT_KEY ? "#0284c7" : "#f8fafc",
            color: selectedTherapist === CLINIC_DEFAULT_KEY ? "#ffffff" : "#334155",
            fontSize: 12,
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          🏥 Clinic Default
        </button>
        {therapistOptions.map((name) => {
          const isSelected = selectedTherapist === name;
          return (
            <button
              key={name}
              type="button"
              onClick={() => setSelectedTherapist(name)}
              style={{
                padding: "5px 10px",
                borderRadius: 999,
                border: isSelected ? "1.5px solid #0284c7" : "1px solid #e2e8f0",
                background: isSelected ? "#0284c7" : "#ffffff",
                color: isSelected ? "#ffffff" : "#334155",
                fontSize: 12,
                fontWeight: 600,
                cursor: "pointer",
              }}
            >
              {name}
            </button>
          );
        })}
      </div>

      {loading ? (
        <div style={{ padding: 24, textAlign: "center", color: "var(--muted, #64748b)", fontSize: 13 }}>
          Loading timings for {selectedTherapist === CLINIC_DEFAULT_KEY ? "Clinic Default" : selectedTherapist}...
        </div>
      ) : (
        <div style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 13 }}>
            <thead>
              <tr style={{ background: "var(--surface-2, #f8fafc)", textAlign: "left", borderBottom: "1px solid var(--line, #e2e8f0)" }}>
                <th style={{ padding: "10px 12px" }}>Day</th>
                <th style={{ padding: "10px 12px" }}>Status</th>
                <th style={{ padding: "10px 12px" }}>Start Time</th>
                <th style={{ padding: "10px 12px" }}>End Time</th>
                <th style={{ padding: "10px 12px" }}>Slot (Min)</th>
                <th style={{ padding: "10px 12px" }}>Lunch Break</th>
                <th style={{ padding: "10px 12px" }}>Lunch End</th>
              </tr>
            </thead>
            <tbody>
              {clinicTimings.map((row, idx) => (
                <tr key={row.dayOfWeek} style={{ borderBottom: "1px solid var(--line, #f1f5f9)" }}>
                  <td style={{ padding: "9px 12px", fontWeight: 700 }}>{row.dayOfWeek}</td>
                  <td style={{ padding: "9px 12px" }}>
                    <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
                      <input
                        type="checkbox"
                        checked={Boolean(row.isOpen)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setClinicTimings((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, isOpen: checked } : item))
                          );
                        }}
                      />
                      <span style={{ fontWeight: 600, color: row.isOpen ? "#059669" : "#dc2626" }}>
                        {row.isOpen ? "Open" : "Off / Closed"}
                      </span>
                    </label>
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    <input
                      type="time"
                      disabled={!row.isOpen}
                      value={row.startTime || "10:00"}
                      onChange={(e) => {
                        const val = e.target.value;
                        setClinicTimings((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, startTime: val } : item))
                        );
                      }}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--line, #cbd5e1)" }}
                    />
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    <input
                      type="time"
                      disabled={!row.isOpen}
                      value={row.endTime || "17:00"}
                      onChange={(e) => {
                        const val = e.target.value;
                        setClinicTimings((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, endTime: val } : item))
                        );
                      }}
                      style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--line, #cbd5e1)" }}
                    />
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    <input
                      type="number"
                      min={15}
                      max={120}
                      step={5}
                      disabled={!row.isOpen}
                      value={row.slotDurationMinutes || 45}
                      onChange={(e) => {
                        const val = Number(e.target.value) || 45;
                        setClinicTimings((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, slotDurationMinutes: val } : item))
                        );
                      }}
                      style={{ width: 68, padding: "5px 8px", borderRadius: 6, border: "1px solid var(--line, #cbd5e1)" }}
                    />
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <input
                        type="checkbox"
                        disabled={!row.isOpen}
                        checked={Boolean(row.lunchStart && row.lunchEnd)}
                        title="Uncheck if there is no lunch break on this day"
                        onChange={(e) => {
                          const hasLunch = e.target.checked;
                          setClinicTimings((prev) =>
                            prev.map((item, i) =>
                              i === idx
                                ? {
                                    ...item,
                                    lunchStart: hasLunch ? item.lunchStart || "13:00" : null,
                                    lunchEnd: hasLunch ? item.lunchEnd || "13:30" : null,
                                  }
                                : item
                            )
                          );
                        }}
                      />
                      {row.lunchStart && row.lunchEnd ? (
                        <input
                          type="time"
                          disabled={!row.isOpen}
                          value={row.lunchStart}
                          onChange={(e) => {
                            const val = e.target.value || null;
                            setClinicTimings((prev) =>
                              prev.map((item, i) => (i === idx ? { ...item, lunchStart: val } : item))
                            );
                          }}
                          style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--line, #cbd5e1)" }}
                        />
                      ) : (
                        <span style={{ fontSize: 12, color: "#64748b", fontWeight: 600 }}>No Lunch</span>
                      )}
                    </div>
                  </td>
                  <td style={{ padding: "9px 12px" }}>
                    {row.lunchStart && row.lunchEnd ? (
                      <input
                        type="time"
                        disabled={!row.isOpen}
                        value={row.lunchEnd}
                        onChange={(e) => {
                          const val = e.target.value || null;
                          setClinicTimings((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, lunchEnd: val } : item))
                          );
                        }}
                        style={{ padding: "5px 8px", borderRadius: 6, border: "1px solid var(--line, #cbd5e1)" }}
                      />
                    ) : (
                      <span style={{ fontSize: 12, color: "#94a3b8" }}>—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
