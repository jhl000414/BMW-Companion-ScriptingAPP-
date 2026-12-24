import { Script } from "scripting"
import type { CompanionSettings, Freshness, VehicleSnapshot, WidgetAppearance, WidgetParameter } from "./domain"
import { makeDemoSnapshot, makeUnavailableSnapshot } from "./fixtures"

// 稳定 8 位哈希：用于中文/非 ASCII 脚本名生成唯一命名空间（旧逻辑会全部折叠成同一个 key）
function stableNamespaceHash(value: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x1000193
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = (Math.imul(h2 ^ c, 0x85ebca6b) + c) >>> 0
  }
  return (h1.toString(16).padStart(8, "0") + h2.toString(16).padStart(8, "0")).slice(0, 8)
}

// 当前脚本名（App 与桌面组件返回一致）→ 生成共享 key 的唯一前缀。
// 用户可能在同一设备添加多个脚本（每辆一台车），每个脚本必须使用自己的
// 共享 key，否则第二个脚本会覆盖第一个脚本的组件数据。
export function scriptKeyNamespace(): string {
  const name = typeof Script !== "undefined" && Script.name ? Script.name : "bmw-companion"
  const trimmed = name.trim()
  // ASCII 脚本名：沿用原逻辑（保持与旧版本 key 一致，如 “BMW MINI Linker” → bmw-mini-linker）
  if (/^[\x20-\x7e]+$/.test(trimmed)) {
    const safe = trimmed.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    if (safe) return safe
  }
  // 中文/特殊字符脚本名：旧逻辑会变空 → 全部落到 bmw-companion 互相覆盖，改用稳定哈希
  return `bmw-${stableNamespaceHash(trimmed || "bmw-companion")}`
}

const NS = scriptKeyNamespace()
const LEGACY_NS = "bmw-companion"
const SNAPSHOT_KEY = `bmw.companion.v2.${NS}.snapshot.demo-bmw-i4`
const NETWORK_SNAPSHOT_KEY = `bmw.companion.v2.${NS}.snapshot.connected`
const WIDGET_SNAPSHOT_KEY = `bmw.companion.v2.${NS}.snapshot.widget-projection`
const RUNTIME_MODE_KEY = `bmw.companion.v2.${NS}.runtimeMode`
const SETTINGS_KEY = `bmw.companion.v2.${NS}.settings`
const WIDGET_RELOAD_KEY = `bmw.companion.v2.${NS}.widget.lastReloadAt`

// 旧版中文脚本名全部用的 bmw-companion 命名空间：首次升级到哈希命名空间时把旧数据搬过来，避免重配
if (NS !== LEGACY_NS && NS.startsWith("bmw-")) {
  const legacyKeys: Array<[string, string, boolean]> = [
    [SETTINGS_KEY, `bmw.companion.v2.${LEGACY_NS}.settings`, true],
    [SNAPSHOT_KEY, `bmw.companion.v2.${LEGACY_NS}.snapshot.demo-bmw-i4`, false],
    [NETWORK_SNAPSHOT_KEY, `bmw.companion.v2.${LEGACY_NS}.snapshot.connected`, false],
    [WIDGET_SNAPSHOT_KEY, `bmw.companion.v2.${LEGACY_NS}.snapshot.widget-projection`, true],
    [RUNTIME_MODE_KEY, `bmw.companion.v2.${LEGACY_NS}.runtimeMode`, true],
    [WIDGET_RELOAD_KEY, `bmw.companion.v2.${LEGACY_NS}.widget.lastReloadAt`, false],
  ]
  try {
    for (const [nextKey, legacyKey, shared] of legacyKeys) {
      if (nextKey === legacyKey) continue
      const opts = shared ? { shared: true } : undefined
      const existing = Storage.get(nextKey, opts)
      if (existing !== undefined && existing !== null) continue
      const legacy = Storage.get(legacyKey, opts)
      if (legacy === undefined || legacy === null) continue
      Storage.set(nextKey, legacy, opts)
      try { Storage.remove(legacyKey, opts) } catch {}
    }
  } catch {}
}

// 桌面组件是独立扩展进程，读不到主 App 的插件私有存储；
// 以下 key 是组件正常工作必需的，保留在跨环境共享域（不含敏感信息）。
const SHARED = { shared: true }

export const defaultSettings: CompanionSettings = {
  schemaVersion: 1,
  privacyMode: false,
  freshnessMinutes: 15,
  staleHours: 6,
  refreshIntervalMinutes: 30,
  defaultVehicleId: "demo-bmw-i4",
  selectedVin: "",
  noTiresLine1: "",
  noTiresLine2: "",
  savedPhone: "",
  lastSeenVersion: "",
  alwaysDarkBackground: false,
  holidayThemesEnabled: true,
  holidayThemesAutomatic: true,
  energyTypeOverrides: {},
  fuelConsumptionMode: "lastTrip",
  customCarImageUrl: "",
  customCarImageEnabled: false,
  customDisplayName: "",
  showPlate: true,
  customWallpaperEnabled: false,
  wallpaperKind: "none",
  wallpaperColorTop: "#0A84FF",
  wallpaperColorBottom: "#5E5CE6",
  wallpaperDim: 0.35,
}

export function loadSettings(): CompanionSettings {
  const value = Storage.get<CompanionSettings>(SETTINGS_KEY, SHARED)
  if (!value || value.schemaVersion !== 1) {
    Storage.set(SETTINGS_KEY, defaultSettings, SHARED)
    return defaultSettings
  }
  const merged = { ...defaultSettings, ...value }
  // 早期只有图片壁纸开关。主题结束后继续使用原图。
  if (value.wallpaperKind == null && value.customWallpaperEnabled === true) merged.wallpaperKind = "photo"
  // 丢弃已经废弃的旧配置字段（nonceProvider / customNonceUrl）
  const legacy = merged as unknown as Record<string, unknown>
  delete legacy.nonceProvider
  delete legacy.customNonceUrl
  return legacy as unknown as CompanionSettings
}

// 沿用原有开关，预览中的临时配色不会写入共享设置。
export function widgetAppearance(settings: CompanionSettings = loadSettings()): WidgetAppearance {
  return settings.alwaysDarkBackground === true ? "dark" : "system"
}

export function saveSettings(settings: CompanionSettings): CompanionSettings {
  const next = { ...defaultSettings, ...settings, schemaVersion: 1 as const }
  Storage.set(SETTINGS_KEY, next, SHARED)
  return next
}

export type RuntimeMode = "demo" | "connected"

export function loadRuntimeMode(): RuntimeMode {
  return Storage.get<RuntimeMode>(RUNTIME_MODE_KEY, SHARED) === "connected" ? "connected" : "demo"
}

export function setRuntimeMode(mode: RuntimeMode): void {
  Storage.set(RUNTIME_MODE_KEY, mode, SHARED)
}

export function loadConnectedSnapshot(): VehicleSnapshot | null {
  // 插件私有存储（per-script）：数据只属于本插件。注意：桌面组件可能读不到
  // 主 App 写入的私有数据（组件扩展与主 App 存储隔离），若组件失效需改回共享池。
  const value = Storage.get<VehicleSnapshot>(NETWORK_SNAPSHOT_KEY)
  return isValidSnapshot(value) && value.source === "network" ? value : null
}

export function saveConnectedSnapshot(snapshot: VehicleSnapshot): VehicleSnapshot {
  if (!isValidSnapshot(snapshot) || snapshot.source !== "network") {
    throw new Error("CONNECTED_SNAPSHOT_INVALID")
  }
  Storage.set(NETWORK_SNAPSHOT_KEY, snapshot)
  const widgetProjection: VehicleSnapshot = {
    ...snapshot,
    identity: { ...snapshot.identity, plateMasked: snapshot.identity.plateMasked },
  }
  Storage.set(WIDGET_SNAPSHOT_KEY, widgetProjection, SHARED)
  return snapshot
}

// 兑底：应用用户手动指定的能源类型覆盖（按 VIN）。自动识别失败/有误时使用。
export function applyEnergyOverride(snapshot: VehicleSnapshot): VehicleSnapshot {
  const key = snapshot.vin ?? snapshot.localVehicleId
  const override = loadSettings().energyTypeOverrides?.[key]
  if (override &&
      (override === "fuel" || override === "electric" || override === "hybrid") &&
      override !== snapshot.energy.type) {
    return { ...snapshot, energy: { ...snapshot.energy, type: override } }
  }
  return snapshot
}

// 自定义车辆显示名称（按 VIN 优先，未命中时回退到全局配置）
export function customDisplayNameFor(vin?: string): string {
  const settings = loadSettings()
  const key = vin?.trim().toUpperCase()
  const perVin = key ? settings.customDisplayNames?.[key] : undefined
  return (perVin ?? settings.customDisplayName ?? "").trim()
}

// 自定义车辆图配置（按 VIN 优先，未命中时回退到全局配置）
export interface CustomCarImageConfig {
  url: string
  enabled: boolean
  updatedAt: string
}

export function customCarImageConfig(vin?: string): CustomCarImageConfig {
  const settings = loadSettings()
  const key = vin?.trim().toUpperCase()
  const url = (key ? settings.customCarImageUrlByVin?.[key] : undefined) ?? settings.customCarImageUrl ?? ""
  const enabledRaw = key && settings.customCarImageEnabledByVin && key in settings.customCarImageEnabledByVin
    ? settings.customCarImageEnabledByVin[key]
    : settings.customCarImageEnabled
  const updatedAt = (key ? settings.customCarImageUpdatedAtByVin?.[key] : undefined) ?? settings.customCarImageUpdatedAt ?? ""
  return { url, enabled: enabledRaw !== false && Boolean(url || updatedAt), updatedAt }
}

export function isUnavailableSnapshot(snapshot: VehicleSnapshot): boolean {
  return snapshot.source === "unavailable"
}

// 自定义车辆显示名称：只覆盖展示用的 identity.displayName（不影响存储的原始快照）
export function applyCustomIdentity(snapshot: VehicleSnapshot): VehicleSnapshot {
  const name = customDisplayNameFor(snapshot.vin)
  if (!name || name === snapshot.identity.displayName) return snapshot
  return { ...snapshot, identity: { ...snapshot.identity, displayName: name } }
}

export function loadWidgetSnapshot(): VehicleSnapshot {
  if (loadRuntimeMode() === "connected") {
    const projected = Storage.get<VehicleSnapshot>(WIDGET_SNAPSHOT_KEY, SHARED)
    if (isValidSnapshot(projected) && projected.source === "network") {
      return applyCustomIdentity(applyEnergyOverride(projected))
    }
    // 连接模式但没有有效缓存：不得把演示车辆数据当成真实车况
    return applyCustomIdentity(makeUnavailableSnapshot())
  }
  const demo = Storage.get<VehicleSnapshot>(SNAPSHOT_KEY)
  return applyCustomIdentity(applyEnergyOverride(isValidSnapshot(demo) ? demo : makeDemoSnapshot()))
}

export function loadSnapshot(): VehicleSnapshot {
  if (loadRuntimeMode() === "connected") {
    const connected = loadConnectedSnapshot()
    if (connected) return applyCustomIdentity(applyEnergyOverride(connected))
    // 连接模式下缓存缺失/损坏：返回“数据不可用”占位，只有 demo 模式才展示演示数据
    return applyCustomIdentity(makeUnavailableSnapshot())
  }
  const value = Storage.get<VehicleSnapshot>(SNAPSHOT_KEY)
  if (!isValidSnapshot(value)) {
    const seeded = makeDemoSnapshot()
    Storage.set(SNAPSHOT_KEY, seeded)
    return applyCustomIdentity(applyEnergyOverride(seeded))
  }
  return applyCustomIdentity(applyEnergyOverride(value))
}

export function refreshDemoSnapshot(): VehicleSnapshot {
  const current = loadSnapshot()
  const now = new Date()
  const next: VehicleSnapshot = {
    ...current,
    fetchedAt: now.toISOString(),
    cachedAt: now.toISOString(),
    source: "fixture",
  }
  Storage.set(SNAPSHOT_KEY, next)
  return next
}

export function resetDemoSnapshot(): VehicleSnapshot {
  const next = makeDemoSnapshot()
  Storage.set(SNAPSHOT_KEY, next)
  return next
}

export function recordWidgetReload(): void {
  Storage.set(WIDGET_RELOAD_KEY, new Date().toISOString())
}

export function parseWidgetParameter(raw?: string): WidgetParameter {
  if (!raw?.trim()) return {}
  try {
    const value = JSON.parse(raw) as WidgetParameter
    return value && typeof value === "object" ? value : {}
  } catch {
    return {}
  }
}

export function resolvePrivacy(parameter: WidgetParameter, settings = loadSettings()): boolean {
  if (parameter.privacy === "on") return true
  if (parameter.privacy === "off") return false
  return settings.privacyMode
}

export function getFreshness(snapshot: VehicleSnapshot | null, now = Date.now()): Freshness {
  if (!snapshot) return "missing"
  if (!isValidSnapshot(snapshot)) return "invalid"
  const settings = loadSettings()
  const cachedAt = new Date(snapshot.cachedAt).getTime()
  if (!Number.isFinite(cachedAt)) return "invalid"
  // 数据有效性以车辆真实上报时间优先：车辆很久以前上报、刚刚拉取也不算“最新”
  const observedAt = snapshot.vehicleObservedAt ? Date.parse(snapshot.vehicleObservedAt) : NaN
  const effective = Number.isFinite(observedAt) ? Math.min(cachedAt, observedAt) : cachedAt
  const ageMinutes = Math.max(0, (now - effective) / 60000)
  if (ageMinutes <= settings.freshnessMinutes) return "fresh"
  if (ageMinutes <= settings.staleHours * 60) return "stale"
  return "expired"
}

function isValidSnapshot(value: VehicleSnapshot | null): value is VehicleSnapshot {
  return Boolean(
    value &&
    value.schemaVersion === 1 &&
    value.localVehicleId &&
    value.identity?.displayName &&
    value.access?.lock &&
    Array.isArray(value.checks) &&
    typeof value.cachedAt === "string" &&
    Number.isFinite(Date.parse(value.cachedAt)) &&
    typeof value.fetchedAt === "string" &&
    Number.isFinite(Date.parse(value.fetchedAt)) &&
    (value.energy.levelPercent == null ||
      (Number.isFinite(value.energy.levelPercent) && value.energy.levelPercent >= 0 && value.energy.levelPercent <= 100)),
  )
}
