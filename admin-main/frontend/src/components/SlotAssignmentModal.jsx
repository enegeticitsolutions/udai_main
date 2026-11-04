import React, { useState, useEffect, useMemo } from "react";
import Button from "./Button";
import { getDefaultDiscipline } from "./RecurringSlotsPage";
import { isTherapistScheduledWorking, isTherapistAvailableOnDate } from "./AvailabilityManagerPage";

const DAY_NAME_TO_INDEX = {
  Sunday: 0,
  Monday: 1,
  Tuesday: 2,
  Wednesday: 3,
  Thursday: 4,
  Friday: 5,
  Saturday: 6,
};

const DEPARTMENT_OPTIONS = [
  "Occupational Therapy",
  "Special Education",
  "Physical Education / Physiotherapy",
  "Speech Therapy",
  "Counselling",
  "Remedial & Academic Support",
];

// Helper to match therapist department against the selected clinical department
function therapistMatchesDepartment(therapist, targetDept, liveTherapists) {
  if (!targetDept) return true;
  const tName = typeof therapist === "string" ? therapist : (therapist?.name || therapist?.therapistName || "");
  const tDept = typeof therapist === "object" ? (therapist?.department || "") : "";
  const tDepts = typeof therapist === "object" && Array.isArray(therapist?.departments) ? therapist.departments : [];

  // Check canonical default discipline from helper
  const canonical = getDefaultDiscipline(tName, liveTherapists);
  if (canonical && canonical.toLowerCase() === targetDept.toLowerCase()) return true;

  const targetLower = targetDept.toLowerCase();

  const checkStr = (str) => {
    if (!str) return false;
    const s = str.toLowerCase();
    if (targetLower.includes("occupational") && (s.includes("ot") || s.includes("occupational"))) return true;
    if (targetLower.includes("special") && (s.includes("special") || s.includes("educat"))) return true;
    if ((targetLower.includes("physio") || targetLower.includes("physical")) && (s.includes("physio") || s.includes("physical"))) return true;
    if (targetLower.includes("speech") && s.includes("speech")) return true;
    if (targetLower.includes("counsel") && (s.includes("counsel") || s.includes("parental") || s.includes("psych"))) return true;
    if ((targetLower.includes("academic") || targetLower.includes("remedial")) && (s.includes("academic") || s.includes("remedial"))) return true;
    return s === targetLower || targetLower.includes(s) || s.includes(targetLower);
  };

  if (checkStr(tDept)) return true;
  for (const d of tDepts) {
    if (checkStr(d)) return true;
  }
  return false;
}

export default function SlotAssignmentModal({
  isOpen,
  mode = "create", // "create" | "edit"
  day = "Monday",
  time = "10:00",
  dayIso = null,
  availabilityRecords = [],
  initialTherapist = "",
  initialDepartment = "",
  initialSlotType = "OTA",
  childName = "",
  therapistsList = [],
  liveTherapists = [],
  onSave,
  onDelete,
  onClose,
  getTherapistOccupiedSlots,
  excludeScheduleId = null,
}) {
  // 1. Client-Side Deduplication (In-Memory Only)
  // Strips any local mock fallback array and deduplicates purely in JavaScript by _id / canonical name
  const uniqueTherapists = useMemo(() => {
    const list = [];
    const seenIds = new Set();
    const seenNames = new Set();

    const normalizeCanonicalName = (rawName) => {
      if (!rawName) return "";
      return String(rawName)
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    };

    // Process incoming liveTherapists from API/store first
    if (Array.isArray(liveTherapists) && liveTherapists.length > 0) {
      for (const t of liveTherapists) {
        if (!t || t.active === false) continue;
        const id = String(t._id || t.id || "");
        const name = String(t.name || t.therapistName || "").trim();
        if (!name) continue;

        const canonical = normalizeCanonicalName(name);
        if (id && seenIds.has(id)) continue;
        if (canonical && seenNames.has(canonical)) continue;

        if (id) seenIds.add(id);
        if (canonical) seenNames.add(canonical);

        list.push({
          id: id || canonical,
          name: name,
          department: t.department || "",
          departments: Array.isArray(t.departments) ? t.departments : (t.department ? [t.department] : []),
        });
      }
    }

    // Process any additional unique therapists from therapistsList
    if (Array.isArray(therapistsList) && therapistsList.length > 0) {
      for (const t of therapistsList) {
        const name = typeof t === "string" ? t.trim() : String(t?.name || t?.therapistName || "").trim();
        if (!name) continue;

        const canonical = normalizeCanonicalName(name);
        if (canonical && seenNames.has(canonical)) continue;

        seenNames.add(canonical);
        list.push({
          id: canonical,
          name: name,
          department: typeof t === "object" ? (t.department || "") : "",
          departments: typeof t === "object" && Array.isArray(t.departments) ? t.departments : [],
        });
      }
    }

    return list;
  }, [liveTherapists, therapistsList]);

  // Determine initial department
  const resolveInitialDepartment = () => {
    if (initialDepartment) return initialDepartment;
    if (initialTherapist) return getDefaultDiscipline(initialTherapist, liveTherapists);
    return DEPARTMENT_OPTIONS[0];
  };

  // State: Department is Field 1 (Top Dropdown)
  const [selectedDepartment, setSelectedDepartment] = useState(resolveInitialDepartment);
  // State: Therapist is Field 2 (Bottom Dropdown)
  const [selectedTherapist, setSelectedTherapist] = useState(initialTherapist || "");
  const [selectedSlotType, setSelectedSlotType] = useState(initialSlotType || "OTA");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // 3. Pure Client-Side Filtering: Filter deduplicated therapist list by selected department
  const filteredTherapists = useMemo(() => {
    if (!selectedDepartment) return uniqueTherapists;
    return uniqueTherapists.filter((t) =>
      therapistMatchesDepartment(t, selectedDepartment, liveTherapists)
    );
  }, [uniqueTherapists, selectedDepartment, liveTherapists]);

  // Synchronize on modal open / prop changes
  useEffect(() => {
    if (isOpen) {
      const initDept = initialDepartment || (initialTherapist ? getDefaultDiscipline(initialTherapist, liveTherapists) : DEPARTMENT_OPTIONS[0]);
      const matchedDept = DEPARTMENT_OPTIONS.find((d) => d.toLowerCase() === initDept.toLowerCase()) || initDept || DEPARTMENT_OPTIONS[0];

      setSelectedDepartment(matchedDept);

      const matching = uniqueTherapists.filter((t) =>
        therapistMatchesDepartment(t, matchedDept, liveTherapists)
      );

      if (initialTherapist && matching.some((m) => m.name.toLowerCase() === initialTherapist.toLowerCase())) {
        setSelectedTherapist(initialTherapist);
      } else if (matching.length > 0) {
        setSelectedTherapist(matching[0].name);
      } else {
        setSelectedTherapist(initialTherapist || uniqueTherapists[0]?.name || "");
      }

      setSelectedSlotType(initialSlotType || "OTA");
      setSaving(false);
      setDeleting(false);
    }
  }, [isOpen, initialTherapist, initialDepartment, initialSlotType, uniqueTherapists, liveTherapists]);

  // When Department (Field 1) changes: update department and adjust therapist (Field 2)
  const handleDepartmentChange = (newDept) => {
    setSelectedDepartment(newDept);
    const matching = uniqueTherapists.filter((t) =>
      therapistMatchesDepartment(t, newDept, liveTherapists)
    );
    if (matching.length > 0) {
      const isStillMatching = matching.some(
        (m) => m.name.toLowerCase() === selectedTherapist.toLowerCase()
      );
      if (!isStillMatching) {
        setSelectedTherapist(matching[0].name);
      }
    } else {
      setSelectedTherapist("");
    }
  };

  // Helper: check availability/conflict for a therapist on day + time
  const getTherapistAvailabilityStatus = (tName) => {
    if (!tName || !day || !time) return { isAvailable: true, labelSuffix: "" };
    const dayIdx = DAY_NAME_TO_INDEX[day] ?? 1;
    const isWorking = isTherapistAvailableOnDate(tName, dayIso, dayIdx, liveTherapists, availabilityRecords);

    let hasClash = false;
    if (typeof getTherapistOccupiedSlots === "function") {
      const occMap = getTherapistOccupiedSlots(tName, excludeScheduleId);
      const bookedChild = occMap[`${day}_${time}`];
      if (bookedChild) {
        const occString = typeof bookedChild === "string" ? bookedChild : bookedChild.child_name || bookedChild.childName || "";
        const isCurrentChild = childName && occString.toLowerCase().trim() === childName.toLowerCase().trim();
        if (!isCurrentChild && occString) {
          hasClash = true;
        }
      }
    }

    if (!isWorking || hasClash) {
      return { isAvailable: false, labelSuffix: " (Schedule Off / Slot Unavailable)" };
    }
    return { isAvailable: true, labelSuffix: "" };
  };

  // Availability preview for currently selected therapist
  const collisionInfo = useMemo(() => {
    if (!selectedTherapist || !day || !time) return null;
    const dayIdx = DAY_NAME_TO_INDEX[day] ?? 1;
    const isWorking = isTherapistAvailableOnDate(selectedTherapist, dayIso, dayIdx, liveTherapists, availabilityRecords);

    let clashName = null;
    let hasClash = false;

    if (typeof getTherapistOccupiedSlots === "function") {
      const occMap = getTherapistOccupiedSlots(selectedTherapist, excludeScheduleId);
      const bookedChild = occMap[`${day}_${time}`];
      if (bookedChild) {
        const occString = typeof bookedChild === "string" ? bookedChild : bookedChild.child_name || bookedChild.childName || "";
        const isCurrentChild = childName && occString.toLowerCase().trim() === childName.toLowerCase().trim();
        if (!isCurrentChild && occString) {
          hasClash = true;
          clashName = occString;
        }
      }
    }

    return {
      isWorking,
      hasClash,
      clashName,
    };
  }, [selectedTherapist, day, time, dayIso, availabilityRecords, liveTherapists, getTherapistOccupiedSlots, excludeScheduleId, childName]);

  if (!isOpen) return null;

  const handleSaveClick = async () => {
    if (saving) return;
    if (!selectedTherapist) {
      alert("Please select a therapist for this slot.");
      return;
    }
    setSaving(true);
    try {
      // Keep payload structure identical to preserve API contract
      await onSave({
        therapist: selectedTherapist,
        department: selectedDepartment,
        slotType: selectedSlotType,
      });
      onClose();
    } catch (err) {
      alert("Failed to save slot: " + (err?.message || "Unknown error"));
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClick = async () => {
    if (deleting) return;
    const confirmed = window.confirm(
      `⚠️ Remove Prescribed Slot?\n\n` +
      `Child: ${childName || "Child"}\n` +
      `Session: ${day} at ${time}\n` +
      `Therapist: ${selectedTherapist}\n` +
      `Department: ${selectedDepartment}\n\n` +
      `Are you sure you want to release this slot from routine?`
    );
    if (!confirmed) return;

    setDeleting(true);
    try {
      if (onDelete) {
        await onDelete();
      }
      onClose();
    } catch (err) {
      alert("Failed to delete slot: " + (err?.message || "Unknown error"));
    } finally {
      setDeleting(false);
    }
  };

  const calculateEndTime = (startStr) => {
    if (!startStr) return "";
    const [h, m] = startStr.split(":").map(Number);
    const date = new Date(2000, 0, 1, h, m);
    date.setMinutes(date.getMinutes() + 45);
    return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  };

  return (
    <div
      className="modal-backdrop"
      style={{
        position: "fixed",
        inset: 0,
        background: "rgba(15, 23, 42, 0.65)",
        display: "grid",
        placeItems: "center",
        zIndex: 1200,
        padding: 16,
        backdropFilter: "blur(3px)",
      }}
      onClick={onClose}
    >
      <div
        className="modal-card"
        style={{
          width: "min(520px, 96vw)",
          background: "var(--surface, #ffffff)",
          borderRadius: 14,
          boxShadow: "0 25px 50px -12px rgba(0, 0, 0, 0.25)",
          border: "1px solid var(--line, #e2e8f0)",
          overflow: "hidden",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            padding: "16px 20px",
            borderBottom: "1px solid var(--line, #e2e8f0)",
            background: "var(--surface-2, #f8fafc)",
          }}
        >
          <div>
            <h3 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "var(--text, #0f172a)" }}>
              {mode === "edit" ? "✏️ Edit Slot Assignment" : "➕ Assign Slot to Routine"}
            </h3>
            <div style={{ fontSize: 12, color: "var(--muted, #64748b)", marginTop: 2 }}>
              For <strong>{childName || "Child"}</strong> • {day} at {time} - {calculateEndTime(time)}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              border: "none",
              background: "transparent",
              fontSize: 20,
              cursor: "pointer",
              color: "var(--muted, #64748b)",
              padding: 4,
              lineHeight: 1,
            }}
            title="Close"
          >
            ✕
          </button>
        </div>

        {/* Modal Body */}
        <div style={{ padding: "20px", display: "flex", flexDirection: "column", gap: 16 }}>
          {/* Field 1 (Top Dropdown): Clinical Department */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)", marginBottom: 6 }}>
              🏥 Clinical Department
            </label>
            <select
              value={selectedDepartment}
              onChange={(e) => handleDepartmentChange(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1.5px solid var(--line, #cbd5e1)",
                background: "var(--surface, #ffffff)",
                fontSize: 13.5,
                fontWeight: 600,
                color: "var(--text, #0f172a)",
              }}
            >
              {DEPARTMENT_OPTIONS.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
              {!DEPARTMENT_OPTIONS.includes(selectedDepartment) && selectedDepartment && (
                <option value={selectedDepartment}>
                  {selectedDepartment}
                </option>
              )}
            </select>
          </div>

          {/* Field 2 (Bottom Dropdown): Assigned Therapist */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)", marginBottom: 6 }}>
              👤 Assigned Therapist
            </label>
            <select
              value={selectedTherapist}
              onChange={(e) => setSelectedTherapist(e.target.value)}
              disabled={filteredTherapists.length === 0}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: "1.5px solid var(--line, #cbd5e1)",
                background: "var(--surface, #ffffff)",
                fontSize: 13.5,
                fontWeight: 600,
                color: "var(--text, #0f172a)",
              }}
            >
              {filteredTherapists.length === 0 ? (
                <option value="" disabled>No therapists found for this department</option>
              ) : (
                filteredTherapists.map((t) => {
                  const { labelSuffix } = getTherapistAvailabilityStatus(t.name);
                  return (
                    <option key={t.id || t.name} value={t.name}>
                      {t.name}{labelSuffix}
                    </option>
                  );
                })
              )}
            </select>
          </div>

          {/* Booking Mode Dropdown */}
          <div>
            <label style={{ display: "block", fontSize: 12.5, fontWeight: 700, color: "var(--text, #334155)", marginBottom: 6 }}>
              🌐 Booking Mode / Slot Visibility
            </label>
            <select
              value={selectedSlotType}
              onChange={(e) => setSelectedSlotType(e.target.value)}
              style={{
                width: "100%",
                padding: "9px 12px",
                borderRadius: 8,
                border: selectedSlotType === "School" ? "1.5px solid #f59e0b" : "1.5px solid #10b981",
                background: selectedSlotType === "School" ? "#fffbeb" : "#ecfdf5",
                color: selectedSlotType === "School" ? "#b45309" : "#065f46",
                fontSize: 13,
                fontWeight: 700,
                cursor: "pointer",
              }}
            >
              <option value="OTA">🌐 OTA — Open to All / WhatsApp Bot Visible</option>
              <option value="School">🏫 School Hold — Admin Only (Hidden from WhatsApp)</option>
            </select>
          </div>

          {/* Live Conflict & Shift Preview Banner with Matrix Pill Preview */}
          {collisionInfo && (
            <div
              style={{
                padding: "10px 14px",
                borderRadius: 8,
                fontSize: 12,
                background: collisionInfo.hasClash
                  ? "#fef2f2"
                  : !collisionInfo.isWorking
                  ? "#fffbeb"
                  : "#f0fdf4",
                border: collisionInfo.hasClash
                  ? "1px solid #fecaca"
                  : !collisionInfo.isWorking
                  ? "1px solid #fde68a"
                  : "1px solid #bbf7d0",
                color: collisionInfo.hasClash
                  ? "#991b1b"
                  : !collisionInfo.isWorking
                  ? "#92400e"
                  : "#166534",
                display: "flex",
                flexDirection: "column",
                gap: 4,
              }}
            >
              <div style={{ fontWeight: 700, display: "flex", alignItems: "center", gap: 6 }}>
                <span>{collisionInfo.hasClash ? "⚠️" : !collisionInfo.isWorking ? "☕" : "✓"}</span>
                <span>
                  {collisionInfo.hasClash
                    ? `Conflict Warning: ${selectedTherapist} is already booked for "${collisionInfo.clashName}" at this time.`
                    : !collisionInfo.isWorking
                    ? `Shift Notice: ${selectedTherapist} is scheduled OFF on ${day}s.`
                    : `Slot is Available for ${selectedTherapist}.`}
                </span>
              </div>
              <div style={{ fontSize: 11, opacity: 0.9 }}>
                Matrix Pill Preview: <strong>{selectedTherapist || "No Therapist Selected"} • {selectedDepartment}</strong>
              </div>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div
          style={{
            display: "flex",
            justifyContent: mode === "edit" ? "space-between" : "flex-end",
            alignItems: "center",
            padding: "14px 20px",
            borderTop: "1px solid var(--line, #e2e8f0)",
            background: "var(--surface-2, #f8fafc)",
            gap: 10,
          }}
        >
          {mode === "edit" && (
            <Button
              variant="danger"
              onClick={handleDeleteClick}
              disabled={deleting || saving}
            >
              {deleting ? "Removing…" : "🗑️ Remove Slot"}
            </Button>
          )}
          <div style={{ display: "flex", gap: 10 }}>
            <Button variant="secondary" onClick={onClose} disabled={saving || deleting}>
              Cancel
            </Button>
            <Button
              onClick={handleSaveClick}
              disabled={saving || deleting || !selectedTherapist}
            >
              {saving ? "Saving…" : mode === "edit" ? "Save Changes" : "Assign Slot"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
