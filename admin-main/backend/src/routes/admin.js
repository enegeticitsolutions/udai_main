import { Router } from "express";
import { ObjectId } from "mongodb";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";
import {
  authenticateAdmin,
  createAdminUser,
  deleteAdminUser,
  listAdminUsers,
  resetCredentials,
  updateAdminUser,
} from "../services/adminAuthService.js";
import { createAdminRecord, deleteAdminRecord, getAdminBootstrap, updateAdminRecord, readRecords } from "../services/adminService.js";
import { upload } from "../middleware/upload.js";
import { uploadToSupabase } from "../lib/supabase.js";
import { config } from "../config.js";

import {
  getNewAdminWelcomeTemplate,
  getVolunteerApprovalTemplate,
  sendEmail,
} from "../services/emailService.js";
import {
  getAppointment,
  getAppointmentMetrics,
  listAppointments,
  subscribeToAppointmentEvents,
  updateAppointmentStatus,
  createDirectAdminBooking,
  deleteAppointment,
  listSlotOverrides,
  upsertSlotOverride,
  removeSlotOverride,
} from "../services/appointmentService.js";
import {
  listSchedules,
  createSchedule,
  updateSchedule,
  deleteSchedule,
  bulkUpsertSchedules,
  getReservedSlotsForDate,
  verifyParent,
  getDayOfWeekFromDate,
} from "../services/scheduleService.js";

export const adminRouter = Router();

adminRouter.post("/login", async (req, res, next) => {
  try {
    const { email = "", password = "" } = req.body ?? {};
    const user = await authenticateAdmin(String(email).trim(), String(password));

    if (!user) {
      res.status(401).json({ success: false, message: "Invalid admin credentials" });
      return;
    }

    const { password: _password, ...safeUser } = user;
    res.json({ success: true, data: safeUser, message: "Login successful" });
  } catch (error) {
    next(error);
  }
});

// Admin User Management Routes (Super Admin)
adminRouter.get("/users", async (_req, res, next) => {
  try {
    const users = await listAdminUsers();
    res.json({ success: true, data: users });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/users", async (req, res, next) => {
  try {
    const rawPassword = req.body?.password;
    const newUser = await createAdminUser(req.body ?? {});

    // Automatically send login ID & password to the new admin's email address
    let emailSent = false;
    try {
      const portalUrl = req.headers.origin || process.env.ADMIN_ORIGIN || "http://localhost:5191";
      await sendEmail({
        to: newUser.email,
        subject: "Welcome to UDAI Admin Portal - Your Login Credentials",
        html: getNewAdminWelcomeTemplate({
          name: newUser.name,
          email: newUser.email,
          password: rawPassword,
          role: newUser.role,
          permissions: newUser.permissions,
          portalUrl,
        }),
      });
      emailSent = true;
    } catch (emailErr) {
      console.warn("⚠️ Could not send welcome email to new admin:", emailErr.message);
    }

    res.status(201).json({
      success: true,
      data: newUser,
      message: emailSent
        ? `Admin created & login credentials sent to ${newUser.email}`
        : "Admin user created successfully",
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

adminRouter.put("/users/:id", async (req, res, next) => {
  try {
    const updatedUser = await updateAdminUser(req.params.id, req.body ?? {});

    // If password was updated by Super Admin, notify user
    if (req.body?.password) {
      try {
        const portalUrl = req.headers.origin || process.env.ADMIN_ORIGIN || "http://localhost:5191";
        await sendEmail({
          to: updatedUser.email,
          subject: "UDAI Admin Portal - Your Credentials Have Been Updated",
          html: getNewAdminWelcomeTemplate({
            name: updatedUser.name,
            email: updatedUser.email,
            password: req.body.password,
            role: updatedUser.role,
            permissions: updatedUser.permissions,
            portalUrl,
          }),
        });
      } catch (emailErr) {
        console.warn("⚠️ Could not send updated credentials email:", emailErr.message);
      }
    }

    res.json({ success: true, data: updatedUser, message: "Admin user updated successfully" });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

adminRouter.delete("/users/:id", async (req, res, next) => {
  try {
    const requesterEmail = req.headers["x-admin-email"] || req.query.requesterEmail || "";
    const result = await deleteAdminUser(req.params.id, requesterEmail);
    res.json({ success: true, message: result.message });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

// Self-Service Reset Credentials (Login ID & Password)
adminRouter.post("/reset-credentials", async (req, res, next) => {
  try {
    const updatedUser = await resetCredentials(req.body ?? {});
    res.json({ success: true, data: updatedUser, message: "Credentials updated successfully" });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message });
  }
});

adminRouter.get("/bootstrap", async (_req, res, next) => {
  try {
    const data = await getAdminBootstrap();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/appointments", async (req, res, next) => {
  try {
    const data = await listAppointments(req.query);
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/appointments/metrics", async (_req, res, next) => {
  try {
    const data = await getAppointmentMetrics();
    res.json({ success: true, data });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/appointments/events", async (req, res, next) => {
  try {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");
    res.flushHeaders();
    res.write(`event: ready\ndata: ${JSON.stringify({ connected: true })}\n\n`);

    const unsubscribe = await subscribeToAppointmentEvents((event) => {
      res.write(`event: appointment\ndata: ${JSON.stringify(event)}\n\n`);
    });
    const heartbeat = setInterval(() => res.write(": heartbeat\n\n"), 25_000);

    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
      res.end();
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/appointments/:id", async (req, res, next) => {
  try {
    const appointment = await getAppointment(req.params.id);
    if (!appointment) {
      res.status(404).json({ success: false, message: "Appointment not found" });
      return;
    }
    res.json({ success: true, data: appointment });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/appointments/:id/status", async (req, res, next) => {
  try {
    const bookingStatus = String(req.body?.bookingStatus ?? "").trim().toLowerCase();
    const appointment = await updateAppointmentStatus(req.params.id, bookingStatus);
    if (!appointment) {
      res.status(404).json({ success: false, message: "Appointment not found" });
      return;
    }
    res.json({ success: true, data: appointment, message: "Appointment status updated successfully" });
  } catch (error) {
    if (error.message === "Invalid booking status") {
      res.status(400).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
});

adminRouter.post("/appointments/direct-booking", async (req, res, next) => {
  try {
    const booking = await createDirectAdminBooking(req.body);
    res.status(201).json({
      success: true,
      data: booking,
      message: `Slot booked successfully for ${booking.patientName} (${booking.appointmentDate} ${booking.appointmentTime}) without payment.`,
    });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || "Failed to create direct booking" });
  }
});

adminRouter.delete("/appointments/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAppointment(req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Appointment not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Appointment deleted and slot released." });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/slot-overrides", async (req, res, next) => {
  try {
    const overrides = await listSlotOverrides(req.query);
    res.json({ success: true, data: overrides });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/slot-overrides", async (req, res, next) => {
  try {
    const saved = await upsertSlotOverride(req.body);
    res.status(201).json({ success: true, data: saved, message: "Slot override saved successfully." });
  } catch (error) {
    res.status(400).json({ success: false, message: error.message || "Failed to save slot override" });
  }
});

adminRouter.delete("/slot-overrides/:id", async (req, res, next) => {
  try {
    const removed = await removeSlotOverride(req.params.id);
    res.json({ success: true, removed, message: "Slot override removed." });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/subscribers", async (req, res, next) => {
  try {
    const email = String(req.body?.email ?? "").trim().toLowerCase();

    if (!email) {
      res.status(400).json({ success: false, message: "Email is required" });
      return;
    }

    const record = await createAdminRecord("subscribers", { email });
    res.status(201).json({ success: true, data: record, message: "Subscriber saved successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/contacts", async (req, res, next) => {
  try {
    const payload = {
      name: String(req.body?.name ?? "").trim(),
      email: String(req.body?.email ?? "").trim(),
      subject: String(req.body?.subject ?? "").trim(),
      website: String(req.body?.website ?? "").trim(),
      message: String(req.body?.message ?? "").trim(),
    };

    if (!payload.name || !payload.email || !payload.subject || !payload.message) {
      res.status(400).json({ success: false, message: "Name, email, subject, and message are required" });
      return;
    }

    const record = await createAdminRecord("contacts", payload);
    res.status(201).json({ success: true, data: record, message: "Contact message saved successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/subscribers/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("subscribers", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Subscriber not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Subscriber removed successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/contacts/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("contacts", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Contact message not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Contact message updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/contacts/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("contacts", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Contact message not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Contact message removed successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/inquiries/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("inquiries", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Inquiry not found" });
      return;
    }

    res.json({ success: true, data: updated, message: "Inquiry updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/volunteers/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("volunteers", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Volunteer request not found" });
      return;
    }

    res.json({ success: true, data: updated, message: "Volunteer request updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/approve-volunteer", async (req, res, next) => {
  try {
    const volunteer = req.body?.volunteer ?? req.body ?? {};
    const id = String(volunteer.id ?? "").trim();
    const email = String(volunteer.email ?? "").trim().toLowerCase();

    if (!id || !email) {
      res.status(400).json({ success: false, message: "Volunteer id and email are required" });
      return;
    }

    const approvedAt = new Date().toISOString();
    const updated = await updateAdminRecord("volunteers", id, {
      status: "approved",
      approvedAt,
    });

    if (!updated) {
      res.status(404).json({ success: false, message: "Volunteer request not found" });
      return;
    }

    try {
      await sendEmail({
        to: email,
        subject: "Your UDAI volunteer application has been approved",
        html: getVolunteerApprovalTemplate({ ...volunteer, ...updated }),
      });

      res.json({
        success: true,
        data: { ...updated, emailSent: true },
        message: "Volunteer approved and approval email sent successfully",
      });
    } catch (emailError) {
      console.error("Volunteer approval email failed:", emailError);
      res.status(202).json({
        success: true,
        data: { ...updated, emailSent: false },
        message: "Volunteer approved, but the approval email could not be sent. Please verify email settings and try again.",
      });
    }
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/orders", async (_req, res, next) => {
  try {
    const data = await readRecords("orders");
    res.json({ success: true, count: data.length, data });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/orders/:id", async (req, res, next) => {
  try {
    const records = await readRecords("orders");
    const targetId = String(req.params.id).trim();
    const order = records.find(
      (r) => String(r.id).trim() === targetId || String(r.orderNumber).trim() === targetId || String(r._id).trim() === targetId
    );
    if (!order) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    res.json({ success: true, data: order });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/orders", async (req, res, next) => {
  try {
    const payload = req.body ?? {};
    const record = await createAdminRecord("orders", {
      ...payload,
      createdAt: payload.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: record, message: "Order created successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/orders/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("orders", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }

    res.json({ success: true, data: updated, message: "Order updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/orders/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("orders", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Order not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Order removed successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/therapists", async (req, res, next) => {
  try {
    const payload = {
      name: String(req.body?.name ?? "").trim(),
      department: String(req.body?.department ?? "").trim(),
      role: String(req.body?.role ?? "").trim(),
      experience: String(req.body?.experience ?? "").trim(),
      image: String(req.body?.image ?? "").trim() || "/images/doctor2.png",
      active: req.body?.active !== false,
    };

    if (!payload.name || !payload.department || !payload.role || !payload.experience) {
      res.status(400).json({ success: false, message: "Name, department, role, and experience are required" });
      return;
    }

    const record = await createAdminRecord("therapists", payload);
    res.status(201).json({ success: true, data: record, message: "Therapist added successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/therapists/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("therapists", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Therapist not found" });
      return;
    }

    res.json({ success: true, data: updated, message: "Therapist updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/therapists/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("therapists", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Therapist not found" });
      return;
    }

    res.json({ success: true, data: deleted, message: "Therapist removed successfully" });
  } catch (error) {
    next(error);
  }
});

function slugify(text) {
  return String(text)
    .toLowerCase()
    .trim()
    .replace(/[^\w ]+/g, "")
    .replace(/ +/g, "-");
}

adminRouter.post("/upload", (req, res, next) => {
  upload.single("image")(req, res, async (err) => {
    if (err) {
      console.error("❌ Image upload middleware error:", err?.message || err);
      return res.status(400).json({
        success: false,
        message: err?.message || "Failed to upload image",
      });
    }

    try {
      if (!req.file) {
        res.status(400).json({ success: false, message: "No file uploaded" });
        return;
      }
      let fileUrl = "";
      try {
        if (config.supabaseUrl && (config.supabaseServiceRole || config.supabaseAnon)) {
          fileUrl = await uploadToSupabase(req.file.path, req.file.originalname, req.file.mimetype);
        } else {
          fileUrl = `/uploads/${req.file.filename}`;
        }
      } catch (supabaseErr) {
        console.warn("⚠️ Supabase upload failed, falling back to local file storage:", supabaseErr?.message || supabaseErr);
        fileUrl = `/uploads/${req.file.filename}`;
      }
      res.json({ success: true, url: fileUrl, message: "File uploaded successfully" });
    } catch (error) {
      next(error);
    }
  });
});

adminRouter.post("/products", async (req, res, next) => {
  try {
    const payload = req.body ?? {};
    if (!payload.title || payload.price === undefined || payload.price === null || payload.price === "" || !payload.image) {
      res.status(400).json({ success: false, message: "Title, price, and image are required" });
      return;
    }

    payload.price = Number(payload.price) || 0;
    if (payload.originalPrice !== undefined && payload.originalPrice !== null && payload.originalPrice !== "") {
      payload.originalPrice = Number(payload.originalPrice);
    }

    if (!payload.slug) {
      payload.slug = slugify(payload.title);
    }

    const record = await createAdminRecord("products", payload);
    res.status(201).json({ success: true, data: record, message: "Product added successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/products/:id", async (req, res, next) => {
  try {
    const updates = req.body ?? {};
    if (updates.title && !updates.slug) {
      updates.slug = slugify(updates.title);
    }
    const updated = await updateAdminRecord("products", req.params.id, updates);
    if (!updated) {
      res.status(404).json({ success: false, message: "Product not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Product updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/products/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("products", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Product not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Product removed successfully" });
  } catch (error) {
    next(error);
  }
});

function normalizeList(value) {
  if (Array.isArray(value)) {
    return value.map((item) => String(item).trim()).filter(Boolean);
  }

  return String(value ?? "")
    .split("\n")
    .map((item) => item.trim())
    .filter(Boolean);
}

function normalizeCareerPayload(body) {
  return {
    title: String(body?.title ?? "").trim(),
    department: String(body?.department ?? "").trim(),
    location: String(body?.location ?? "").trim(),
    type: String(body?.type ?? "").trim(),
    experience: String(body?.experience ?? "").trim(),
    description: String(body?.description ?? "").trim(),
    responsibilities: normalizeList(body?.responsibilities),
    requirements: normalizeList(body?.requirements),
    status: body?.status === "closed" ? "closed" : "open",
  };
}

adminRouter.post("/careers", async (req, res, next) => {
  try {
    const payload = normalizeCareerPayload(req.body);
    if (!payload.title || !payload.department || !payload.location || !payload.type || !payload.experience || !payload.description) {
      res.status(400).json({ success: false, message: "Complete all required career fields" });
      return;
    }

    const record = await createAdminRecord("careers", payload);
    res.status(201).json({ success: true, data: record, message: "Career added successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/careers/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("careers", req.params.id, normalizeCareerPayload(req.body));
    if (!updated) {
      res.status(404).json({ success: false, message: "Career not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Career updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/careers/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("careers", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Career not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Career removed successfully" });
  } catch (error) {
    next(error);
  }
});

function normalizeEventPayload(body) {
  return {
    title: String(body?.title ?? "").trim(),
    date: String(body?.date ?? "").trim(),
    time: String(body?.time ?? "").trim(),
    location: String(body?.location ?? "").trim(),
    description: String(body?.description ?? "").trim(),
    image: String(body?.image ?? "").trim() || "/images/project2.png",
    category: String(body?.category ?? "").trim() || "Community",
    attendees: Number(body?.attendees ?? 0) || 0,
    isRoadmap: Boolean(body?.isRoadmap),
  };
}

adminRouter.get("/events", async (_req, res, next) => {
  try {
    const events = await readRecords("events");
    res.json({ success: true, data: events });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/events", async (req, res, next) => {
  try {
    const payload = normalizeEventPayload(req.body);
    if (!payload.title || !payload.date) {
      res.status(400).json({ success: false, message: "Title and date are required" });
      return;
    }

    const record = await createAdminRecord("events", payload);
    res.status(201).json({ success: true, data: record, message: "Event created successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/events/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("events", req.params.id, normalizeEventPayload(req.body));
    if (!updated) {
      res.status(404).json({ success: false, message: "Event not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Event updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/events/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("events", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Event not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Event removed successfully" });
  } catch (error) {
    next(error);
  }
});

// ── Webhook Messages (WhatsApp Bot Records) ───────────────────────
adminRouter.get("/webhook/messages", async (_req, res, next) => {
  try {
    await connectMongoDb();
    if (isMongoConnected()) {
      const db = getMongoDb();
      const docs = await db.collection("webhookmessages").find({ source: { $ne: "admin_urgent_walkin" } }).sort({ receivedAt: -1 }).toArray();
      const mapped = docs.map((doc) => ({
        ...doc,
        id: doc._id ? doc._id.toString() : String(doc.id ?? ""),
      }));
      return res.json({ success: true, count: mapped.length, data: mapped });
    }
    res.json({ success: true, count: 0, data: [] });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/webhook/messages/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
    const {
      status,
      bookingStatus,
      appointmentDate,
      appointmentTime,
      assignedTherapist,
      concern,
      childName,
      parentName,
      age,
      paymentStatus,
      paymentMode,
      transactionId,
      sessionSchedule,
      statusNote,
      paidOnlineAmount,
      offlineDueAmount,
      offlinePaidAmount,
    } = req.body;

    const existingBefore = await db.collection("webhookmessages").findOne(filter);
    const prevStatus = String(existingBefore?.status || "").toLowerCase();
    const nextStatus = status !== undefined ? String(status).toLowerCase() : prevStatus;

    // Backend Guard: Prevent marking/modifying session checklist when booking is cancelled
    if (prevStatus === "cancelled" && nextStatus === "cancelled" && Array.isArray(sessionSchedule)) {
      return res.status(400).json({
        success: false,
        message: "Cannot update session checklist on a cancelled booking. Revert booking status first.",
      });
    }

    const updateData = {};
    if (status !== undefined) updateData.status = status;
    if (bookingStatus !== undefined) updateData.bookingStatus = bookingStatus;
    if (appointmentDate !== undefined) updateData.appointmentDate = appointmentDate;
    if (appointmentTime !== undefined) updateData.appointmentTime = appointmentTime;
    if (assignedTherapist !== undefined) updateData.assignedTherapist = assignedTherapist;
    if (concern !== undefined) updateData.concern = concern;
    if (childName !== undefined) updateData.childName = childName;
    if (parentName !== undefined) updateData.parentName = parentName;
    if (age !== undefined) updateData.age = String(age);
    if (paymentStatus !== undefined) updateData.paymentStatus = paymentStatus;
    if (paymentMode !== undefined) updateData.paymentMode = paymentMode;
    if (transactionId !== undefined) updateData.transactionId = transactionId;
    if (paidOnlineAmount !== undefined) updateData.paidOnlineAmount = Number(paidOnlineAmount);
    if (offlineDueAmount !== undefined) updateData.offlineDueAmount = Number(offlineDueAmount);
    if (offlinePaidAmount !== undefined) updateData.offlinePaidAmount = Number(offlinePaidAmount);
    if (Array.isArray(sessionSchedule)) updateData.sessionSchedule = sessionSchedule;
    updateData.updatedAt = new Date();

    const updateOp = { $set: updateData };
    if (status !== undefined || paymentStatus !== undefined || statusNote) {
      const logEntry = {
        action: status !== undefined ? `Status: ${prevStatus || "confirmed"} -> ${status}` : `Payment: ${paymentStatus}`,
        note: String(statusNote || "").trim(),
        at: new Date().toISOString(),
      };
      updateOp.$push = { auditLog: logEntry };
    }

    const result = await db.collection("webhookmessages").findOneAndUpdate(filter, updateOp, { returnDocument: "after" });

    // Also sync to appointments and chatbotsubmissions
    const doc = result.value || result;
    if (doc && doc.phone) {
      const cleanPhone = String(doc.phone).replace(/[^\d]/g, "");
      const last10 = cleanPhone.slice(-10);
      const phoneQueries = [doc.phone, cleanPhone];
      if (cleanPhone.length === 10) phoneQueries.push(`91${cleanPhone}`, `+91${cleanPhone}`);

      // Auto-credit Child Wallet when a PAID booking is cancelled
      const isNowCancelled = String(status || bookingStatus || "").toLowerCase() === "cancelled";
      const wasPaid = ["paid", "completed", "captured"].includes(
        String(existingBefore?.paymentStatus || doc?.paymentStatus || "").toLowerCase()
      );
      const creditAmount = Number(doc.feeCharged ?? doc.amount ?? existingBefore?.feeCharged ?? existingBefore?.amount ?? 0);
      if (isNowCancelled && wasPaid && !existingBefore?.walletCredited && creditAmount > 0 && last10.length === 10) {
        const nowIso = new Date().toISOString();
        await db.collection("childwallets").updateOne(
          { phone: last10 },
          {
            $inc: { balance: creditAmount },
            $set: {
              phone: last10,
              childName: doc.childName || existingBefore?.childName || "Child",
              ...(doc.razorpayPaymentId || existingBefore?.razorpayPaymentId
                ? { lastPaymentId: doc.razorpayPaymentId || existingBefore?.razorpayPaymentId }
                : {}),
              ...(doc.bookingId ? { lastBookingId: doc.bookingId } : {}),
              updatedAt: nowIso,
            },
            $setOnInsert: { createdAt: nowIso },
            $push: {
              transactions: {
                id: `WLT-CR-${Date.now()}`,
                type: "credit",
                amount: creditAmount,
                reason: `Cancelled paid booking (${doc.bookingId || doc._id})`,
                bookingId: doc.bookingId || String(doc._id),
                paymentId: doc.razorpayPaymentId || existingBefore?.razorpayPaymentId || "",
                createdAt: nowIso,
              },
            },
          },
          { upsert: true }
        );
        await db.collection("webhookmessages").updateOne(filter, { $set: { walletCredited: true } });
        doc.walletCredited = true;
      }

      try {
        const apptFilter = doc.bookingId
          ? { bookingId: doc.bookingId }
          : { phoneNumber: { $in: phoneQueries } };
        await db.collection("appointments").updateMany(
          apptFilter,
          {
            $set: {
              ...(paymentStatus ? { paymentStatus } : {}),
              ...(status ? { bookingStatus: status } : {}),
              ...(bookingStatus ? { bookingStatus } : {}),
              ...(appointmentDate ? { appointmentDate } : {}),
              ...(appointmentTime ? { appointmentTime } : {}),
              ...(assignedTherapist ? { therapistName: assignedTherapist } : {}),
              ...(transactionId ? { transactionId } : {}),
              ...(Array.isArray(sessionSchedule) ? { sessionSchedule } : {}),
              updatedAt: new Date().toISOString(),
            },
          }
        );
      } catch (aptErr) {
        console.warn("admin.js appointments sync error:", aptErr.message);
      }

      // Send WhatsApp template notification on Cancel or Reschedule
      const isCancelNow = String(status || bookingStatus || "").toLowerCase() === "cancelled";
      const wasAlreadyCancelled = String(existingBefore?.status || "").toLowerCase() === "cancelled";
      const isRescheduleNow =
        String(status || bookingStatus || "").toLowerCase() === "rescheduled" ||
        (Array.isArray(sessionSchedule) && sessionSchedule.some((s) => s?.rescheduled));

      if ((isCancelNow && !wasAlreadyCancelled) || isRescheduleNow) {
        const notifyUrls = [
          process.env.MAIN_BACKEND_URL,
          "http://127.0.0.1:4000",
          "https://api.udairehab.org",
        ].filter(Boolean);

        let slotLabel = `${doc.appointmentDate || ""} ${doc.appointmentTime || ""}`.trim() || "Scheduled Slot";
        let therapistOrReason = isCancelNow
          ? "Cancelled by clinic admin"
          : doc.assignedTherapist || "Assigned Therapist";

        if (isRescheduleNow && Array.isArray(sessionSchedule)) {
          const changedSlot = sessionSchedule.find((s) => s?.rescheduled) || sessionSchedule[0];
          if (changedSlot) {
            slotLabel = `${changedSlot.date || ""} ${changedSlot.time || ""}`.trim() || slotLabel;
            therapistOrReason = changedSlot.therapistName || therapistOrReason;
          }
        }

        const waPayload = {
          type: isCancelNow ? "cancelled" : "rescheduled",
          phone: last10.length === 10 ? `91${last10}` : doc.phone,
          parentName: doc.parentName || "Parent",
          childName: doc.childName || "Child",
          department: doc.department || doc.service || "Therapy",
          dateTime: slotLabel,
          reasonOrTherapist: therapistOrReason,
          bookingId: `${doc.bookingId || doc._id}-${Date.now()}`,
        };

        (async () => {
          for (const base of notifyUrls) {
            try {
              const r = await fetch(`${base.replace(/\/$/, "")}/api/availability/notify-booking-status`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(waPayload),
              });
              if (r.ok) break;
            } catch {
              // try next URL
            }
          }
        })();
      }
    }

    res.json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
});

// ── 1-Click WhatsApp Reminder Endpoint (Session / Payment Pending) ─────────
adminRouter.post("/webhook/messages/:id/send-reminder", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
    const doc = await db.collection("webhookmessages").findOne(filter);
    if (!doc) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    const rawPhone = doc.phone || doc.rawData?.customerNumber || "";
    const last10 = String(rawPhone).replace(/\D/g, "").slice(-10);
    if (last10.length !== 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit parent phone not found on this booking" });
    }

    const type = req.body?.type === "payment_reminder" ? "payment_reminder" : "appointment_reminder";
    const slotLabel = `${doc.appointmentDate || ""} ${doc.appointmentTime || ""}`.trim() || "Scheduled Slot";
    const feeVal = doc.feeCharged ?? doc.amount ?? 800;
    const waPayload = {
      type,
      phone: `91${last10}`,
      parentName: doc.parentName || "Parent",
      childName: doc.childName || "Child",
      department: doc.department || doc.service || "Therapy",
      dateTime: slotLabel,
      amount: `₹${feeVal}`,
      bookingId: `${doc.bookingId || doc._id}-${Date.now()}`,
    };

    const notifyUrls = [
      process.env.MAIN_BACKEND_URL,
      "http://127.0.0.1:4000",
      "https://api.udairehab.org",
    ].filter(Boolean);

    let lastErr = "Could not reach WhatsApp service";
    for (const base of notifyUrls) {
      try {
        const r = await fetch(`${base.replace(/\/$/, "")}/api/availability/notify-booking-status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(waPayload),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j?.success) {
          return res.json({
            success: true,
            message:
              type === "payment_reminder"
                ? `Payment reminder sent to 91${last10}`
                : `Session reminder sent to 91${last10}`,
            data: j.data,
          });
        }
        lastErr = j?.message || j?.data?.error || `HTTP ${r.status}`;
      } catch (err) {
        lastErr = err?.message || lastErr;
      }
    }

    return res.status(502).json({ success: false, message: lastErr });
  } catch (error) {
    next(error);
  }
});

// ── Collect Remaining Offline Balance ──────────────────────────────────────
adminRouter.post("/webhook/messages/:id/collect-offline", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
    const doc = await db.collection("webhookmessages").findOne(filter);
    if (!doc) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    const totalFee = Number(doc.feeCharged ?? doc.amount ?? 0);
    const paidOnline = Number(doc.paidOnlineAmount ?? 0);
    const prevOfflinePaid = Number(doc.offlinePaidAmount ?? 0);
    const currentDue = Number(
      doc.offlineDueAmount !== undefined
        ? doc.offlineDueAmount
        : Math.max(0, totalFee - paidOnline - prevOfflinePaid)
    );
    const collectAmt = Number(req.body?.collectedAmount ?? currentDue);
    if (!collectAmt || collectAmt <= 0) {
      return res.status(400).json({ success: false, message: "No offline due remaining to collect" });
    }

    const newOfflinePaid = prevOfflinePaid + collectAmt;
    const newDue = Math.max(0, currentDue - collectAmt);
    const nextPayStatus = newDue === 0 ? "paid" : "partial";
    const payMode = String(req.body?.paymentMode || (paidOnline > 0 ? "online+offline" : "offline"));
    const nowIso = new Date().toISOString();

    const patch = {
      offlinePaidAmount: newOfflinePaid,
      offlineDueAmount: newDue,
      paymentStatus: nextPayStatus,
      paymentMode: payMode,
      updatedAt: new Date(),
    };

    const updated = await db.collection("webhookmessages").findOneAndUpdate(
      filter,
      {
        $set: patch,
        $push: {
          auditLog: {
            action: `Offline Paid: ₹${collectAmt} (${payMode})`,
            note: newDue === 0 ? "Full balance settled" : `Remaining due: ₹${newDue}`,
            at: nowIso,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (doc.bookingId) {
      await db.collection("appointments").updateMany(
        { bookingId: doc.bookingId },
        { $set: { ...patch, updatedAt: nowIso } }
      );
    }

    res.json({ success: true, data: updated.value || updated });
  } catch (error) {
    next(error);
  }
});

// ── Dynamic Coupons CRUD Endpoints ─────────────────────────────────────────
adminRouter.get("/coupons", async (_req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.json({ success: true, data: [] });
    const db = getMongoDb();
    const docs = await db.collection("coupons").find({}).sort({ createdAt: -1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/coupons", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const { code, discountType, discountValue, description, minAmount, expiresAt, isActive, autoApply } = req.body || {};
    const cleanCode = String(code || "").trim().toUpperCase();
    const numVal = Number(discountValue);
    if (!cleanCode || !numVal || numVal <= 0) {
      return res.status(400).json({ success: false, message: "Valid coupon code and positive discountValue required" });
    }
    const db = getMongoDb();
    const now = new Date();
    const type =
      discountType === "percent" || discountType === "per_session" ? discountType : "flat";
    if (type === "percent" && numVal > 100) {
      return res.status(400).json({ success: false, message: "Percentage discount cannot exceed 100" });
    }
    await db.collection("coupons").updateOne(
      { code: cleanCode },
      {
        $set: {
          code: cleanCode,
          discountType: type,
          discountValue: numVal,
          description: String(description || "").trim(),
          minAmount: Number(minAmount || 0),
          expiresAt: String(expiresAt || "").trim(),
          isActive: isActive !== false,
          autoApply: Boolean(autoApply),
          updatedAt: now,
        },
        $setOnInsert: { usageCount: 0, createdAt: now },
      },
      { upsert: true }
    );
    const docs = await db.collection("coupons").find({}).sort({ createdAt: -1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/coupons/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { code: String(id).toUpperCase() };
    const { isActive, autoApply, discountType, discountValue, description, minAmount, expiresAt } = req.body || {};
    const updateData = { updatedAt: new Date() };
    if (isActive !== undefined) updateData.isActive = Boolean(isActive);
    if (autoApply !== undefined) updateData.autoApply = Boolean(autoApply);
    if (discountType !== undefined)
      updateData.discountType =
        discountType === "percent" || discountType === "per_session" ? discountType : "flat";
    if (discountValue !== undefined) updateData.discountValue = Number(discountValue);
    if (description !== undefined) updateData.description = String(description).trim();
    if (minAmount !== undefined) updateData.minAmount = Number(minAmount || 0);
    if (expiresAt !== undefined) updateData.expiresAt = String(expiresAt || "").trim();

    const updated = await db.collection("coupons").findOneAndUpdate(filter, { $set: updateData }, { returnDocument: "after" });
    const doc = updated.value || updated;
    if (!doc) return res.status(404).json({ success: false, message: "Coupon not found" });
    res.json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/coupons/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { code: String(id).toUpperCase() };
    await db.collection("coupons").deleteOne(filter);
    res.json({ success: true, message: "Coupon deleted" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/webhook/messages/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
    const existingDoc = await db.collection("webhookmessages").findOne(filter);
    await db.collection("webhookmessages").deleteOne(filter);
    if (existingDoc?.bookingId) {
      await Promise.all([
        db.collection("appointments").deleteMany({ bookingId: existingDoc.bookingId }),
        db.collection("routineBookings").deleteMany({ bookingId: existingDoc.bookingId }),
      ]);
    }
    res.json({ success: true, message: "Record deleted successfully" });
  } catch (error) {
    next(error);
  }
});

// ── Child Wallet / Credit Endpoints ────────────────────────────────────────
adminRouter.get("/wallets", async (_req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.json({ success: true, data: [] });
    const db = getMongoDb();
    const docs = await db.collection("childwallets").find({}).sort({ updatedAt: -1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});

// ── Dedicated Walk-in / Urgent Bookings CRUD ────────────────────────────────
adminRouter.get("/walkin-bookings", async (_req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) return res.json({ success: true, count: 0, data: [] });
    const docs = await db.collection("walkinbookings").find({}).sort({ createdAt: -1 }).toArray();
    const mapped = docs.map((d) => ({ ...d, id: d._id ? d._id.toString() : String(d.id ?? "") }));
    res.json({ success: true, count: mapped.length, data: mapped });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/walkin-bookings/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) return res.status(503).json({ success: false, message: "Database unavailable" });
    const { id } = req.params;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { bookingId: id };
    const existing = await db.collection("walkinbookings").findOne(filter);
    if (!existing) return res.status(404).json({ success: false, message: "Walk-in booking not found" });

    const patch = { updatedAt: new Date().toISOString() };
    const apptPatch = { updatedAt: patch.updatedAt };
    if (req.body?.status) {
      patch.status = String(req.body.status).trim().toLowerCase();
      apptPatch.bookingStatus = patch.status;
    }
    if (req.body?.paymentStatus) {
      patch.paymentStatus = String(req.body.paymentStatus).trim().toLowerCase();
      apptPatch.paymentStatus = patch.paymentStatus;
      if (patch.paymentStatus === "completed" || patch.paymentStatus === "paid") {
        patch.paidOnlineAmount = Number(existing.fee || existing.totalAmount || 0);
        patch.offlineDueAmount = 0;
      }
    }
    if (req.body?.paymentMethod) {
      patch.paymentMethod = String(req.body.paymentMethod).trim().toLowerCase();
    }

    await db.collection("walkinbookings").updateOne(filter, { $set: patch });
    if (existing.bookingId) {
      await db.collection("appointments").updateMany({ bookingId: existing.bookingId }, { $set: apptPatch });
    }
    const updated = await db.collection("walkinbookings").findOne(filter);
    res.json({ success: true, data: { ...updated, id: updated._id.toString() } });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/walkin-bookings/:id", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) return res.status(503).json({ success: false, message: "Database unavailable" });
    const { id } = req.params;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { bookingId: id };
    const existing = await db.collection("walkinbookings").findOne(filter);
    if (!existing) return res.status(404).json({ success: false, message: "Walk-in booking not found" });

    await db.collection("walkinbookings").deleteOne(filter);
    if (existing.bookingId) {
      await db.collection("appointments").deleteMany({ bookingId: existing.bookingId });
    }
    res.json({ success: true, message: "Walk-in booking deleted" });
  } catch (error) {
    next(error);
  }
});

// ── Live Free Slots Lookup for Admin Reschedule Modal ───────────────────────
adminRouter.get("/availability/free-slots", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const therapist = String(req.query.therapist || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, slots: [] });
    }

    // 1. Check active clinicHolidays
    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        slots: [],
      });
    }

    // 2. Determine day of week & clinic timings
    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        slots: [],
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    // Filter past IST slots if date is today
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    // 3. Check occupied times for selected therapist (or general) across appointments & childSchedules
    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const busySet = new Set();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    for (const a of activeAppts) {
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      if (!targetNorm || !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm)) {
        if (a.appointmentTime) busySet.add(String(a.appointmentTime).trim());
      }
    }

    if (targetNorm) {
      for (const collName of ["childSchedules", "childschedules"]) {
        const scheds = await db.collection(collName).find({ status: { $regex: /^active$/i } }).toArray().catch(() => []);
        for (const sc of scheds) {
          const slotsArr = Array.isArray(sc.recurring_slots) ? sc.recurring_slots : [];
          for (const sl of slotsArr) {
            const slDay = String(sl.day_of_week || sl.dayOfWeek || "").trim().toLowerCase();
            if (slDay !== dayOfWeek.toLowerCase()) continue;
            const slTher = normT(sl.therapist_id || sl.therapistId || sl.therapist_name || sc.therapist_id);
            if (slTher && (slTher === targetNorm || slTher.includes(targetNorm) || targetNorm.includes(slTher))) {
              const st = String(sl.start_time || sl.startTime || "").trim();
              if (st) busySet.add(st);
            }
          }
        }
      }
    }

    const finalSlots = candidateTimes
      .filter((t) => (date !== todayIST ? true : toMins(t) > nowMinsIST))
      .map((t) => ({
        time: t,
        available: !busySet.has(t),
      }));

    res.json({ success: true, closed: false, dayOfWeek, slots: finalSlots });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});

// ── Live Free Slots Lookup for Admin Reschedule Modal ───────────────────────
adminRouter.get("/availability/free-slots", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const therapist = String(req.query.therapist || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, slots: [] });
    }

    // 1. Check active clinicHolidays
    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        slots: [],
      });
    }

    // 2. Determine day of week & clinic timings
    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        slots: [],
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    // Filter past IST slots if date is today
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    // 3. Check occupied times for selected therapist (or general) across appointments & childSchedules
    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const busySet = new Set();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    for (const a of activeAppts) {
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      if (!targetNorm || !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm)) {
        if (a.appointmentTime) busySet.add(String(a.appointmentTime).trim());
      }
    }

    if (targetNorm) {
      for (const collName of ["childSchedules", "childschedules"]) {
        const scheds = await db.collection(collName).find({ status: { $regex: /^active$/i } }).toArray().catch(() => []);
        for (const sc of scheds) {
          const slotsArr = Array.isArray(sc.recurring_slots) ? sc.recurring_slots : [];
          for (const sl of slotsArr) {
            const slDay = String(sl.day_of_week || sl.dayOfWeek || "").trim().toLowerCase();
            if (slDay !== dayOfWeek.toLowerCase()) continue;
            const slTher = normT(sl.therapist_id || sl.therapistId || sl.therapist_name || sc.therapist_id);
            if (slTher && (slTher === targetNorm || slTher.includes(targetNorm) || targetNorm.includes(slTher))) {
              const st = String(sl.start_time || sl.startTime || "").trim();
              if (st) busySet.add(st);
            }
          }
        }
      }
    }

    const finalSlots = candidateTimes
      .filter((t) => (date !== todayIST ? true : toMins(t) > nowMinsIST))
      .map((t) => ({
        time: t,
        available: !busySet.has(t),
      }));

    res.json({ success: true, closed: false, dayOfWeek, slots: finalSlots });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/wallets/credit", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const { phone, childName, amount, reason } = req.body || {};
    const last10 = String(phone || "").replace(/\D/g, "").slice(-10);
    const numAmount = Number(amount);
    if (last10.length !== 10 || !numAmount || numAmount <= 0) {
      return res.status(400).json({ success: false, message: "Valid 10-digit phone and positive amount required" });
    }
    const db = getMongoDb();
    const nowIso = new Date().toISOString();
    const result = await db.collection("childwallets").findOneAndUpdate(
      { phone: last10 },
      {
        $inc: { balance: numAmount },
        $set: {
          phone: last10,
          ...(childName ? { childName } : {}),
          updatedAt: nowIso,
        },
        $setOnInsert: { createdAt: nowIso },
        $push: {
          transactions: {
            id: `WLT-CR-${Date.now()}`,
            type: "credit",
            amount: numAmount,
            reason: reason || "Admin manual credit",
            createdAt: nowIso,
          },
        },
      },
      { upsert: true, returnDocument: "after" }
    );
    res.json({ success: true, data: result.value || result });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/wallets/refund", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const { phone, amount, mode = "manual", reason } = req.body || {};
    const last10 = String(phone || "").replace(/\D/g, "").slice(-10);
    const db = getMongoDb();
    const wallet = await db.collection("childwallets").findOne({ phone: last10 });
    if (!wallet || Number(wallet.balance || 0) <= 0) {
      return res.status(400).json({ success: false, message: "No wallet balance available to refund" });
    }

    const refundAmount = Math.min(Number(amount || wallet.balance), Number(wallet.balance));
    if (!refundAmount || refundAmount <= 0) {
      return res.status(400).json({ success: false, message: "Refund amount must be greater than 0" });
    }

    let razorpayRefundId = "";
    if (mode === "razorpay") {
      const paymentId = wallet.lastPaymentId;
      const keyId = process.env.RAZORPAY_KEY_ID;
      const keySecret = process.env.RAZORPAY_KEY_SECRET;
      if (!paymentId) {
        return res.status(400).json({ success: false, message: "No Razorpay payment ID linked to this wallet. Use Manual Refund instead." });
      }
      if (!keyId || !keySecret) {
        return res.status(400).json({ success: false, message: "Razorpay credentials not configured on admin backend." });
      }
      const auth = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
      const rzpRes = await fetch(`https://api.razorpay.com/v1/payments/${encodeURIComponent(paymentId)}/refund`, {
        method: "POST",
        headers: {
          Authorization: `Basic ${auth}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          amount: Math.round(refundAmount * 100),
          notes: { reason: reason || "Admin wallet refund", phone: last10 },
        }),
      });
      const rzpData = await rzpRes.json().catch(() => ({}));
      if (!rzpRes.ok) {
        return res.status(400).json({
          success: false,
          message: rzpData?.error?.description || "Razorpay refund failed",
        });
      }
      razorpayRefundId = rzpData.id || "";
    }

    const nowIso = new Date().toISOString();
    const updated = await db.collection("childwallets").findOneAndUpdate(
      { phone: last10 },
      {
        $inc: { balance: -refundAmount },
        $set: { updatedAt: nowIso },
        $push: {
          transactions: {
            id: razorpayRefundId || `WLT-RF-${Date.now()}`,
            type: "refund",
            amount: refundAmount,
            mode,
            reason: reason || (mode === "razorpay" ? "Razorpay Refund" : "Manual Refund (Cash/UPI)"),
            refundId: razorpayRefundId,
            createdAt: nowIso,
          },
        },
      },
      { returnDocument: "after" }
    );

    if (wallet.lastBookingId) {
      await db.collection("webhookmessages").updateMany(
        { bookingId: wallet.lastBookingId },
        { $set: { paymentStatus: "refunded", updatedAt: new Date() } }
      );
    }

    res.json({ success: true, data: updated.value || updated, refundId: razorpayRefundId });
  } catch (error) {
    next(error);
  }
});

// ── Availability Manager Endpoints ────────────────────────────────
adminRouter.get("/availability", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const { startDate, endDate, date, department } = req.query;
    const filter = {};
    if (date) filter.date = String(date).trim();
    else if (startDate && endDate) filter.date = { $gte: String(startDate).trim(), $lte: String(endDate).trim() };
    else if (startDate) filter.date = { $gte: String(startDate).trim() };
    if (department) filter.department = String(department).trim();

    const records = await db.collection("availabilities").find(filter).toArray();
    res.json({ success: true, count: records.length, data: records });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/availability/toggle", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const { therapistName, department, date, isAvailable } = req.body;
    if (!therapistName || !date) {
      return res.status(400).json({ success: false, message: "therapistName and date are required" });
    }
    const cleanDate = String(date).trim();
    const cleanName = String(therapistName).trim();
    const cleanDept = String(department || "").trim();
    const availableVal = isAvailable === undefined ? true : Boolean(isAvailable);

    await db.collection("availabilities").updateOne(
      { therapistName: cleanName, date: cleanDate },
      {
        $set: {
          therapistName: cleanName,
          department: cleanDept,
          date: cleanDate,
          isAvailable: availableVal,
          updatedAt: new Date(),
        },
      },
      { upsert: true }
    );

    const doc = await db.collection("availabilities").findOne({ therapistName: cleanName, date: cleanDate });
    res.json({ success: true, data: doc });
  } catch (error) {
    next(error);
  }
});

// ── 1-Click WhatsApp Reminder Endpoint (Session / Payment Pending) ─────────
adminRouter.post("/webhook/messages/:id/send-reminder", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const id = req.params.id;
    const filter = ObjectId.isValid(id) ? { _id: new ObjectId(id) } : { id };
    const doc = await db.collection("webhookmessages").findOne(filter);
    if (!doc) {
      return res.status(404).json({ success: false, message: "Booking not found" });
    }

    const rawPhone = doc.phone || doc.rawData?.customerNumber || "";
    const last10 = String(rawPhone).replace(/\D/g, "").slice(-10);
    if (last10.length !== 10) {
      return res.status(400).json({ success: false, message: "Valid 10-digit parent phone not found on this booking" });
    }

    const type = req.body?.type === "payment_reminder" ? "payment_reminder" : "appointment_reminder";
    const slotLabel = `${doc.appointmentDate || ""} ${doc.appointmentTime || ""}`.trim() || "Scheduled Slot";
    const feeVal = doc.feeCharged ?? doc.amount ?? 800;
    const waPayload = {
      type,
      phone: `91${last10}`,
      parentName: doc.parentName || "Parent",
      childName: doc.childName || "Child",
      department: doc.department || doc.service || "Therapy",
      dateTime: slotLabel,
      amount: `₹${feeVal}`,
      bookingId: `${doc.bookingId || doc._id}-${Date.now()}`,
    };

    const notifyUrls = [
      process.env.MAIN_BACKEND_URL,
      "http://127.0.0.1:4000",
      "https://api.udairehab.org",
    ].filter(Boolean);

    let lastErr = "Could not reach WhatsApp service";
    for (const base of notifyUrls) {
      try {
        const r = await fetch(`${base.replace(/\/$/, "")}/api/availability/notify-booking-status`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(waPayload),
        });
        const j = await r.json().catch(() => ({}));
        if (r.ok && j?.success) {
          return res.json({
            success: true,
            message:
              type === "payment_reminder"
                ? `Payment reminder sent to 91${last10}`
                : `Session reminder sent to 91${last10}`,
            data: j.data,
          });
        }
        lastErr = j?.message || j?.data?.error || `HTTP ${r.status}`;
      } catch (err) {
        lastErr = err?.message || lastErr;
      }
    }

    return res.status(502).json({ success: false, message: lastErr });
  } catch (error) {
    next(error);
  }
});


// ── Day-Wise Clinic Timings (Mon–Sun) ─────────────────────────
const DEFAULT_CLINIC_TIMINGS = [
  { dayOfWeek: "Monday", dayIndex: 1, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Tuesday", dayIndex: 2, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Wednesday", dayIndex: 3, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Thursday", dayIndex: 4, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Friday", dayIndex: 5, isOpen: true, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Saturday", dayIndex: 6, isOpen: true, startTime: "10:00", endTime: "15:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
  { dayOfWeek: "Sunday", dayIndex: 0, isOpen: false, startTime: "10:00", endTime: "17:00", slotDurationMinutes: 45, lunchStart: "13:00", lunchEnd: "13:30" },
];
const TIMING_DAY_ORDER = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

function normalizeTimingKey(rawName) {
  const s = String(rawName || "").trim();
  if (!s || s === "CLINIC_DEFAULT") return "CLINIC_DEFAULT";
  const cleaned = s.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
  if (cleaned.includes("nikki")) return "nikki";
  if (cleaned.includes("harsimran")) return "harsimran";
  return cleaned;
}

adminRouter.get("/availability/clinic-timings", async (req, res, next) => {
  try {
    const targetKey = normalizeTimingKey(req.query?.therapistName || "CLINIC_DEFAULT");
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.json({ success: true, data: DEFAULT_CLINIC_TIMINGS });
    }
    const db = getMongoDb();
    const col = db.collection("clinictimings");
    const query =
      targetKey === "CLINIC_DEFAULT"
        ? { $or: [{ therapistName: "CLINIC_DEFAULT" }, { therapistName: { $exists: false } }] }
        : { therapistName: targetKey };
    let docs = await col.find(query).toArray();
    if (!docs || docs.length === 0) {
      if (targetKey === "CLINIC_DEFAULT") {
        const now = new Date();
        await col.insertMany(DEFAULT_CLINIC_TIMINGS.map((d) => ({ ...d, therapistName: "CLINIC_DEFAULT", createdAt: now, updatedAt: now })));
      }
      docs = DEFAULT_CLINIC_TIMINGS.map((d) => ({ ...d, therapistName: targetKey }));
    }
    const sorted = [...docs].sort((a, b) => TIMING_DAY_ORDER.indexOf(a.dayOfWeek) - TIMING_DAY_ORDER.indexOf(b.dayOfWeek));
    res.json({ success: true, data: sorted });
  } catch (error) {
    next(error);
  }
});

adminRouter.put("/availability/clinic-timings", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) {
      return res.status(500).json({ success: false, message: "Database not connected" });
    }
    const db = getMongoDb();
    const col = db.collection("clinictimings");
    await col.dropIndex("dayOfWeek_1").catch(() => {});
    const targetKey = normalizeTimingKey(req.body?.therapistName || "CLINIC_DEFAULT");
    const entries = Array.isArray(req.body?.timings) ? req.body.timings : Array.isArray(req.body) ? req.body : [];
    const now = new Date();
    for (const item of entries) {
      const def = DEFAULT_CLINIC_TIMINGS.find((d) => d.dayOfWeek === item.dayOfWeek);
      if (!def) continue;
      await col.updateOne(
        { therapistName: targetKey, dayOfWeek: def.dayOfWeek },
        {
          $set: {
            therapistName: targetKey,
            dayOfWeek: def.dayOfWeek,
            dayIndex: def.dayIndex,
            isOpen: Boolean(item.isOpen),
            startTime: String(item.startTime || def.startTime).trim(),
            endTime: String(item.endTime || def.endTime).trim(),
            slotDurationMinutes: Math.max(15, Number(item.slotDurationMinutes) || def.slotDurationMinutes),
            lunchStart: item.lunchStart ? String(item.lunchStart).trim() : null,
            lunchEnd: item.lunchEnd ? String(item.lunchEnd).trim() : null,
            updatedAt: now,
          },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true }
      );
    }
    const docs = await col.find({ therapistName: targetKey }).toArray();
    const sorted = [...docs].sort((a, b) => TIMING_DAY_ORDER.indexOf(a.dayOfWeek) - TIMING_DAY_ORDER.indexOf(b.dayOfWeek));
    res.json({ success: true, data: sorted });
  } catch (error) {
    next(error);
  }
});

adminRouter.get("/availability/holidays", async (_req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.json({ success: true, data: [] });
    const db = getMongoDb();
    const docs = await db.collection("clinicholidays").find({}).sort({ date: 1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

// ── Live Free Slots Lookup for Admin Reschedule Modal ───────────────────────
adminRouter.get("/availability/free-slots", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const therapist = String(req.query.therapist || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, slots: [] });
    }

    // 1. Check active clinicHolidays
    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        slots: [],
      });
    }

    // 2. Determine day of week & clinic timings
    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        slots: [],
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    // Filter past IST slots if date is today
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    // 3. Check occupied times for selected therapist (or general) across appointments & childSchedules
    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const busySet = new Set();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    for (const a of activeAppts) {
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      if (!targetNorm || !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm)) {
        if (a.appointmentTime) busySet.add(String(a.appointmentTime).trim());
      }
    }

    if (targetNorm) {
      for (const collName of ["childSchedules", "childschedules"]) {
        const scheds = await db.collection(collName).find({ status: { $regex: /^active$/i } }).toArray().catch(() => []);
        for (const sc of scheds) {
          const slotsArr = Array.isArray(sc.recurring_slots) ? sc.recurring_slots : [];
          for (const sl of slotsArr) {
            const slDay = String(sl.day_of_week || sl.dayOfWeek || "").trim().toLowerCase();
            if (slDay !== dayOfWeek.toLowerCase()) continue;
            const slTher = normT(sl.therapist_id || sl.therapistId || sl.therapist_name || sc.therapist_id);
            if (slTher && (slTher === targetNorm || slTher.includes(targetNorm) || targetNorm.includes(slTher))) {
              const st = String(sl.start_time || sl.startTime || "").trim();
              if (st) busySet.add(st);
            }
          }
        }
      }
    }

    const finalSlots = candidateTimes
      .filter((t) => (date !== todayIST ? true : toMins(t) > nowMinsIST))
      .map((t) => ({
        time: t,
        available: !busySet.has(t),
      }));

    res.json({ success: true, closed: false, dayOfWeek, slots: finalSlots });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});


adminRouter.post("/availability/holidays", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const { date, title, reason, type, isActive } = req.body || {};
    if (!date || (!title && !reason)) return res.status(400).json({ success: false, message: "date and title/reason are required" });
    const db = getMongoDb();
    const now = new Date();
    const allowedTypes = new Set(["public_holiday", "clinic_leave", "emergency_leave"]);
    const cleanType = allowedTypes.has(String(type)) ? String(type) : "public_holiday";
    const cleanTitle = String(title || reason).trim();
    const cleanReason = String(reason || title).trim();
    await db.collection("clinicholidays").updateOne(
      { date: String(date).trim() },
      {
        $set: {
          date: String(date).trim(),
          type: cleanType,
          title: cleanTitle,
          reason: cleanReason,
          isActive: isActive !== false,
          updatedAt: now,
        },
        $setOnInsert: { createdAt: now },
      },
      { upsert: true }
    );
    const docs = await db.collection("clinicholidays").find({}).sort({ date: 1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

// ── Live Free Slots Lookup for Admin Reschedule Modal ───────────────────────
adminRouter.get("/availability/free-slots", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const therapist = String(req.query.therapist || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, slots: [] });
    }

    // 1. Check active clinicHolidays
    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        slots: [],
      });
    }

    // 2. Determine day of week & clinic timings
    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        slots: [],
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    // Filter past IST slots if date is today
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    // 3. Check occupied times for selected therapist (or general) across appointments & childSchedules
    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const busySet = new Set();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    for (const a of activeAppts) {
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      if (!targetNorm || !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm)) {
        if (a.appointmentTime) busySet.add(String(a.appointmentTime).trim());
      }
    }

    if (targetNorm) {
      for (const collName of ["childSchedules", "childschedules"]) {
        const scheds = await db.collection(collName).find({ status: { $regex: /^active$/i } }).toArray().catch(() => []);
        for (const sc of scheds) {
          const slotsArr = Array.isArray(sc.recurring_slots) ? sc.recurring_slots : [];
          for (const sl of slotsArr) {
            const slDay = String(sl.day_of_week || sl.dayOfWeek || "").trim().toLowerCase();
            if (slDay !== dayOfWeek.toLowerCase()) continue;
            const slTher = normT(sl.therapist_id || sl.therapistId || sl.therapist_name || sc.therapist_id);
            if (slTher && (slTher === targetNorm || slTher.includes(targetNorm) || targetNorm.includes(slTher))) {
              const st = String(sl.start_time || sl.startTime || "").trim();
              if (st) busySet.add(st);
            }
          }
        }
      }
    }

    const finalSlots = candidateTimes
      .filter((t) => (date !== todayIST ? true : toMins(t) > nowMinsIST))
      .map((t) => ({
        time: t,
        available: !busySet.has(t),
      }));

    res.json({ success: true, closed: false, dayOfWeek, slots: finalSlots });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});


adminRouter.delete("/availability/holidays/:date", async (req, res, next) => {
  try {
    await connectMongoDb();
    if (!isMongoConnected()) return res.status(500).json({ success: false, message: "Database not connected" });
    const db = getMongoDb();
    await db.collection("clinicholidays").deleteOne({ date: String(req.params.date).trim() });
    const docs = await db.collection("clinicholidays").find({}).sort({ date: 1 }).toArray();
    res.json({ success: true, data: docs });
  } catch (error) {
    next(error);
  }
});

// ── Live Free Slots Lookup for Admin Reschedule Modal ───────────────────────
adminRouter.get("/availability/free-slots", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const therapist = String(req.query.therapist || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, slots: [] });
    }

    // 1. Check active clinicHolidays
    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        slots: [],
      });
    }

    // 2. Determine day of week & clinic timings
    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        slots: [],
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    // Filter past IST slots if date is today
    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    // 3. Check occupied times for selected therapist (or general) across appointments & childSchedules
    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const busySet = new Set();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    for (const a of activeAppts) {
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      if (!targetNorm || !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm)) {
        if (a.appointmentTime) busySet.add(String(a.appointmentTime).trim());
      }
    }

    if (targetNorm) {
      for (const collName of ["childSchedules", "childschedules"]) {
        const scheds = await db.collection(collName).find({ status: { $regex: /^active$/i } }).toArray().catch(() => []);
        for (const sc of scheds) {
          const slotsArr = Array.isArray(sc.recurring_slots) ? sc.recurring_slots : [];
          for (const sl of slotsArr) {
            const slDay = String(sl.day_of_week || sl.dayOfWeek || "").trim().toLowerCase();
            if (slDay !== dayOfWeek.toLowerCase()) continue;
            const slTher = normT(sl.therapist_id || sl.therapistId || sl.therapist_name || sc.therapist_id);
            if (slTher && (slTher === targetNorm || slTher.includes(targetNorm) || targetNorm.includes(slTher))) {
              const st = String(sl.start_time || sl.startTime || "").trim();
              if (st) busySet.add(st);
            }
          }
        }
      }
    }

    const finalSlots = candidateTimes
      .filter((t) => (date !== todayIST ? true : toMins(t) > nowMinsIST))
      .map((t) => ({
        time: t,
        available: !busySet.has(t),
      }));

    res.json({ success: true, closed: false, dayOfWeek, slots: finalSlots });
  } catch (error) {
    next(error);
  }
});

// ── Daily Slot Board (Booked vs Free Slots by Date & Time) ──────────────────
adminRouter.get("/availability/daily-board", async (req, res, next) => {
  try {
    await connectMongoDb();
    const date = String(req.query.date || "").trim();
    const timeFilter = String(req.query.time || "").trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return res.status(400).json({ success: false, message: "Valid YYYY-MM-DD date is required" });
    }
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.json({ success: true, closed: false, candidateTimes: [], therapists: [], summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 } });
    }

    const holiday = await db.collection("clinicholidays").findOne({
      date,
      isActive: { $ne: false },
    });
    if (holiday) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic closed: ${holiday.reason || holiday.title || "Holiday"}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const [yy, mm, dd] = date.split("-").map(Number);
    const dt = new Date(Date.UTC(yy, mm - 1, dd, 12, 0, 0));
    const dayNames = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
    const dayOfWeek = dayNames[dt.getUTCDay()];

    const timingDoc = await db.collection("clinictimings").findOne({
      clinicKey: "clinic",
      dayOfWeek,
    });
    const isOpen = timingDoc ? timingDoc.isOpen !== false : dayOfWeek !== "Sunday";
    if (!isOpen) {
      return res.json({
        success: true,
        closed: true,
        reason: `Clinic is closed on ${dayOfWeek}`,
        candidateTimes: [],
        therapists: [],
        summary: { totalBooked: 0, totalFree: 0, totalSlots: 0 },
      });
    }

    const startStr = timingDoc?.startTime || "10:00";
    const endStr = timingDoc?.endTime || (dayOfWeek === "Saturday" ? "15:00" : "17:00");
    const duration = Number(timingDoc?.slotDurationMinutes || 45);
    const lunchStartStr = timingDoc?.lunchStart || "13:00";
    const lunchEndStr = timingDoc?.lunchEnd || "13:30";

    const toMins = (t) => {
      const [h, m] = String(t || "").split(":").map(Number);
      return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : -1;
    };
    const toHHMM = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

    const startM = toMins(startStr);
    const endM = toMins(endStr);
    const lStartM = timingDoc && timingDoc.lunchStart === null ? -1 : toMins(lunchStartStr);
    const lEndM = timingDoc && timingDoc.lunchEnd === null ? -1 : toMins(lunchEndStr);

    const candidateTimes = [];
    let cur = startM;
    while (cur + duration <= endM) {
      if (lStartM !== -1 && lEndM !== -1 && cur < lEndM && cur + duration > lStartM) {
        cur = lEndM;
        continue;
      }
      candidateTimes.push(toHHMM(cur));
      cur += duration;
    }

    const todayIST = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
    const istTimeParts = new Intl.DateTimeFormat("en-GB", {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      timeZone: "Asia/Kolkata",
    }).format(new Date());
    const [istH, istM] = istTimeParts.split(":").map(Number);
    const nowMinsIST = istH * 60 + istM;

    const normT = (name) =>
      String(name || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();

    const activeTherapists = await db
      .collection("therapists")
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();

    const activeAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    // Also pull confirmed bookings & individual sessions for this date from webhookmessages and walkinbookings
    const confirmedWebhooks = await db
      .collection("webhookmessages")
      .find({
        source: { $ne: "admin_urgent_walkin" },
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
        $or: [
          { appointmentDate: date },
          { "sessions.date": date },
          { appointmentSlot: { $regex: date } },
          { "rawData.appointmentDate": date },
          { "rawData.appointment_date": date },
          { "rawData.date": date },
        ],
      })
      .toArray();

    const walkinDocs = await db
      .collection("walkinbookings")
      .find({
        appointmentDate: date,
        status: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .toArray();

    const normalizedBookings = [];
    const seenBookingKey = new Set();
    const pushBooking = (b) => {
      const bTime = String(b.time || "").trim();
      if (!bTime) return;
      if (timeFilter && bTime !== timeFilter) return;
      const key = `${normT(b.therapist)}__${bTime}__${String(b.childName || "").trim().toLowerCase()}`;
      if (seenBookingKey.has(key)) return;
      seenBookingKey.add(key);
      normalizedBookings.push(b);
    };

    for (const a of activeAppts) {
      pushBooking({
        time: a.appointmentTime || "",
        childName: a.childName || a.patientName || "Booked",
        parentName: a.parentName || "",
        phone: a.phoneNumber || a.phone || "",
        therapist: a.therapistName || a.assignedTherapist || "",
        department: a.department || a.service || "",
        bookingStatus: a.bookingStatus || "confirmed",
        paymentStatus: a.paymentStatus || "pending",
        bookingId: a.bookingId || "",
        source: a.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      });
    }

    for (const w of confirmedWebhooks) {
      const wSessions = Array.isArray(w.sessions) ? w.sessions : [];
      const matchingSessions = wSessions.filter((s) => String(s?.date || "").trim() === date);
      if (matchingSessions.length > 0) {
        for (const s of matchingSessions) {
          pushBooking({
            time: s.time || w.appointmentTime || "",
            childName: w.childName || w.rawData?.childName || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: s.therapist || w.therapistName || w.assignedTherapist || "",
            department: s.department || w.department || w.service || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      } else {
        const fallbackDate =
          String(w.appointmentDate || w.rawData?.appointmentDate || w.rawData?.appointment_date || w.rawData?.date || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{4}-\d{2}-\d{2}/)?.[0] || "");
        const fallbackTime =
          String(w.appointmentTime || w.rawData?.appointmentTime || w.rawData?.appointment_time || w.rawData?.time || "").trim() ||
          (String(w.appointmentSlot || "").match(/\d{2}:\d{2}/)?.[0] || "");
        if (fallbackDate === date) {
          pushBooking({
            time: fallbackTime,
            childName: w.childName || w.rawData?.childName || w.rawData?.name || "Booked",
            parentName: w.parentName || w.rawData?.parentName || "",
            phone: w.phone || w.phoneNumber || w.rawData?.phone || "",
            therapist: w.therapistName || w.assignedTherapist || w.rawData?.therapistName || "",
            department: w.department || w.service || w.rawData?.department || "",
            bookingStatus: w.status || "confirmed",
            paymentStatus: w.paymentStatus || "pending",
            bookingId: w.bookingId || "",
            source: "WhatsApp",
          });
        }
      }
    }

    for (const wk of walkinDocs) {
      pushBooking({
        time: wk.appointmentTime || "",
        childName: wk.childName || "Walk-in Child",
        parentName: wk.parentName || "",
        phone: wk.phone || wk.phoneNumber || "",
        therapist: wk.therapistName || wk.assignedTherapist || "",
        department: wk.department || wk.service || "",
        bookingStatus: wk.status || "confirmed",
        paymentStatus: wk.paymentStatus || "pending",
        bookingId: wk.bookingId || "",
        source: "Walk-in",
      });
    }

    normalizedBookings.sort((a, b) => String(a.time).localeCompare(String(b.time)));

    const filteredTimes = timeFilter
      ? candidateTimes.filter((t) => t === timeFilter)
      : candidateTimes;

    let totalBooked = 0;
    let totalFree = 0;

    const therapistRows = activeTherapists.map((th) => {
      const thName = th.name || th.therapistName || "Therapist";
      const thNorm = normT(thName);
      const thDept = th.department || th.specialization || "Therapy";
      const thDeptNorm = String(thDept).trim().toLowerCase();

      const slots = filteredTimes.map((t) => {
        const isPast = date < todayIST || (date === todayIST && toMins(t) <= nowMinsIST);
        const matchedAppt = normalizedBookings.find((a) => {
          const aTime = String(a.time || "").trim();
          if (aTime !== t) return false;
          const aNorm = normT(a.therapist);
          if (aNorm) {
            return aNorm === thNorm || aNorm.includes(thNorm) || thNorm.includes(aNorm);
          }
          const aDept = String(a.department || "").trim().toLowerCase();
          return Boolean(aDept && thDeptNorm && (aDept.includes(thDeptNorm) || thDeptNorm.includes(aDept)));
        });

        if (matchedAppt) {
          totalBooked += 1;
          return {
            time: t,
            status: "booked",
            booking: matchedAppt,
          };
        }
        if (isPast) {
          return { time: t, status: "past", booking: null };
        }
        totalFree += 1;
        return { time: t, status: "free", booking: null };
      });

      return {
        id: String(th._id),
        name: thName,
        department: thDept,
        slots,
      };
    });

    // Also fetch upcoming confirmed bookings (from todayIST onwards) so admin sees all upcoming child bookings
    const upcomingRaw = await db
      .collection("appointments")
      .find({
        appointmentDate: { $gte: todayIST },
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending", "no_show", "no-show"] },
      })
      .sort({ appointmentDate: 1, appointmentTime: 1 })
      .limit(30)
      .toArray();

    const upcomingBooked = upcomingRaw.map((u) => ({
      date: u.appointmentDate || "",
      time: u.appointmentTime || "",
      childName: u.childName || u.patientName || "Booked",
      phone: u.phoneNumber || u.phone || "",
      therapist: u.therapistName || u.assignedTherapist || "",
      department: u.department || u.service || "",
      source: u.source === "admin_urgent_walkin" ? "Walk-in" : "WhatsApp",
      paymentStatus: u.paymentStatus || "pending",
    }));

    res.json({
      success: true,
      closed: false,
      date,
      dayOfWeek,
      candidateTimes,
      therapists: therapistRows,
      bookedList: normalizedBookings,
      upcomingBooked,
      summary: {
        totalBooked: Math.max(totalBooked, normalizedBookings.length),
        totalFree,
        totalSlots: Math.max(totalBooked, normalizedBookings.length) + totalFree,
      },
    });
  } catch (error) {
    next(error);
  }
});

// ── Urgent / Walk-in Booking Creation (Locks Slot Immediately) ───────────────
adminRouter.post("/webhook/urgent-booking", async (req, res, next) => {
  try {
    await connectMongoDb();
    const db = isMongoConnected() ? getMongoDb() : null;
    if (!db) {
      return res.status(503).json({ success: false, message: "Database unavailable" });
    }

    const childName = String(req.body?.childName || "").trim();
    const parentName = String(req.body?.parentName || "").trim();
    const phone = String(req.body?.phone || "").replace(/\D/g, "").trim();
    const age = Number(req.body?.age || 0) || 0;
    const department = String(req.body?.department || "Therapy Session").trim();
    const therapist = String(req.body?.therapist || "").trim();
    const date = String(req.body?.date || "").trim();
    const time = String(req.body?.time || "").trim();
    const fee = Math.max(0, Number(req.body?.fee || 0) || 0);
    const paymentStatus = String(req.body?.paymentStatus || "completed").trim().toLowerCase();
    const paymentMethod = String(req.body?.paymentMethod || "cash").trim().toLowerCase();
    const problem = String(req.body?.problem || "Walk-in / Urgent Booking").trim();

    if (!childName || !/^\d{10}$/.test(phone) || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) {
      return res.status(400).json({
        success: false,
        message: "childName, valid 10-digit phone, date (YYYY-MM-DD), and time (HH:mm) are required",
      });
    }

    // Double-booking guard
    const normT = (n) =>
      String(n || "")
        .replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "")
        .trim()
        .toLowerCase();
    const targetNorm = normT(therapist);
    const existingAppts = await db
      .collection("appointments")
      .find({
        appointmentDate: date,
        appointmentTime: time,
        bookingStatus: { $nin: ["cancelled", "rejected", "pending_payment", "pending"] },
      })
      .toArray();
    const conflict = existingAppts.find((a) => {
      if (!targetNorm) return true;
      const aNorm = normT(a.therapistName || a.assignedTherapist);
      return !aNorm || aNorm === targetNorm || aNorm.includes(targetNorm) || targetNorm.includes(aNorm);
    });
    if (conflict) {
      return res.status(409).json({
        success: false,
        message: `Slot ${date} ${time} (${therapist || "Therapist"}) is already booked for ${conflict.childName || "another child"}.`,
      });
    }

    const nowIso = new Date().toISOString();
    const bookingId = `WLK-${Date.now().toString(36).toUpperCase()}`;
    const isPaid = paymentStatus === "completed" || paymentStatus === "paid";

    const webhookDoc = {
      bookingId,
      childName,
      parentName,
      phone,
      phoneNumber: phone,
      age,
      firstSession: true,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      appointmentSlot: `${date} ${time}`,
      problem,
      status: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      paymentMethod,
      fee,
      totalAmount: fee,
      paidOnlineAmount: isPaid ? fee : 0,
      offlineDueAmount: isPaid ? 0 : fee,
      totalSessions: 1,
      sessions: [
        {
          date,
          time,
          department,
          therapist: therapist || undefined,
          completed: false,
        },
      ],
      source: "admin_urgent_walkin",
      auditLog: [
        {
          action: "urgent_walkin_created",
          detail: `Urgent/Walk-in slot booked for ${date} ${time} (${paymentMethod.toUpperCase()})`,
          at: nowIso,
        },
      ],
      receivedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    const insertRes = await db.collection("walkinbookings").insertOne(webhookDoc);

    await db.collection("appointments").insertOne({
      bookingId,
      childName,
      parentName,
      phoneNumber: phone,
      phone,
      age,
      department,
      service: department,
      therapistName: therapist,
      assignedTherapist: therapist,
      appointmentDate: date,
      appointmentTime: time,
      bookingStatus: "confirmed",
      paymentStatus: isPaid ? "completed" : "pending",
      fee,
      source: "admin_urgent_walkin",
      createdAt: nowIso,
      updatedAt: nowIso,
    });

    res.status(201).json({
      success: true,
      data: { ...webhookDoc, _id: insertRes.insertedId, id: insertRes.insertedId.toString() },
    });
  } catch (error) {
    next(error);
  }
});


// ── Notifications Center ──────────────────────────────────
adminRouter.get("/notifications", async (_req, res, next) => {
  try {
    const records = await readRecords("notifications");
    res.json({ success: true, count: records.length, data: records });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/notifications/send", async (req, res, next) => {
  try {
    const { inquiryId, type = "General Notice", phone = "", email = "", recipientName = "", customMessage = "", channel = "system" } = req.body ?? {};

    const notificationRecord = {
      inquiryId: String(inquiryId || ""),
      type: String(type),
      recipientName: String(recipientName || "Patient"),
      phone: String(phone || ""),
      email: String(email || ""),
      message: String(customMessage || `${type} notification sent to ${recipientName || phone || "patient"}`),
      channel: String(channel || "system"),
      status: "sent",
      sentAt: new Date().toISOString(),
    };

    const saved = await createAdminRecord("notifications", notificationRecord);

    let emailSent = false;
    if (email) {
      try {
        await sendEmail({
          to: email,
          subject: `UDAI Clinic: ${type}`,
          html: `
            <div style="font-family: Arial, sans-serif; padding: 24px; color: #1e293b; max-width: 600px; margin: auto; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
              <div style="background: #2563eb; color: #ffffff; padding: 16px 20px; border-radius: 8px 8px 0 0; margin: -24px -24px 20px -24px;">
                <h2 style="margin: 0; font-size: 20px;">UDAI Clinic Notification</h2>
              </div>
              <p>Dear <strong>${recipientName || "Patient / Parent"}</strong>,</p>
              <div style="background: #f8fafc; border-left: 4px solid #2563eb; padding: 14px 18px; margin: 18px 0; border-radius: 4px;">
                <p style="margin: 0; font-size: 15px; line-height: 1.6; color: #334155;">${notificationRecord.message}</p>
              </div>
              <p style="color: #64748b; font-size: 13px;">If you have any questions or need assistance, please contact the UDAI helpdesk.</p>
              <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 20px 0;" />
              <p style="color: #94a3b8; font-size: 12px; margin-bottom: 0;">UDAI - Upliftment Development Association of India</p>
            </div>
          `,
        });
        emailSent = true;
      } catch (err) {
        console.warn("Notification email delivery notice:", err.message);
      }
    }

    res.status(201).json({
      success: true,
      data: { ...saved, emailSent },
      message: emailSent ? "Notification sent and logged successfully" : "Notification recorded successfully",
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/notifications/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("notifications", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Notification record not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Notification removed successfully" });
  } catch (error) {
    next(error);
  }
});

// ── Message Broadcast ─────────────────────────────────────
adminRouter.get("/broadcast/history", async (_req, res, next) => {
  try {
    const records = await readRecords("broadcasts");
    res.json({ success: true, count: records.length, data: records });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/broadcast/send", async (req, res, next) => {
  try {
    const { targetAudience = "all_subscribers", subject = "", message = "", category = "Announcement", sentBy = "Admin" } = req.body ?? {};

    if (!subject.trim() || !message.trim()) {
      res.status(400).json({ success: false, message: "Subject and message are required" });
      return;
    }

    let targetEmails = [];
    if (targetAudience === "all_subscribers" || targetAudience === "all_users") {
      const subscribers = await readRecords("subscribers");
      targetEmails.push(...subscribers.map((s) => s.email).filter(Boolean));
    }
    if (targetAudience === "all_inquiries" || targetAudience === "all_users") {
      const inquiries = await readRecords("inquiries");
      targetEmails.push(...inquiries.map((i) => i.email || i.parentEmail).filter(Boolean));
    }

    const uniqueEmails = [...new Set(targetEmails.map((e) => String(e).trim().toLowerCase()))].filter(Boolean);

    let sentCount = 0;
    let failedCount = 0;
    for (const to of uniqueEmails) {
      try {
        await sendEmail({
          to,
          subject: `[UDAI ${category}] ${subject}`,
          html: `
            <div style="font-family: Arial, sans-serif; padding: 28px; color: #1e293b; max-width: 600px; margin: auto; border: 1px solid #e2e8f0; border-radius: 12px; background: #ffffff;">
              <div style="background: #2563eb; color: #ffffff; padding: 18px 24px; border-radius: 8px 8px 0 0; margin: -28px -28px 24px -28px;">
                <span style="font-size: 12px; text-transform: uppercase; letter-spacing: 1px; opacity: 0.85;">${category}</span>
                <h2 style="margin: 6px 0 0; font-size: 20px;">${subject}</h2>
              </div>
              <div style="font-size: 15px; line-height: 1.7; color: #334155; white-space: pre-wrap;">${message}</div>
              <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 28px 0 16px;" />
              <p style="color: #94a3b8; font-size: 12px; margin: 0;">UDAI - Upliftment Development Association of India • You received this message because you are registered with UDAI.</p>
            </div>
          `,
        });
        sentCount++;
      } catch (err) {
        console.warn(`Failed sending broadcast email to ${to}:`, err.message);
        failedCount++;
      }
    }

    const broadcastRecord = {
      subject: subject.trim(),
      message: message.trim(),
      category,
      targetAudience,
      recipientCount: uniqueEmails.length,
      sentCount,
      failedCount,
      sentBy,
      sentAt: new Date().toISOString(),
      status: "completed",
    };

    const saved = await createAdminRecord("broadcasts", broadcastRecord);
    res.status(201).json({
      success: true,
      data: saved,
      message: `Broadcast sent to ${uniqueEmails.length} recipients (${sentCount} emails delivered).`,
    });
  } catch (error) {
    next(error);
  }
});

// ── Settings ──────────────────────────────────────────────
adminRouter.get("/settings", async (_req, res, next) => {
  try {
    const list = await readRecords("settings");
    const currentSettings = list[0] || {
      clinicName: "UDAI Child Development & Therapy Centre",
      supportEmail: "support@udai.in",
      supportPhone: "+91 98765 43210",
      address: "123, Health Avenue, New Delhi, India",
      workingHours: "Mon - Sat: 9:00 AM - 6:00 PM",
      appointmentNotice: "Please arrive 10 minutes prior to your scheduled therapy session.",
      maintenanceMode: false,
    };
    res.json({ success: true, data: currentSettings });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/settings", async (req, res, next) => {
  try {
    const list = await readRecords("settings");
    let updated;
    if (list.length > 0 && list[0].id) {
      updated = await updateAdminRecord("settings", list[0].id, req.body ?? {});
    } else {
      updated = await createAdminRecord("settings", {
        clinicName: "UDAI Child Development & Therapy Centre",
        supportEmail: "support@udai.in",
        supportPhone: "+91 98765 43210",
        address: "123, Health Avenue, New Delhi, India",
        workingHours: "Mon - Sat: 9:00 AM - 6:00 PM",
        appointmentNotice: "Please arrive 10 minutes prior to your scheduled therapy session.",
        maintenanceMode: false,
        ...(req.body ?? {}),
      });
    }
    res.json({ success: true, data: updated, message: "Settings saved successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/settings/test-email", async (req, res, next) => {
  try {
    const targetEmail = String(req.body?.targetEmail || process.env.EMAIL_USER || "").trim();
    if (!targetEmail) {
      res.status(400).json({ success: false, message: "Target recipient email is required" });
      return;
    }

    await sendEmail({
      to: targetEmail,
      subject: "UDAI System Test Email",
      html: `
        <div style="font-family: Arial, sans-serif; padding: 24px; border: 1px solid #10b981; border-radius: 12px; max-width: 500px; margin: auto;">
          <h3 style="color: #059669; margin-top: 0;">✅ SMTP Email Service is Working!</h3>
          <p>This verification email was successfully dispatched from the UDAI Admin Settings diagnostic panel.</p>
          <p style="font-size: 13px; color: #64748b;">Timestamp: ${new Date().toLocaleString()}</p>
        </div>
      `,
    });

    res.json({ success: true, message: `Test email successfully dispatched to ${targetEmail}` });
  } catch (error) {
    console.error("Test email failed:", error);
    res.status(500).json({ success: false, message: error.message || "Failed to send test email" });
  }
});

// ── Corporate Inquiries ────────────────────────────────────
adminRouter.get("/corporate-inquiries", async (_req, res, next) => {
  try {
    const data = await readRecords("corporateInquiries");
    res.json({ success: true, count: data.length, data });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/corporate-inquiries", async (req, res, next) => {
  try {
    const payload = req.body ?? {};
    if (!payload.name || !payload.email) {
      res.status(400).json({ success: false, message: "Name and email are required" });
      return;
    }
    const record = await createAdminRecord("corporateInquiries", {
      ...payload,
      status: payload.status || "new",
      createdAt: payload.createdAt || new Date().toISOString(),
    });
    res.status(201).json({ success: true, data: record, message: "Corporate inquiry saved successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.patch("/corporate-inquiries/:id", async (req, res, next) => {
  try {
    const updated = await updateAdminRecord("corporateInquiries", req.params.id, req.body ?? {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Corporate inquiry not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Corporate inquiry updated successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.delete("/corporate-inquiries/:id", async (req, res, next) => {
  try {
    const deleted = await deleteAdminRecord("corporateInquiries", req.params.id);
    if (!deleted) {
      res.status(404).json({ success: false, message: "Corporate inquiry not found" });
      return;
    }
    res.json({ success: true, data: deleted, message: "Corporate inquiry removed successfully" });
  } catch (error) {
    next(error);
  }
});

// ── Recurring Slot Reservation System Endpoints ──────────────────────────

adminRouter.get("/schedules", async (req, res, next) => {
  try {
    const schedules = await listSchedules(req.query);
    res.json({ success: true, count: schedules.length, data: schedules });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/schedules", async (req, res, next) => {
  try {
    const { child_name, parent_phone } = req.body || {};
    if (!child_name || !parent_phone) {
      res.status(400).json({ success: false, message: "child_name and parent_phone are required" });
      return;
    }
    const created = await createSchedule(req.body);
    res.status(201).json({ success: true, data: created, message: "Child schedule created successfully" });
  } catch (error) {
    const isConflict = error.message?.includes("Collision detected") || error.message?.includes("Maximum");
    if (isConflict) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
});

adminRouter.patch("/schedules/:id", async (req, res, next) => {
  try {
    const updated = await updateSchedule(req.params.id, req.body || {});
    if (!updated) {
      res.status(404).json({ success: false, message: "Schedule not found" });
      return;
    }
    res.json({ success: true, data: updated, message: "Schedule updated successfully" });
  } catch (error) {
    const isConflict = error.message?.includes("Collision detected") || error.message?.includes("Maximum");
    if (isConflict) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
});

adminRouter.delete("/schedules/:id", async (req, res, next) => {
  try {
    await deleteSchedule(req.params.id);
    res.json({ success: true, message: "Schedule deleted successfully" });
  } catch (error) {
    next(error);
  }
});

adminRouter.post("/schedules/bulk", async (req, res, next) => {
  try {
    const rows = Array.isArray(req.body) ? req.body : req.body?.rows || [];
    if (!rows.length) {
      res.status(400).json({ success: false, message: "No schedule rows provided" });
      return;
    }
    const inserted = await bulkUpsertSchedules(rows);
    res.json({
      success: true,
      count: inserted.length,
      data: inserted,
      message: `Successfully processed ${inserted.length} recurring schedules`,
    });
  } catch (error) {
    const isConflict = error.message?.includes("Collision detected") || error.message?.includes("Maximum");
    if (isConflict) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
});

adminRouter.get("/slots/available", async (req, res, next) => {
  try {
    const rawDate = String(req.query.date || "").trim();
    const therapistId = req.query.therapist_id ? String(req.query.therapist_id).trim() : "";
    if (!rawDate) {
      res.status(400).json({ success: false, message: "date parameter is required (YYYY-MM-DD)" });
      return;
    }

    const dayOfWeek = getDayOfWeekFromDate(rawDate);

    // Check if admin has explicitly opened or closed this date in MongoDB availabilities
    let isSpecialOpen = false;
    let isExplicitlyUnavailable = false;
    try {
      await connectMongoDb();
      const db = isMongoConnected() ? getMongoDb() : null;
      if (db) {
        const query = { date: rawDate };
        if (therapistId) {
          const cleanName = therapistId.toLowerCase().replace(/^(dr\.|mr\.|ms\.|mrs\.)\s*/i, "").trim();
          query.therapistName = { $regex: new RegExp(cleanName, "i") };
        }
        const record = await db.collection("availabilities").findOne(query);
        if (record) {
          if (record.isAvailable === true) isSpecialOpen = true;
          if (record.isAvailable === false) isExplicitlyUnavailable = true;
        }
      }
    } catch {}

    if ((!dayOfWeek || dayOfWeek === "Sunday") && !isSpecialOpen) {
      res.json({
        success: true,
        date: rawDate,
        day_of_week: dayOfWeek || "Sunday",
        message: "Clinic is closed on Sundays (Click + Open in Availability Manager to open special shift)",
        reserved_slots: [],
        available_slots: [],
      });
      return;
    }

    if (isExplicitlyUnavailable) {
      res.json({
        success: true,
        date: rawDate,
        day_of_week: dayOfWeek,
        therapist_id: therapistId,
        message: `${therapistId || "Therapist"} is marked On Leave for this date`,
        reserved_slots: [],
        available_slots: [],
        count: 0,
      });
      return;
    }

    const reserved = await getReservedSlotsForDate(rawDate, therapistId);
    const reservedTimes = new Set(reserved.map((r) => r.start_time));

    // Standard clinical slots: 45 min slots from 10:00 to 18:00 excluding lunch (13:00-13:30)
    const standardSlots = [
      "10:00", "10:45", "11:30", "12:15",
      "13:30", "14:15", "15:00", "15:45", "16:30", "17:15"
    ];

    const availableSlots = standardSlots
      .filter((time) => !reservedTimes.has(time))
      .map((time) => ({
        time,
        label: time,
        isAvailable: true,
      }));

    res.json({
      success: true,
      date: rawDate,
      day_of_week: dayOfWeek,
      therapist_id: therapistId,
      reserved_slots: Array.from(reservedTimes),
      reserved_details: reserved,
      available_slots: availableSlots,
      count: availableSlots.length,
    });
  } catch (error) {
    next(error);
  }
});

adminRouter.all(
  [
    "/whatsapp/verify-parent",
    "/whatsapp/check-frequent",
    "/check-patient-status",
    "/api/msg91/check-patient-status",
    "/msg91/check-patient-status",
  ],
  async (req, res, next) => {
    try {
      const b = req.body || {};
      const q = req.query || {};
      const phone =
        b.phone || b.phoneNumber || b.phone_number || b.sender || b.customerNumber || b.customer_number || b.customer_no || b.mobile || b.mobile_number ||
        q.phone || q.phoneNumber || q.phone_number || q.sender || q.customerNumber || q.customer_number || q.customer_no || q.mobile || q.mobile_number ||
        b.data?.phone || b.data?.sender || b.data?.phoneNumber || b.data?.customerNumber ||
        b.variables?.phone || b.variables?.sender || b.variables?.phoneNumber || b.variables?.customerNumber;

      if (!phone) {
        return res.status(404).json({
          success: false,
          message: "Not frequent",
          status: "new",
          isNew: true,
          is_new: true,
          isReturning: false,
          is_returning: false,
          is_frequent: false,
          child_name: "",
          patientName: "",
        });
      }
      const result = await verifyParent(String(phone));
      const statusCode = result.isReturningParent ? 200 : 404;
      return res.status(statusCode).json({
        ...result,
        data: {
          ...result,
        },
      });
    } catch (error) {
      next(error);
    }
  }
);

adminRouter.post("/whatsapp/confirm-weekly", async (req, res, next) => {
  try {
    const phone = req.body?.phone || req.body?.phoneNumber || req.body?.mobile;
    if (!phone) {
      res.status(400).json({ success: false, message: "Phone number is required" });
      return;
    }
    const result = await verifyParent(phone);
    if (!result.isReturningParent) {
      res.status(404).json({ success: false, message: "No active recurring schedule found for this phone" });
      return;
    }

    res.json({
      success: true,
      message: `Weekly sessions confirmed for ${result.child_name}`,
      child_name: result.child_name,
      confirmed_slots: result.recurring_slots,
      bot_response: `Thank you! ${result.child_name}'s sessions for this week (${result.slots_summary}) are all confirmed. We look forward to seeing you at UDAI!`,
    });
  } catch (error) {
    next(error);
  }
});



