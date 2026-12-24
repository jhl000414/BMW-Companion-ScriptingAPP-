import { Script } from "scripting"
import type { VehicleSnapshot } from "./domain"
import {
  fetchFirstVehicleSnapshot,
  isSessionExpiredError,
  renewSession,
} from "./bmw-client"
import { refreshMapSnapshot } from "./map-snapshot"
import { loadSession, saveSession, type BMWSessionSecrets } from "./session-vault"
import { applyCustomIdentity, loadSettings, saveConnectedSnapshot, setRuntimeMode } from "./storage"

// 连接态刷新唯一入口：车况页下拉刷新 / 首页刷新 / 组件定时刷新共用。
// 流程：按需续期 → 拉取快照 → 落盘 + 切连接态 → 异步刷新组件地图。
// 凭证失效时自愈（见 recoverSession）；失败向上抛出，由调用方决定回退策略。

// 快过期（60 秒内）时续期，否则直接用现有 access token
async function withFreshToken(session: BMWSessionSecrets): Promise<BMWSessionSecrets> {
  if (Date.parse(session.accessTokenExpiresAt) > Date.now() + 60_000) return session
  const next = await renewSession(session)
  saveSession(next)
  return next
}

// 凭证失效时尽力恢复：
//   ① 先强制续期（refresh_token 还有效时最省事）
//   ② 续期被拒 → 抛 SESSION_EXPIRED，由界面提示「登录已过期，请重新登录」
//      （密码登录已停用，不再有自动重新登录分支）
async function recoverSession(session: BMWSessionSecrets): Promise<BMWSessionSecrets> {
  try {
    const renewed = await renewSession(session)
    saveSession(renewed)
    return renewed
  } catch (error) {
    if (!isSessionExpiredError(error)) throw error
  }
  throw new Error("SESSION_EXPIRED")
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
  const initial = loadSession()
  if (!initial) throw new Error("SESSION_MISSING")
  let session: BMWSessionSecrets
  try {
    session = await withFreshToken(initial)
  } catch (error) {
    // 续期阶段失败（登录凭证失效）→ 自愈一次
    if (!isSessionExpiredError(error)) throw error
    session = await recoverSession(initial)
  }
  try {
    return await persistSnapshot(session)
  } catch (error) {
    // 时间未到但服务端已拒绝（token 被吊销 / refresh_token 失效）→ 用最新落盘会话自愈后重试一次
    if (!isSessionExpiredError(error)) throw error
    const latest = loadSession() ?? session
    return await persistSnapshot(await recoverSession(latest))
  }
}
