import { scriptKeyNamespace } from "./storage"

export interface BMWSessionSecrets {
  schemaVersion: 1
  accessToken: string
  refreshToken: string
  gcid: string
  accessTokenExpiresAt: string
  issuedAt: string
  contractVersion: "5.14.0-compat"
}

// 每个脚本实例（按脚本命名空间）自己的 Keychain 键，避免同一设备多份脚本互相覆盖会话
const NS = scriptKeyNamespace()
const SESSION_KEY = `bmw.companion.v2.${NS}.session`
const CREDENTIALS_KEY = `bmw.companion.v2.${NS}.credentials`
// 旧版固定 key（仅用于升级时迁移）
const LEGACY_SESSION_KEY = "bmw.companion.v1.session"
const LEGACY_CREDENTIALS_KEY = "bmw.companion.v1.credentials"
const KEYCHAIN_OPTIONS = {
  accessibility: "first_unlock_this_device" as const,
  synchronizable: false,
}

function isSession(value: unknown): value is BMWSessionSecrets {
  if (!value || typeof value !== "object") return false
  const session = value as Partial<BMWSessionSecrets>
  return session.schemaVersion === 1 &&
    typeof session.accessToken === "string" &&
    session.accessToken.length > 20 &&
    typeof session.refreshToken === "string" &&
    session.refreshToken.length > 20 &&
    typeof session.gcid === "string" &&
    session.gcid.length > 3 &&
    typeof session.accessTokenExpiresAt === "string" &&
    Number.isFinite(Date.parse(session.accessTokenExpiresAt)) &&
    typeof session.issuedAt === "string" &&
    session.contractVersion === "5.14.0-compat"
}

export function loadSession(): BMWSessionSecrets | null {
  const raw = Keychain.get(SESSION_KEY, { synchronizable: false })
  if (raw) {
    try {
      const value = JSON.parse(raw) as unknown
      return isSession(value) ? value : null
    } catch {
      return null
    }
  }
  // 兼容旧版本：迁移固定 key 的会话到当前脚本命名空间
  const legacy = Keychain.get(LEGACY_SESSION_KEY, { synchronizable: false })
  if (legacy) {
    try {
      const value = JSON.parse(legacy) as unknown
      if (isSession(value)) {
        try {
          Keychain.set(SESSION_KEY, JSON.stringify(value), KEYCHAIN_OPTIONS)
          Keychain.remove(LEGACY_SESSION_KEY, { synchronizable: false })
        } catch {}
        return value
      }
    } catch {}
  }
  return null
}

export function saveSession(session: BMWSessionSecrets): void {
  if (!isSession(session)) throw new Error("SESSION_INVALID")
  const saved = Keychain.set(SESSION_KEY, JSON.stringify(session), KEYCHAIN_OPTIONS)
  if (!saved) throw new Error("SESSION_KEYCHAIN_WRITE_FAILED")
}

export function removeSession(): void {
  const removed = Keychain.remove(SESSION_KEY, { synchronizable: false })
  if (!removed && Keychain.contains(SESSION_KEY, { synchronizable: false })) {
    throw new Error("SESSION_KEYCHAIN_REMOVE_FAILED")
  }
}

export function hasUsableSession(now = Date.now()): boolean {
  const session = loadSession()
  return Boolean(session && Date.parse(session.accessTokenExpiresAt) > now + 60_000)
}

// —— 登录凭证记录（仅保存手机号与登录方式；密码登录已停用，不再保存密码）——
// 存储位置：系统 Keychain，且 **仅本机** ——
//   · synchronizable: false  → 不同步 iCloud 钥匙串（不上云）
//   · accessibility: first_unlock_this_device → 不随备份迁移到其他设备
export type LoginMethod = "sms"

export interface BMWCredentials {
  schemaVersion: 1
  loginMethod: LoginMethod | "password"
  mobile: string
  savedAt: string
}

function isCredentials(value: unknown): value is BMWCredentials {
  if (!value || typeof value !== "object") return false
  const record = value as Partial<BMWCredentials>
  if (record.schemaVersion !== 1) return false
  if (record.loginMethod !== "password" && record.loginMethod !== "sms") return false
  if (typeof record.mobile !== "string" || !/^86\d{11}$/.test(record.mobile)) return false
  return true
}

export function loadCredentials(): BMWCredentials | null {
  const raw = Keychain.get(CREDENTIALS_KEY, { synchronizable: false })
  if (raw) {
    try {
      const value = JSON.parse(raw) as unknown
      return isCredentials(value) ? value : null
    } catch {
      return null
    }
  }
  const legacy = Keychain.get(LEGACY_CREDENTIALS_KEY, { synchronizable: false })
  if (legacy) {
    try {
      const value = JSON.parse(legacy) as unknown
      if (isCredentials(value)) {
        try {
          Keychain.set(CREDENTIALS_KEY, JSON.stringify(value), KEYCHAIN_OPTIONS)
          Keychain.remove(LEGACY_CREDENTIALS_KEY, { synchronizable: false })
        } catch {}
        return value
      }
    } catch {}
  }
  return null
}

// 记录本次登录方式（仅手机号，不保存密码）。写入失败不影响登录本身。
export function saveCredentials(mobile: string, loginMethod: LoginMethod): void {
  const record: BMWCredentials = { schemaVersion: 1, loginMethod, mobile, savedAt: new Date().toISOString() }
  try {
    Keychain.set(CREDENTIALS_KEY, JSON.stringify(record), KEYCHAIN_OPTIONS)
  } catch {
    // 忽略：不影响登录
  }
}

export function removeCredentials(): void {
  try {
    if (Keychain.contains(CREDENTIALS_KEY, { synchronizable: false })) {
      Keychain.remove(CREDENTIALS_KEY, { synchronizable: false })
    }
  } catch {
    // 忽略
  }
}

export function makeSession(input: {
  accessToken: string
  refreshToken: string
  gcid: string
  expiresInSeconds?: number
  now?: Date
}): BMWSessionSecrets {
  const now = input.now ?? new Date()
  const expiresIn = Math.max(60, Math.min(input.expiresInSeconds ?? 3000, 86_400))
  return {
    schemaVersion: 1,
    accessToken: input.accessToken,
    refreshToken: input.refreshToken,
    gcid: input.gcid,
    accessTokenExpiresAt: new Date(now.getTime() + expiresIn * 1000).toISOString(),
    issuedAt: now.toISOString(),
    contractVersion: "5.14.0-compat",
  }
}
