import crypto from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { DEV_AUTH_USERS, FIXED_AUTH_USERS } from "./users.dev.js";

const COOKIE_NAME = "sambah_session";
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DEFAULT_SESSION_RENEW_MS = 60 * 60 * 1000;
const AUTH_ROLES = ["ADMIN", "GERENTE", "CAIXA", "OPERADOR", "ATENDENTE", "AUDITOR"];

export class SambahAuthService {
  constructor({
    users = DEV_AUTH_USERS,
    fixedUsers = users === DEV_AUTH_USERS ? FIXED_AUTH_USERS : [],
    usersFile = null,
    sessionsFile = null,
    secret = globalThis.process?.env?.SAMBAH_SESSION_SECRET || "sambah-local-dev-session-secret",
    sessionTtlMs = Number(globalThis.process?.env?.SAMBAH_SESSION_TTL_MS || DEFAULT_SESSION_TTL_MS),
    sessionRenewMs = DEFAULT_SESSION_RENEW_MS,
    now = () => new Date()
  } = {}) {
    this.users = users;
    this.fixedUsers = fixedUsers.map((user) => ({ ...user }));
    this.usersFile = usersFile;
    this.sessionsFile = sessionsFile;
    this.secret = secret;
    this.sessionTtlMs = Math.max(60 * 60 * 1000, Number(sessionTtlMs) || DEFAULT_SESSION_TTL_MS);
    this.sessionRenewMs = Math.max(60 * 1000, Number(sessionRenewMs) || DEFAULT_SESSION_RENEW_MS);
    this.now = now;
    this.sessions = new Map();
    this.loaded = false;
    this.sessionsLoaded = false;
  }

  async login({ username = "", password = "" } = {}) {
    await this.ensureLoaded();
    await this.ensureSessionsLoaded();
    const candidates = loginUsernameCandidates(username);
    const user = this.users.find((item) => candidates.has(item.username));
    if (!user || user.active === false || !this.verifyPassword(user, password)) {
      return { ok: false, statusCode: 401, error: "invalid_credentials", message: "Usuario ou senha invalidos" };
    }
    const sessionId = crypto.randomUUID();
    const expiresAt = new Date(this.now().getTime() + this.sessionTtlMs).toISOString();
    const publicUser = this.publicUser(user);
    const timestamp = this.now().toISOString();
    this.sessions.set(sessionId, { id: sessionId, user: publicUser, createdAt: timestamp, lastSeenAt: timestamp, expiresAt });
    await this.persistSessions();
    return { ok: true, user: publicUser, cookie: this.sessionCookie(sessionId, { expiresAt }), expiresAt };
  }

  async logout(req) {
    await this.ensureSessionsLoaded();
    const session = this.sessionFromRequest(req);
    if (session?.id) this.sessions.delete(session.id);
    await this.persistSessions();
    return { ok: true, cookie: this.clearCookie() };
  }

  async authenticate(req) {
    await this.ensureSessionsLoaded();
    const session = this.sessionFromRequest(req);
    if (!session) return null;
    const now = this.now();
    const lastSeenAt = Date.parse(session.lastSeenAt || session.createdAt || "");
    if (!Number.isFinite(lastSeenAt) || now.getTime() - lastSeenAt >= this.sessionRenewMs) {
      session.lastSeenAt = now.toISOString();
      session.expiresAt = new Date(now.getTime() + this.sessionTtlMs).toISOString();
      await this.persistSessions();
      return { user: session.user, cookie: this.sessionCookie(session.id, { expiresAt: session.expiresAt }) };
    }
    return { user: session.user, cookie: "" };
  }

  currentUser(req) {
    const session = this.sessionFromRequest(req);
    return session?.user || null;
  }

  async listUsers() {
    await this.ensureLoaded();
    return this.users.map((user) => this.publicUser(user));
  }

  async createUser({ username = "", displayName = "", role = "ATENDENTE", password = "" } = {}) {
    await this.ensureLoaded();
    const normalizedUsername = normalizeUsername(username);
    if (!normalizedUsername) return authValidation("invalid_username", "Informe um usuario valido");
    if (this.users.some((user) => user.username === normalizedUsername)) return authValidation("user_already_exists", "Usuario ja cadastrado");
    if (!validPassword(password)) return authValidation("invalid_password", "Senha deve ter pelo menos 4 caracteres");
    const user = {
      username: normalizedUsername,
      displayName: cleanDisplayName(displayName) || normalizedUsername,
      role: normalizeRole(role),
      active: true,
      ...this.hashPassword(password),
      createdAt: this.now().toISOString(),
      updatedAt: this.now().toISOString()
    };
    this.users.push(user);
    await this.persist();
    return { ok: true, user: this.publicUser(user) };
  }

  async updateUser(username, { displayName, role } = {}) {
    await this.ensureLoaded();
    const user = this.findUser(username);
    if (!user) return { ok: false, statusCode: 404, error: "user_not_found", message: "Usuario nao encontrado" };
    if (this.isFixedUser(user.username)) return fixedUserValidation();
    if (displayName !== undefined) user.displayName = cleanDisplayName(displayName) || user.username;
    if (role !== undefined) user.role = normalizeRole(role);
    user.updatedAt = this.now().toISOString();
    this.refreshUserSessions(user);
    await this.persist();
    await this.persistSessions();
    return { ok: true, user: this.publicUser(user) };
  }

  async setUserActive(username, active = true) {
    await this.ensureLoaded();
    const user = this.findUser(username);
    if (!user) return { ok: false, statusCode: 404, error: "user_not_found", message: "Usuario nao encontrado" };
    if (this.isFixedUser(user.username)) return fixedUserValidation();
    user.active = Boolean(active);
    user.updatedAt = this.now().toISOString();
    if (!user.active) this.dropUserSessions(user.username);
    await this.persist();
    await this.persistSessions();
    return { ok: true, user: this.publicUser(user) };
  }

  async changePassword(username, { password = "" } = {}) {
    await this.ensureLoaded();
    const user = this.findUser(username);
    if (!user) return { ok: false, statusCode: 404, error: "user_not_found", message: "Usuario nao encontrado" };
    if (this.isFixedUser(user.username)) return fixedUserValidation();
    if (!validPassword(password)) return authValidation("invalid_password", "Senha deve ter pelo menos 4 caracteres");
    Object.assign(user, this.hashPassword(password), { updatedAt: this.now().toISOString() });
    this.dropUserSessions(user.username);
    await this.persist();
    await this.persistSessions();
    return { ok: true, user: this.publicUser(user) };
  }

  async ensureLoaded() {
    if (this.loaded) return;

    if (!this.usersFile) {
      this.users = mergeFixedUsers(this.users, this.fixedUsers).users;
      this.loaded = true;
      return;
    }

    let shouldPersist = false;
    try {
      const raw = await readFile(this.usersFile, "utf8");
      const parsed = JSON.parse(raw);
      this.users = Array.isArray(parsed.users) ? parsed.users : [];
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
      this.users = this.users.map((user) => ({ active: true, ...user }));
      shouldPersist = true;
    }

    const merged = mergeFixedUsers(this.users, this.fixedUsers);
    this.users = merged.users;
    this.loaded = true;
    if (shouldPersist || merged.changed) await this.persist();
  }

  async persist() {
    if (!this.usersFile) return;
    await mkdir(dirname(this.usersFile), { recursive: true });
    const payload = {
      updatedAt: this.now().toISOString(),
      users: this.users
    };
    await writeFile(this.usersFile, JSON.stringify(payload, null, 2));
  }

  async ensureSessionsLoaded() {
    if (this.sessionsLoaded || !this.sessionsFile) {
      this.sessionsLoaded = true;
      return;
    }
    try {
      const raw = await readFile(this.sessionsFile, "utf8");
      const parsed = JSON.parse(raw);
      const now = this.now().getTime();
      const sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
      this.sessions = new Map(sessions
        .filter((session) => session?.id && Date.parse(session.expiresAt) > now)
        .map((session) => [session.id, session]));
    } catch (error) {
      if (error.code !== "ENOENT" && !(error instanceof SyntaxError)) throw error;
      this.sessions = new Map();
    }
    this.sessionsLoaded = true;
  }

  async persistSessions() {
    if (!this.sessionsFile || !this.sessionsLoaded) return;
    await mkdir(dirname(this.sessionsFile), { recursive: true });
    const payload = {
      updatedAt: this.now().toISOString(),
      sessions: [...this.sessions.values()]
    };
    await writeFile(this.sessionsFile, JSON.stringify(payload, null, 2));
  }

  findUser(username) {
    const normalizedUsername = normalizeUsername(username);
    return this.users.find((user) => user.username === normalizedUsername);
  }

  isFixedUser(username) {
    const normalizedUsername = normalizeUsername(username);
    return this.fixedUsers.some((user) => normalizeUsername(user.username) === normalizedUsername);
  }

  hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = crypto.scryptSync(String(password || ""), salt, 32).toString("hex");
    return { salt, passwordHash };
  }

  refreshUserSessions(user) {
    const publicUser = this.publicUser(user);
    for (const session of this.sessions.values()) {
      if (session.user?.username === user.username) session.user = publicUser;
    }
  }

  dropUserSessions(username) {
    for (const [sessionId, session] of this.sessions.entries()) {
      if (session.user?.username === username) this.sessions.delete(sessionId);
    }
  }

  sessionFromRequest(req) {
    const token = parseCookies(req.headers.cookie || "")[COOKIE_NAME];
    if (!token) return null;
    const sessionId = this.verifyToken(token);
    if (!sessionId) return null;
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    if (new Date(session.expiresAt).getTime() <= this.now().getTime()) {
      this.sessions.delete(sessionId);
      return null;
    }
    return session;
  }

  verifyPassword(user, password) {
    const hash = crypto.scryptSync(String(password || ""), user.salt, 32);
    const expected = Buffer.from(user.passwordHash, "hex");
    return expected.length === hash.length && crypto.timingSafeEqual(expected, hash);
  }

  publicUser(user) {
    return { username: user.username, role: user.role, displayName: user.displayName || user.username, active: user.active !== false };
  }

  sessionCookie(sessionId, { expiresAt } = {}) {
    const token = `${sessionId}.${this.sign(sessionId)}`;
    const expires = expiresAt ? `; Expires=${new Date(expiresAt).toUTCString()}` : "";
    return `${COOKIE_NAME}=${token}; Path=/; HttpOnly; SameSite=Lax${expires}`;
  }

  clearCookie() {
    return `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;
  }

  sign(value) {
    return crypto.createHmac("sha256", this.secret).update(value).digest("base64url");
  }

  verifyToken(token = "") {
    const [sessionId, signature] = String(token).split(".");
    if (!sessionId || !signature) return null;
    const expected = this.sign(sessionId);
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !crypto.timingSafeEqual(left, right)) return null;
    return sessionId;
  }
}

function mergeFixedUsers(users = [], fixedUsers = []) {
  const merged = (Array.isArray(users) ? users : []).map((user) => ({ ...user }));
  let changed = false;

  for (const fixedUser of Array.isArray(fixedUsers) ? fixedUsers : []) {
    const normalizedUsername = normalizeUsername(fixedUser.username);
    if (!normalizedUsername) continue;
    const normalizedFixedUser = {
      ...fixedUser,
      username: normalizedUsername,
      displayName: cleanDisplayName(fixedUser.displayName) || normalizedUsername,
      role: normalizeRole(fixedUser.role),
      active: true
    };
    const index = merged.findIndex((user) => normalizeUsername(user.username) === normalizedUsername);
    if (index < 0) {
      merged.push({ ...normalizedFixedUser });
      changed = true;
      continue;
    }
    const current = merged[index];
    if (Object.keys(normalizedFixedUser).some((key) => current[key] !== normalizedFixedUser[key])) changed = true;
    merged[index] = { ...current, ...normalizedFixedUser };
  }

  return { users: merged, changed };
}

function normalizeUsername(username = "") {
  return String(username || "").trim().toLowerCase().replace(/[^a-z0-9._-]/g, "");
}

function loginUsernameCandidates(username = "") {
  const raw = String(username || "").trim().toLowerCase();
  const normalized = normalizeUsername(raw);
  const separatorAsDot = normalizeUsername(raw.replace(/[,\s_-]+/g, "."));
  return new Set([raw, normalized, separatorAsDot].filter(Boolean));
}

function normalizeRole(role = "ATENDENTE") {
  const value = String(role || "").trim().toUpperCase();
  return AUTH_ROLES.includes(value) ? value : "ATENDENTE";
}

function cleanDisplayName(value = "") {
  return String(value || "").trim().slice(0, 80);
}

function validPassword(password = "") {
  return String(password || "").length >= 4;
}

function authValidation(error, message) {
  return { ok: false, statusCode: 400, error, message };
}

function fixedUserValidation() {
  return {
    ok: false,
    statusCode: 409,
    error: "fixed_user_immutable",
    message: "Usuario administrativo fixo nao pode ser alterado"
  };
}

export function parseCookies(header = "") {
  return String(header || "").split(";").reduce((cookies, part) => {
    const [rawName, ...rest] = part.trim().split("=");
    if (!rawName) return cookies;
    cookies[rawName] = rest.join("=");
    return cookies;
  }, {});
}
