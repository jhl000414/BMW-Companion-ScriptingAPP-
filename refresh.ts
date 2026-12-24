import { Script } from "scripting"
import type { VehicleSnapshot } from "./domain"
import {
  fetchFirstVehicleSnapshot,
  isSessionExpiredError,
  renewSession,
} from "./bmw-client"
import { refreshMapSnapshot } from "./map-snapshot"
import { loadSession, saveSession, type BMWSessionSecrets } from "./session-vault"
import { applyCustomIdentity, loadRuntimeMode, loadSettings, saveConnectedSnapshot, scriptKeyNamespace, setRuntimeMode } from "./storage"

// 只共享验证结果和签发时间。新登录的会话不会继承旧会话的失败记录。
type Check = "ready" | "expired" | "empty" | "unchecked"
const checkKey = `bmw.companion.v2.${scriptKeyNamespace()}.connection-check`
const shared = { shared: true }
function lastCheck(session: BMWSessionSecrets): Check {
  const saved = Storage.get<{ issuedAt: string; state: Check }>(checkKey, shared)
  return saved && saved.issuedAt === session.issuedAt ? saved.state : "unchecked"
}

function recordCheck(session: BMWSessionSecrets, state: Check) {
  if (loadSession()?.issuedAt !== session.issuedAt || lastCheck(session) === state) return
  Storage.set(checkKey, { issuedAt: session.issuedAt, state }, shared)
}

export function isLoginRequired(): boolean {
  const session = loadSession()
  // 锁屏扩展暂时读不到钥匙串时，不据此认定车主已退出。
  return session ? lastCheck(session) === "expired" : Script.env !== "widget" && loadRuntimeMode() === "connected"
}

export function connectionStatusLabel(): string {
  const session = loadSession()
  if (!session) return loadRuntimeMode() === "connected" ? "请重新登录" : "未连接"
  const state = lastCheck(session)
  if (state === "expired") return "请重新登录"
  if (state === "empty") return "暂无车辆"
  if (state !== "ready" || Date.parse(session.accessTokenExpiresAt) <= Date.now()) return "待验证"
  return "已连接"
}

// 连接页、切换车辆和车况刷新共用原有续期流程。只在确认失效时要求重新登录。
export async function withConnectedSession<T>(read: (session: BMWSessionSecrets) => Promise<T>): Promise<T> {
  const initial = loadSession()
  if (!initial) throw new Error("SESSION_MISSING")
  if (lastCheck(initial) === "expired") throw new Error("SESSION_EXPIRED")
  let session = initial
  const renew = async () => {
    const next = await renewSession(session)
    saveSession(next)
    session = next
  }
  try {
    const renewing = Date.parse(initial.accessTokenExpiresAt) <= Date.now() + 60_000
    if (renewing) await renew()
    let result: T
    try {
      result = await read(session)
    } catch (error) {
      if (renewing || !isSessionExpiredError(error)) throw error
      // 其他组件可能已完成续期。拿到新的本机会话时直接复查一次。
      const latest = loadSession()
      if (!latest) throw new Error("SESSION_MISSING")
      if (latest.issuedAt === session.issuedAt) await renew()
      else if (latest.gcid === session.gcid) session = latest
      else throw new Error("ACCOUNT_CHANGED")
      result = await read(session)
    }
    recordCheck(session, Array.isArray(result) && result.length === 0 ? "empty" : "ready")
    return result
  } catch (error) {
    const code = error instanceof Error ? error.message : ""
    // 参数错误、授权范围不足、离线、限流、无车辆等均不能直接注销账号。
    if (/^(SESSION_EXPIRED|AUTH_REFRESH_REJECTED|REFRESH_REJECTED|BMW_HTTP_401|BMW_NON_JSON_401|AUTH_SERVICE_NON_JSON_401)$/.test(code)) {
      recordCheck(session, "expired")
      throw new Error("SESSION_EXPIRED")
    }
    recordCheck(session, code === "VEHICLE_LIST_EMPTY" ? "empty" : "unchecked")
    throw error
  }
}

async function persistSnapshot(session: BMWSessionSecrets): Promise<VehicleSnapshot> {
  const next = await fetchFirstVehicleSnapshot(session, loadSettings().selectedVin || undefined)
  saveConnectedSnapshot(next)
  setRuntimeMode("connected")
  // App 后台预热。组件由大号视图按自身隐私选项加载并等待地图，小号、中号不请求地图。
  const displayed = applyCustomIdentity(next)
  if (Script.env !== "widget" && next.location && !loadSettings().privacyMode) {
    void refreshMapSnapshot(next.location.latitude, next.location.longitude, displayed.identity.displayName, next.vin)
  }
  return displayed
}

export async function refreshConnectedSnapshot(): Promise<VehicleSnapshot> {
  return withConnectedSession(persistSnapshot)
}
