/**
 * Workspace Authentication, RBAC & Org-Scoped Session Manager.
 * Uses Node.js built-in crypto (scrypt + timingSafeEqual + HMAC-SHA256 bearer tokens).
 *
 * Security model:
 * - Passwords are always hashed with a unique 16-byte random salt using scrypt.
 * - Sessions use HMAC-SHA256 signed bearer tokens verified on the server (kept only in JS memory on the client).
 * - If `process.env.ADMIN_PASSCODE` is set, it always overrides any stored fallback admin credential.
 * - In preview mode (when neither ADMIN_PASSCODE nor a claimed admin exists yet), the workspace
 *   stays usable and exposes a one-time first-run admin setup endpoint that locks itself once claimed.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export type UserRole = "admin" | "finance_reviewer" | "employee";

export interface StoredUser {
  id: string;
  org_id: string;
  email: string;
  name: string;
  role: UserRole;
  password_hash: string; // scrypt$<saltHex>$<hashHex>
  created_at: string;
  active: boolean;
}

export interface PublicUser {
  id: string;
  org_id: string;
  email: string;
  name: string;
  role: UserRole;
  created_at: string;
  active: boolean;
}

export interface AuthSession {
  user_id: string;
  org_id: string;
  email: string;
  name: string;
  role: UserRole;
  exp: number;
}

const DATA_DIR = process.env.VERCEL
  ? path.join("/tmp", "receiptflow-data")
  : path.resolve(process.cwd(), "demo");
const USERS_FILE = path.join(DATA_DIR, "infinity_users.json");
const TOKEN_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const configuredSecret = process.env.SESSION_SECRET || process.env.AUTH_SECRET || "";
const SESSION_KEY = configuredSecret.length >= 16
  ? configuredSecret
  : crypto.randomBytes(32).toString("hex");

export const DEFAULT_ORG_ID = "org-cloud-dynasty";

let cachedUsers: StoredUser[] | null = null;

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), "utf8");
  fs.renameSync(tmp, filePath);
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `scrypt$${salt}$${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;
  try {
    const derived = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(hashHex, "hex");
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function signToken(session: Omit<AuthSession, "exp">, ttlMs = TOKEN_TTL_MS): string {
  const payload: AuthSession = { ...session, exp: Date.now() + ttlMs };
  const body = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", SESSION_KEY).update(body).digest("base64url");
  return `${body}.${sig}`;
}

export function verifyToken(token: string | null | undefined): AuthSession | null {
  if (!token || typeof token !== "string") return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const body = token.slice(0, dot);
  const sig = token.slice(dot + 1);
  if (!body || !sig) return null;
  try {
    const expected = crypto.createHmac("sha256", SESSION_KEY).update(body).digest("base64url");
    const sigBuf = Buffer.from(sig, "utf8");
    const expBuf = Buffer.from(expected, "utf8");
    if (sigBuf.length !== expBuf.length) return null;
    if (!crypto.timingSafeEqual(sigBuf, expBuf)) return null;
    const decoded = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as AuthSession;
    if (!decoded || typeof decoded.exp !== "number" || decoded.exp < Date.now()) return null;
    if (!decoded.user_id || !decoded.role || !decoded.org_id) return null;
    return decoded;
  } catch {
    return null;
  }
}

export function toPublicUser(u: StoredUser): PublicUser {
  return {
    id: u.id,
    org_id: u.org_id,
    email: u.email,
    name: u.name,
    role: u.role,
    created_at: u.created_at,
    active: u.active,
  };
}

function loadUsers(): StoredUser[] {
  if (cachedUsers) return cachedUsers;
  try {
    if (fs.existsSync(USERS_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
      if (Array.isArray(parsed)) {
        cachedUsers = parsed as StoredUser[];
        return cachedUsers;
      }
    }
  } catch {
    // start empty
  }
  cachedUsers = [];
  return cachedUsers;
}

function saveUsers(users: StoredUser[]): void {
  cachedUsers = users;
  atomicWriteJson(USERS_FILE, users);
}

export function isEnvPasscodeSet(): boolean {
  return typeof process.env.ADMIN_PASSCODE === "string" && process.env.ADMIN_PASSCODE.trim().length > 0;
}

export function hasClaimedAdmin(): boolean {
  return loadUsers().some((u) => u.active && u.role === "admin");
}

export function isAuthEnforced(): boolean {
  return isEnvPasscodeSet() || hasClaimedAdmin();
}

export function getAuthStatus(): {
  auth_mode: "enforced" | "open_preview";
  setup_available: boolean;
  env_passcode_active: boolean;
  user_count: number;
} {
  const envActive = isEnvPasscodeSet();
  const claimed = hasClaimedAdmin();
  return {
    auth_mode: envActive || claimed ? "enforced" : "open_preview",
    setup_available: !envActive && !claimed,
    env_passcode_active: envActive,
    user_count: loadUsers().filter((u) => u.active).length,
  };
}

export function setupInitialAdmin(input: {
  email: string;
  name: string;
  password: string;
  org_id?: string;
}): { user: PublicUser; token: string } {
  if (isEnvPasscodeSet()) {
    const err = new Error("ADMIN_PASSCODE is configured on the server; sign in with the server passcode.");
    (err as { statusCode?: number }).statusCode = 403;
    throw err;
  }
  if (hasClaimedAdmin()) {
    const err = new Error("Admin account has already been claimed. Please sign in.");
    (err as { statusCode?: number }).statusCode = 409;
    throw err;
  }
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const err = new Error("Please enter a valid email address.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (!name) {
    const err = new Error("Display name is required.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (input.password.length < 8) {
    const err = new Error("Password must be at least 8 characters long.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }

  const user: StoredUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    org_id: input.org_id?.trim() || DEFAULT_ORG_ID,
    email,
    name,
    role: "admin",
    password_hash: hashPassword(input.password),
    created_at: new Date().toISOString(),
    active: true,
  };
  saveUsers([...loadUsers(), user]);
  const token = signToken({
    user_id: user.id,
    org_id: user.org_id,
    email: user.email,
    name: user.name,
    role: user.role,
  });
  return { user: toPublicUser(user), token };
}

function timingSafeEqualString(a: string, b: string): boolean {
  const hashA = crypto.createHash("sha256").update(a).digest();
  const hashB = crypto.createHash("sha256").update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

export function loginWithCredentials(input: {
  email?: string;
  password: string;
}): { user: PublicUser; token: string } | null {
  const password = String(input.password ?? "");
  if (!password) return null;

  // Configured ADMIN_PASSCODE always takes precedence for Admin sign-in
  if (isEnvPasscodeSet() && timingSafeEqualString(password, process.env.ADMIN_PASSCODE!.trim())) {
    const email = (input.email?.trim().toLowerCase() || "admin@clouddynasty.local");
    const envUser: PublicUser = {
      id: "usr-env-admin",
      org_id: DEFAULT_ORG_ID,
      email,
      name: "Workspace Admin",
      role: "admin",
      created_at: new Date().toISOString(),
      active: true,
    };
    const token = signToken({
      user_id: envUser.id,
      org_id: envUser.org_id,
      email: envUser.email,
      name: envUser.name,
      role: envUser.role,
    });
    return { user: envUser, token };
  }

  const email = (input.email ?? "").trim().toLowerCase();
  if (!email) return null;
  const user = loadUsers().find((u) => u.active && u.email === email);
  if (!user) return null;
  if (!verifyPassword(password, user.password_hash)) return null;

  const token = signToken({
    user_id: user.id,
    org_id: user.org_id,
    email: user.email,
    name: user.name,
    role: user.role,
  });
  return { user: toPublicUser(user), token };
}

export function listUsers(orgId?: string): PublicUser[] {
  return loadUsers()
    .filter((u) => !orgId || u.org_id === orgId)
    .map(toPublicUser);
}

export function createUser(input: {
  org_id: string;
  email: string;
  name: string;
  role: UserRole;
  password: string;
}): PublicUser {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    const err = new Error("Please enter a valid email address.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (!name) {
    const err = new Error("Name is required.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  if (input.password.length < 8) {
    const err = new Error("Password must be at least 8 characters long.");
    (err as { statusCode?: number }).statusCode = 400;
    throw err;
  }
  const existing = loadUsers();
  if (existing.some((u) => u.email === email && u.active)) {
    const err = new Error("A user with this email already exists.");
    (err as { statusCode?: number }).statusCode = 409;
    throw err;
  }
  const user: StoredUser = {
    id: `usr-${crypto.randomUUID().slice(0, 8)}`,
    org_id: input.org_id || DEFAULT_ORG_ID,
    email,
    name,
    role: input.role,
    password_hash: hashPassword(input.password),
    created_at: new Date().toISOString(),
    active: true,
  };
  saveUsers([...existing, user]);
  return toPublicUser(user);
}

export function deactivateUser(userId: string, orgId: string): boolean {
  const users = loadUsers();
  const target = users.find((u) => u.id === userId && u.org_id === orgId && u.active);
  if (!target) return false;
  // Prevent removing the last active admin
  if (target.role === "admin") {
    const otherAdmins = users.filter((u) => u.active && u.role === "admin" && u.id !== target.id);
    if (otherAdmins.length === 0 && !isEnvPasscodeSet()) {
      const err = new Error("Cannot deactivate the last active admin account.");
      (err as { statusCode?: number }).statusCode = 409;
      throw err;
    }
  }
  target.active = false;
  saveUsers(users);
  return true;
}

export function resetUsersCacheForTests(clearFile = false): void {
  cachedUsers = null;
  if (clearFile && fs.existsSync(USERS_FILE)) {
    fs.unlinkSync(USERS_FILE);
  }
}
