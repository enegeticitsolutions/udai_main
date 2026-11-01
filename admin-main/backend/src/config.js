import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, "..", "..");
dotenv.config({ path: path.resolve(__dirname, "..", ".env") });
const defaultAllowedOrigins = [
  "https://pms.udairehab.org",
  "https://udairehab.org",
  "https://www.udairehab.org",
  "https://dev.udairehab.org",
  "https://pms.datamoshtechnologies.com",
  "https://udai.datamoshtechnologies.com",
  "https://udaiapi.datamoshtechnologies.com",
  "https://admin.udairehab.org",
  "https://udai-main.onrender.com",
  "https://datamoshtechnologies.com",
  "https://www.datamoshtechnologies.com",
];

const allowedOrigins = new Set(
  [
    ...defaultAllowedOrigins,
    process.env.CORS_ORIGIN,
    process.env.FRONTEND_ORIGIN,
    process.env.ADMIN_ORIGIN,
  ]
    .filter(Boolean)
    .flatMap((value) => String(value).split(","))
    .map((value) => value.trim())
    .filter(Boolean),
);

export const config = {
  get baseUrl() {
    return (process.env.BASE_URL ?? process.env.BACKEND_URL ?? "http://localhost:5003").replace(/\/$/, "");
  },
  env: process.env.NODE_ENV ?? "development",
  port: Number(process.env.PORT ?? 5003),
  corsOrigin: process.env.CORS_ORIGIN ?? "http://localhost:5191",
  allowedOrigins: Array.from(allowedOrigins),
  mongoUri: process.env.MONGODB_URI ?? "",
  mongoDbName: process.env.MONGODB_DB_NAME ?? "udai",
  projectRoot,
  storageDir: path.resolve(projectRoot, "backend-storage"),
  sharedUploadDir: path.resolve(projectRoot, "..", "backend", "storage", "uploads"),
  get publicUploadBaseUrl() {
    return (process.env.PUBLIC_UPLOAD_BASE_URL ?? process.env.BASE_URL ?? process.env.BACKEND_URL ?? "http://localhost:5003").replace(/\/$/, "");
  },
  get supabaseUrl() { return process.env.SUPABASE_URL ?? ""; },
  get supabaseAnon() { return process.env.SUPABASE_ANON ?? ""; },
  get supabaseServiceRole() { return process.env.SUPABASE_SERVICE_ROLE_KEY ?? ""; },
  supabaseBucketName: "product",
};
