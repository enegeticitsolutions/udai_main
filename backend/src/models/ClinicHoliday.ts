import mongoose, { Schema, type Document } from "mongoose";
import { connectMongoDb, getMongoDb, isMongoConnected } from "../lib/mongodb.js";

export interface IClinicHoliday {
  _id?: any;
  date: string; // YYYY-MM-DD
  title: string;
  reason?: string;
  createdAt?: Date;
}

export interface IClinicHolidayDoc extends Omit<IClinicHoliday, "_id">, Document {}

const ClinicHolidaySchema = new Schema<IClinicHolidayDoc>(
  {
    date: { type: String, required: true, unique: true, trim: true },
    title: { type: String, required: true, trim: true },
    reason: { type: String, default: "" },
  },
  { timestamps: true, collection: "clinicholidays" }
);

export const ClinicHolidayModel =
  mongoose.models.ClinicHoliday ||
  mongoose.model<IClinicHolidayDoc>("ClinicHoliday", ClinicHolidaySchema);

export async function getAllClinicHolidays(): Promise<IClinicHoliday[]> {
  try {
    if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
      await connectMongoDb();
    }
    const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    if (!db) return [];
    const docs = await db.collection("clinicholidays").find({}).sort({ date: 1 }).toArray();
    return docs.map((d: any) => ({
      _id: d._id,
      date: String(d.date),
      title: String(d.title || "Clinic Holiday"),
      reason: String(d.reason || d.title || "Clinic Holiday"),
      createdAt: d.createdAt,
    }));
  } catch (err: any) {
    console.warn("[ClinicHoliday] Error loading holidays:", err?.message);
    return [];
  }
}

export async function getClinicHolidayForDate(date: string): Promise<IClinicHoliday | null> {
  try {
    if (mongoose.connection.readyState !== 1 && !isMongoConnected()) {
      await connectMongoDb();
    }
    const db = isMongoConnected() ? getMongoDb() : mongoose.connection.db;
    if (!db) return null;
    const doc = await db.collection("clinicholidays").findOne({ date: String(date).trim() });
    if (!doc) return null;
    return {
      _id: doc._id,
      date: String(doc.date),
      title: String(doc.title || "Clinic Holiday"),
      reason: String(doc.reason || doc.title || "Clinic Holiday"),
    };
  } catch {
    return null;
  }
}
