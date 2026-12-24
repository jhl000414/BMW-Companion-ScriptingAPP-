import { fetch } from "scripting"
import type { ChargingState, KnownState, LockState, TireState, VehicleCheck, VehicleSnapshot } from "./domain"
import { BMW_HEADERS, BMW_HOST, brandUserAgent } from "./compat-config"
import { loginWithSmsCode, refreshAccessToken, sendLoginSmsCode } from "./auth-service"
import { makeSession, loadSession, saveSession, type BMWSessionSecrets } from "./session-vault"
import { applyEnergyOverride } from "./storage"
import { loadCustomCarImage } from "./assets"
import {
  cachedOfficialImage, decodeOfficialImage, imageHTTPFailure, unavailable, type ImageCheck,
} from "./official-image"
export { carImageCachePath } from "./official-image"

// 第三方登录辅助服务签发的短信挑战（ticket 由服务端签发，提交验证码时回传）
export interface SmsChallenge {
  mobile: string
  ticket: string
}

interface BMWLoginGrant {
  refreshToken: string
  gcid: string
}

interface RawVehicle {
  vin?: unknown
  brand?: unknown
  model?: unknown
  licensePlate?: unknown
  properties?: Record<string, any>
  [key: string]: unknown
}

function dataFromString(value: string): Data {
  const data = Data.fromString(value)
  if (!data) throw new Error("DATA_ENCODING_FAILED")
  return data
}

export function normalizedMobile(value: string): string {
  const digits = value.replace(/\D/g, "")
  const mobile = digits.startsWith("86") ? digits : digits.length === 11 ? `86${digits}` : digits
  if (!/^86\d{11}$/.test(mobile)) throw new Error("MOBILE_INVALID")
  return mobile
}

export async function requestJSON<T>(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<T> {
  const response = await fetch(`${BMW_HOST}${path}`, {
    method: init.method ?? "GET",
    headers: { ...BMW_HEADERS, ...init.headers },
    body: init.body,
    timeout: 15,
    handleRedirect: async request => request.url.startsWith(BMW_HOST) ? request : null,
    debugLabel: `BMW ${path}`,
  })
  const text = await response.text()
  if (text.length > 2_000_000) throw new Error("BMW_RESPONSE_TOO_LARGE")
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch {
    throw new Error(`BMW_NON_JSON_${response.status}`)
  }
  if (!response.ok) {
    // 宝马会用 description 给出可读原因（如「账户已被锁定」），透出来供界面展示
    const description = (value as { description?: unknown } | null)?.description
    const error = new Error(`BMW_HTTP_${response.status}`) as Error & { serverMessage?: string }
    if (typeof description === "string" && description.trim()) {
      error.serverMessage = description.trim().slice(0, 200)
      console.warn(`BMW HTTP ${response.status} @ ${path}:`, error.serverMessage)
    }
    throw error
  }
  return value as T
}

export function uuidv4(): string {
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
    const r = (Math.random() * 16) | 0
    const v = c === "x" ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

async function renewGrant(grant: BMWLoginGrant): Promise<BMWSessionSecrets> {
  const tokens = await refreshAccessToken(grant.refreshToken, grant.gcid)
  return makeSession({
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken ?? grant.refreshToken,
    gcid: grant.gcid,
    expiresInSeconds: tokens.expiresInSeconds,
  })
}

export async function requestSmsCode(phone: string): Promise<SmsChallenge> {
  const mobile = normalizedMobile(phone)
  const ticket = await sendLoginSmsCode(mobile)
  return { mobile, ticket }
}

export async function loginWithSms(challenge: SmsChallenge, code: string): Promise<BMWSessionSecrets> {
  const otpMsg = code.replace(/\D/g, "")
  if (!/^\d{4,8}$/.test(otpMsg)) throw new Error("SMS_CODE_INVALID")
  const grant = await loginWithSmsCode(challenge.ticket, otpMsg)
  return renewGrant(grant)
}

// 并发续期去重：多个调用方（首页刷新 / 组件刷新 / 车辆图）同时触发续期时共用同一次请求与结果
let renewInFlight: Promise<BMWSessionSecrets> | null = null

export async function renewSession(session: BMWSessionSecrets): Promise<BMWSessionSecrets> {
  if (renewInFlight) return renewInFlight
  const task = (async () => {
    const next = await renewGrant({ refreshToken: session.refreshToken, gcid: session.gcid })
    try { saveSession(next) } catch {}
    return next
  })()
  renewInFlight = task
  try {
    return await task
  } finally {
    if (renewInFlight === task) renewInFlight = null
  }
}

// 判断错误是否属于「登录凭证失效」（token / refresh_token 被宝马拒绝）。
// 用于：非密码登录 → 提示「登录已过期」；密码登录 → 自动重新登录。
export function isSessionExpiredError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  if (message === "SESSION_EXPIRED" || message === "SESSION_MISSING") return true
  if (message === "REFRESH_TOKEN_CONTRACT_INVALID" || message === "LOGIN_TOKEN_CONTRACT_INVALID") return true
  if (message === "AUTH_REFRESH_REJECTED") return true
  return /^BMW_HTTP_(400|401|403|422)$/.test(message)
}

function knownState(value: unknown): KnownState {
  return value === "CLOSED" ? "closed" : value === "OPEN" ? "open" : "unknown"
}

function lockState(value: unknown): LockState {
  return value === "LOCKED" || value === "SECURED" ? "locked" :
    value === "UNLOCKED" ? "unlocked" : "unknown"
}

// 严格数值解析：只接受 number 或非空数值字符串；拒绝 null / undefined / 空串 / 布尔值（保留合法数字 0）
export function finiteNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (!trimmed) return undefined
    const parsed = Number(trimmed)
    return Number.isFinite(parsed) ? parsed : undefined
  }
  return undefined
}

type WheelKey = "frontLeft" | "frontRight" | "rearLeft" | "rearRight"
type TireDirection = "low" | "high" | "unknown"

// 比官方更敏感的偏低阈值：胎压低于该值（bar）时，即使 BMW 官方未报警也视为偏低
const TIRE_LOW_PRESSURE_BAR = 2.2

export function tire(
  value: any,
  options?: { official?: TireDirection },
): TireState | undefined {
  const current = finiteNumber(value?.status?.currentPressure)
  const target = finiteNumber(value?.status?.targetPressure)
  if (current == null && target == null) {
    // 没有任何数值时：仅官方明确点名该轮告警才标异常
    return options?.official ? { status: "warning" } : undefined
  }
  const pressureBar = current == null ? undefined : current / 100
  const targetBar = target == null ? undefined : target / 100
  let warning = false
  if (current != null) {
    if (pressureBar != null && pressureBar < TIRE_LOW_PRESSURE_BAR) {
      // 官方可能还未报警，但我们认为偏低
      warning = true
    } else if (target != null && current < target - 10) {
      warning = true
    } else if (options?.official) {
      // 官方胎压告警：有方向时结合当前值/目标值判断，避免把信号硬套到正常轮胎上
      if (target == null) warning = true
      else if (options.official === "low" && current <= target) warning = true
      else if (options.official === "high" && current >= target) warning = true
      else if (options.official === "unknown" && current !== target) warning = true
    }
  } else if (options?.official) {
    // 没有具体数值时，只对官方点名/通用告警的轮胎标记异常
    warning = true
  }
  return { pressureBar, targetBar, status: warning ? "warning" : "normal" }
}

// 从高级别告警中提取“哪个轮胎 / 低还是高”的信息，逐轮应用，避免一个告警标记四个轮胎
function tireWarnings(rawChecks: any[]): { named: Map<WheelKey, TireDirection>; generic?: TireDirection } {
  const named = new Map<WheelKey, TireDirection>()
  let generic: TireDirection | undefined
  for (const item of rawChecks) {
    const severity = String(item?.severity ?? "").trim().toUpperCase()
    if (!["HIGH", "HIGHEST", "CRITICAL"].includes(severity)) continue
    const tag = `${String(item?.type ?? "")} ${String(item?.id ?? "")}`.toUpperCase()
    if (!tag.includes("TIRE")) continue
    const text = rawText(item).toLowerCase()
    const direction: TireDirection = /过低|偏低|不足|under|low/.test(text)
      ? "low"
      : /过高|偏高|over|high|excess/.test(text)
        ? "high"
        : "unknown"
    const patterns: Array<[WheelKey, RegExp]> = [
      ["frontLeft", /左前|前左|front[\s_-]*left|\bfl\b/],
      ["frontRight", /右前|前右|front[\s_-]*right|\bfr\b/],
      ["rearLeft", /左后|后左|rear[\s_-]*left|\brl\b/],
      ["rearRight", /右后|后右|rear[\s_-]*right|\brr\b/],
    ]
    let matched = false
    for (const [key, pattern] of patterns) {
      if (pattern.test(text)) {
        named.set(key, direction)
        matched = true
      }
    }
    if (!matched) generic = direction
  }
  return { named, generic }
}

function wheelTireOptions(
  warnings: { named: Map<WheelKey, TireDirection>; generic?: TireDirection },
  key: WheelKey,
): { official?: TireDirection } | undefined {
  const named = warnings.named.get(key)
  if (named) return { official: named }
  if (warnings.generic && warnings.named.size === 0) return { official: warnings.generic }
  return undefined
}

const CHECK_TYPE_LABELS: Record<string, string> = {
  TIRE_PRESSURE: "胎压",
  ENGINE_OIL: "机油",
  FUEL: "燃油",
  FUEL_LEVEL: "燃油",
  RANGE: "续航里程",
  OIL_SERVICE: "保养",
  SERVICE: "保养",
  BRAKE_FLUID: "制动液",
  COOLANT: "冷却液",
  COOLANT_LEVEL: "冷却液",
  WASHER_FLUID: "玻璃水",
  WASHER_WATER: "玻璃水",
  BATTERY: "蓄电池",
  VEHICLE_STATUS: "车辆",
  VEHICLE: "车辆",
  DOOR: "车门",
  WINDOW: "车窗",
  ROOF: "天窗",
  TRUNK: "后备箱",
  HOOD: "引擎盖",
  EMISSION: "排放系统",
  EXHAUST: "排气系统",
  LIGHT: "灯光",
  AIR_FILTER: "空气滤芯",
  SPARK_PLUG: "火花塞",
  TIRE: "轮胎",
  AWD: "四驱系统",
  STEERING: "转向系统",
  SUSPENSION: "悬挂系统",
  AIRBAG: "安全气囊",
  SEAT_BELT: "安全带",
  ADBLUE: "尿素",
  DPF: "颗粒捕捉器",
  PARTICLE_FILTER: "颗粒捕捉器",
  DIESEL_PARTICLE_FILTER: "颗粒捕捉器",
}

function rawText(item: any): string {
  const candidates = [
    item?.name,
    item?.title,
    item?.text,
    item?.localizedText,
    item?.description,
    item?.message,
  ]
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) return candidate.trim()
  }
  return ""
}

function checkSeverity(item: any): VehicleCheck["severity"] {
  const severity = String(item?.severity ?? "").trim().toUpperCase()
  if (["HIGH", "HIGHEST", "CRITICAL"].includes(severity)) return "critical"
  return "warning"
}

// 严重程度（HIGH/HIGHEST/LOW…）只代表告警级别，不代表数值方向，不能据此推断“过高/过低”
export function checkTitle(item: any): string {
  const text = rawText(item)
  if (text) return text.slice(0, 80)
  const type = String(item?.type ?? "").trim().toUpperCase()
  const typeLabel = CHECK_TYPE_LABELS[type] ?? (type || "车辆")
  return `${typeLabel}异常`
}

export function checkDetail(item: any): string | undefined {
  const text = rawText(item)
  if (text) return text.slice(0, 240)
  return undefined
}

// 识别逻辑①：vehicle-data/profile 接口的 driveTrain 直接字段（COMBUSTION / ELECTRIC / HYBRID / MILD_HYBRID）。
// 这是最可靠的驱动类型来源，替代基于车况能源字段的推断。
function driveTypeFromProfile(profile?: Record<string, any> | null): "fuel" | "electric" | "hybrid" | "unknown" {
  const dt = typeof profile?.driveTrain === "string" ? profile.driveTrain.trim().toUpperCase() : ""
  if (!dt) return "unknown"
  // 48V 轻混（MILD_HYBRID / MHEV / 48V）本质是燃油车：不能纯电行驶，按燃油车处理，避免误标混动
  if (/MHEV|MILD_HYBRID|48V/.test(dt)) return "fuel"
  if (/HYBRID|PHEV/.test(dt)) return "hybrid"
  if (/ELECTRIC|BEV/.test(dt)) return "electric"
  if (/COMBUSTION|^CO$|FUEL|ICE|DIESEL|GASOLINE|PETROL/.test(dt)) return "fuel"
  return "unknown"
}

// 48V 轻混平台标记（MILD_HYBRID / MHEV / 48V）：归类燃油车，但 UI 标注“（48V 轻混）”
function isMildHybridProfile(profile?: Record<string, any> | null): boolean {
  const dt = typeof profile?.driveTrain === "string" ? profile.driveTrain.trim().toUpperCase() : ""
  return /MHEV|MILD_HYBRID|48V/.test(dt)
}

// 拉取车辆数据档案（vehicle-data/profile），取 driveTrain 直接字段
async function fetchVehicleProfile(
  session: BMWSessionSecrets,
  vin: string,
  brand: "BMW" | "MINI",
): Promise<Record<string, any> | null> {
  try {
    return await requestJSON<Record<string, any>>("/eadrax-vcs/v5/vehicle-data/profile", {
      method: "GET",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "bmw-vin": vin,
        "x-user-agent": brandUserAgent(brand),
      },
    })
  } catch {
    return null
  }
}

// 充电状态细化：按接口 chargingStatus 区分充电中/已完成/暂停/预约/已连接未充电/未连接/未知
export function chargingState(electric: Record<string, any>): ChargingState {
  const status = String(electric.chargingStatus ?? "").trim().toUpperCase()
  const connected = electric.isChargerConnected
  if (status) {
    if (/NOT[\s_-]*CHARG|INACTIVE|^STOP|^CANCEL|^OFF$|^IDLE$/.test(status)) {
      return connected === false ? "disconnected" : "connected"
    }
    if (/FULL|FINISH|COMPLET|COMPLETE/.test(status)) return "complete"
    if (/PAUSE|SUSPEND|INTERRUPT|HOLD/.test(status)) return "paused"
    if (/SCHEDUL|PLANNED|^PLAN|TIMER|DELAY|RESERV/.test(status)) return "scheduled"
    if (/CHARG/.test(status)) return "charging"
    if (/DISCONNECT|UNPLUG|NO[\s_-]*CABLE|NOT[\s_-]*CONNECTED/.test(status)) return "disconnected"
  }
  // 没有充电状态字段：只能区分是否插枪，不假定“充电中”
  if (connected === true) return "connected"
  if (connected === false) return "disconnected"
  return "unknown"
}

// 仅取已有档案和车辆列表中的明确车身字段，不从用户昵称或缺失的后门信号猜门数。
function bodyMetadata(vehicle: RawVehicle, profile?: Record<string, unknown> | null) {
  let doorCount: VehicleSnapshot["identity"]["doorCount"]
  let bodyCode: string | undefined
  for (const source of [profile, vehicle, vehicle.properties]) {
    if (!source) continue
    for (const value of [source.numberOfDoors, source.doorCount]) {
      const count = typeof value === "string" && /^[2-5]$/.test(value.trim()) ? Number(value) : value
      // 来源冲突时保留后排检查，不能因另一来源写了两门而忽略四门车后排。
      if (count === 2 || count === 3 || count === 4 || count === 5) {
        if (!doorCount || (doorCount < 4 && count >= 4)) doorCount = count
      }
    }
    for (const value of [source.bodyCode, source.developmentCode, source.seriesCode]) {
      if (!bodyCode && typeof value === "string" && /^[A-Z][0-9]{2}$/i.test(value.trim())) {
        bodyCode = value.trim().toUpperCase()
      }
    }
  }
  return { doorCount, bodyCode }
}

function hasSideDetails(group: Record<string, unknown>): boolean {
  return ["leftFront", "leftRear", "rightFront", "rightRear"].some(key =>
    Object.prototype.hasOwnProperty.call(group, key))
}

function normalizeVehicle(
  vehicle: RawVehicle,
  state: Record<string, any>,
  profileType: "fuel" | "electric" | "hybrid" | "unknown",
  mildHybrid = false,
  profile?: Record<string, unknown> | null,
): VehicleSnapshot {
  const vin = typeof vehicle.vin === "string" ? vehicle.vin : ""
  if (!/^[A-HJ-NPR-Z0-9]{17}$/i.test(vin)) throw new Error("VEHICLE_VIN_INVALID")
  const electric = state.electricChargingState
  const fuel = state.combustionFuelLevel
  const batteryPercent = finiteNumber(electric?.chargingLevelPercent)
  const fuelPercent = finiteNumber(fuel?.remainingFuelPercent)
  const range = finiteNumber(electric?.range ?? fuel?.range)
  // 能源类型只认两个逻辑：1) profile 的 driveTrain 直接字段；2) 用户手动覆盖（applyEnergyOverride，见 storage）。
  // 不再基于车况能源字段推断，避免纯电车因接口返回空油量对象被误判成混动。
  const energyType = profileType
  // 主量：油车=油量%，电车=电量%，混动优先电量再油量（油量/电量不相互兑底）
  const primaryPercent = energyType === "electric"
    ? batteryPercent
    : energyType === "fuel"
      ? fuelPercent
      : batteryPercent ?? fuelPercent
  const doors = state.doorsState ?? {}
  const windows = state.windowsState ?? {}
  const roof = state.roofState ?? {}
  // 「需要关注」只使用实时、权威的告警：仅保留 HIGH/HIGHEST/CRITICAL 级别的 checkControlMessages。
  // LOW/MEDIUM 多为信息性/历史记录（例如胎压 LOW 但车机未告警），不显示，避免误报。
  const rawChecks = Array.isArray(state.checkControlMessages) ? state.checkControlMessages : []
  const checks: VehicleCheck[] = rawChecks
    .filter(item => ["HIGH", "HIGHEST", "CRITICAL"].includes(String(item?.severity ?? "").trim().toUpperCase()))
    .slice(0, 20)
    .map((item: any, index: number) => ({
      id: String(item?.id ?? item?.type ?? `bmw-check-${index}`),
      severity: checkSeverity(item),
      title: checkTitle(item),
      detail: checkDetail(item),
    }))
  // BMW 接口通常不把「油量低」作为 checkControlMessage 返回，本地按油量阈值补一条，
  // 让「需要关注」如实反映油量过低（油车/混动且油量 < 10%；只看真实油量，不用电量兑底）。
  if (energyType !== "electric" && fuelPercent != null && fuelPercent < 10 &&
      !checks.some(check => /FUEL|RANGE|油量|燃油|续航/.test(`${check.id}${check.title}`))) {
    checks.push({
      id: "FUEL_LEVEL_LOW",
      severity: "warning",
      title: "油量过低",
      detail: `当前油量 ${Math.round(fuelPercent)}%，建议尽快加油`,
    })
  }
  // 胎压：逐轮判断（官方告警也按告警文本中的轮胎位置/方向分别应用）
  const tireRaw = state.tireState as Record<string, any> | undefined
  const tireWarn = tireWarnings(rawChecks)
  const tires = tireRaw ? {
    frontLeft: tire(tireRaw.frontLeft, wheelTireOptions(tireWarn, "frontLeft")),
    frontRight: tire(tireRaw.frontRight, wheelTireOptions(tireWarn, "frontRight")),
    rearLeft: tire(tireRaw.rearLeft, wheelTireOptions(tireWarn, "rearLeft")),
    rearRight: tire(tireRaw.rearRight, wheelTireOptions(tireWarn, "rearRight")),
  } : undefined
  const now = new Date().toISOString()
  const coordinates = state.location?.coordinates
  const latitude = finiteNumber(coordinates?.latitude)
  const longitude = finiteNumber(coordinates?.longitude)
  // BMW 后台返回的坐标为 GCJ-02（与 Apple 地图 / 高德底图一致），原样保留；
  // 免费用户 OSM 瓦片（WGS-84）在 map-snapshot 渲染前再做 GCJ-02 → WGS-84 纠偏
  const location = latitude != null && longitude != null &&
    latitude >= -90 && latitude <= 90 && longitude >= -180 && longitude <= 180
    ? {
        latitude,
        longitude,
        address: typeof state.location?.address?.formatted === "string"
          ? state.location.address.formatted.slice(0, 160) : undefined,
        observedAt: typeof state.location?.lastUpdatedAt === "string" ? state.location.lastUpdatedAt : undefined,
      }
    : undefined

  // 充电状态：见顶部 chargingState（连接状态 + chargingStatus）
  return {
    schemaVersion: 1,
    localVehicleId: `bmw-${Crypto.sha256(dataFromString(vin)).toHexString().slice(0, 12)}`,
    vin,
    identity: {
      displayName: [vehicle.brand, vehicle.model].filter(value => typeof value === "string").join(" ") || "BMW",
      brand: typeof vehicle.brand === "string" ? vehicle.brand : "BMW",
      model: typeof vehicle.model === "string" ? vehicle.model : undefined,
      ...bodyMetadata(vehicle, profile),
      plateMasked: typeof vehicle.licensePlate === "string" && vehicle.licensePlate.length > 2
        ? `${vehicle.licensePlate.slice(0, 1)}***${vehicle.licensePlate.slice(-1)}` : undefined,
      plate: typeof vehicle.licensePlate === "string" ? vehicle.licensePlate : undefined,
    },
    energy: {
      type: energyType,
      levelPercent: primaryPercent != null && primaryPercent >= 0 && primaryPercent <= 100 ? primaryPercent : undefined,
      fuelPercent: fuelPercent != null && fuelPercent >= 0 && fuelPercent <= 100 ? fuelPercent : undefined,
      batteryPercent: batteryPercent != null && batteryPercent >= 0 && batteryPercent <= 100 ? batteryPercent : undefined,
      remainingLiters: finiteNumber(fuel?.remainingFuelLiters),
      rangeKm: range != null && range >= 0 ? range : undefined,
      mildHybrid,
    },
    mileageKm: finiteNumber(state.currentMileage),
    driving: state.pwf === "DRIVING",
    access: {
      lock: lockState(doors.combinedSecurityState),
      doors: knownState(doors.combinedState),
      windows: knownState(windows.combinedState),
      roof: knownState(roof.roofState),
      hood: knownState(doors.hood),
      trunk: knownState(doors.trunk),
      doorStates: hasSideDetails(doors) ? {
        leftFront: knownState(doors.leftFront),
        leftRear: knownState(doors.leftRear),
        rightFront: knownState(doors.rightFront),
        rightRear: knownState(doors.rightRear),
      } : undefined,
      windowStates: hasSideDetails(windows) ? {
        leftFront: knownState(windows.leftFront),
        leftRear: knownState(windows.leftRear),
        rightFront: knownState(windows.rightFront),
        rightRear: knownState(windows.rightRear),
      } : undefined,
    },
    tires,
    charging: electric ? {
      state: chargingState(electric),
      estimatedCompletionAt: typeof electric.chargingEndTime === "string" ? electric.chargingEndTime : undefined,
      targetPercent: finiteNumber(electric.chargingTarget),
    } : undefined,
    location,
    checks,
    vehicleObservedAt: typeof state.lastUpdatedAt === "string" ? state.lastUpdatedAt : undefined,
    fetchedAt: now,
    cachedAt: now,
    source: "network",
  }
}

export interface MaintenanceItem {
  type: string
  name: string
  dateTime?: string
  mileageKm?: number
  status: string
}

// 拉取保养计划（CBS）：eadrax-seamlead/api/v1/demands 的 cbs 数组
async function fetchMaintenance(
  session: BMWSessionSecrets,
  vin: string,
  brand: "BMW" | "MINI",
): Promise<MaintenanceItem[]> {
  try {
    const response = await requestJSON<{ cbs?: Array<Record<string, any>> }>(
      "/eadrax-seamlead/api/v1/demands",
      {
        method: "GET",
        headers: {
          authorization: `Bearer ${session.accessToken}`,
          "bmw-vin": vin,
          "x-user-agent": brandUserAgent(brand),
        },
      },
    )
    const cbs = Array.isArray(response?.cbs) ? response.cbs : []
    return cbs.map(item => ({
      type: typeof item.type === "string" ? item.type : "",
      name: typeof item.name === "string" ? item.name : item.type,
      dateTime: typeof item.dateTime === "string" ? item.dateTime : undefined,
      mileageKm: finiteNumber(item.mileage),
      status: typeof item.status === "string" ? item.status : "",
    }))
  } catch {
    return []
  }
}

// 把「需要保养/已到期」的 CBS 保养项转成「需要关注」条目：
// 仅当状态非正常（status ≠ OK）或按日期/里程已过期时才提醒，不做“即将到期”猜测，避免误报。
function buildMaintenanceChecks(items: MaintenanceItem[]): VehicleCheck[] {
  const now = Date.now()
  const checks: VehicleCheck[] = []
  for (const item of items) {
    const status = (item.status || "").trim().toUpperCase()
    const notOk = status !== "" && status !== "OK" && status !== "NORMAL"
    const dueAt = item.dateTime ? Date.parse(item.dateTime) : NaN
    const overdueByDate = Number.isFinite(dueAt) && dueAt < now
    const overdueByMileage = item.mileageKm != null && item.mileageKm <= 0
    if (!notOk && !overdueByDate && !overdueByMileage) continue
    const overdue = overdueByDate || overdueByMileage
    const detailParts: string[] = []
    if (item.dateTime) detailParts.push(`最迟 ${item.dateTime.slice(0, 10)}`)
    if (item.mileageKm != null) detailParts.push(`剩余 ${item.mileageKm} km`)
    checks.push({
      id: `MAINTENANCE_${item.type || "ITEM"}`,
      severity: "warning",
      title: overdue ? `${item.name}已到期` : `${item.name}需要保养`,
      detail: detailParts.length ? detailParts.join(" · ") : undefined,
    })
  }
  return checks
}

interface ConsumptionInfo {
  value: number | string
  unit: string
  lastTrip?: string
  monthly?: string
}

// 读取接口现成的平均油耗字段（不推算）
function consumptionRate(obj: Record<string, any> | undefined): number | undefined {
  return finiteNumber(obj?.averageConsumption)
}

// Mirrors the reference widget's sustainability() call:
// GET /eadrax-suscs/v1/vehicles/sustainability with bmw-vin + x-gcid headers.
async function fetchConsumption(
  session: BMWSessionSecrets,
  vin: string,
  brand: "BMW" | "MINI" = "BMW",
): Promise<ConsumptionInfo | undefined> {
  try {
    const response = await requestJSON<unknown>("/eadrax-suscs/v1/vehicles/sustainability", {
      method: "GET",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "bmw-vin": vin,
        "x-gcid": session.gcid,
        "x-user-agent": brandUserAgent(brand),
      },
    })
    const result = response as {
      status?: unknown
      efficiencyStatisticsKpi?: { value?: unknown; unit?: unknown }
      widget?: {
        lastTrip?: {
          fuelConsumption?: Record<string, any>
          electricConsumption?: Record<string, any>
        }
        monthly?: Record<string, any>
      }
    }
    if (result?.status !== "Success" || !result.widget) return undefined
    const widget = result.widget
    const round = (value: number) => Math.round(value * 10) / 10

    // 每种类别取接口现成的平均字段；油耗/电耗分别处理，单位按字段本身来源选择（不按车型硬猜）
    const unitOf = (obj: Record<string, any> | undefined, fallback: string): string => {
      const unit = typeof obj?.unit === "string" ? obj.unit.trim() : ""
      return unit || fallback
    }
    const build = (obj: Record<string, any> | undefined, fallbackUnit: string): string | undefined => {
      const num = consumptionRate(obj)
      if (num == null || num <= 0) return undefined
      return `${round(num)} ${unitOf(obj, fallbackUnit)}`
    }
    const lastFuel = build(widget.lastTrip?.fuelConsumption, "L/100km")
    const lastElec = build(widget.lastTrip?.electricConsumption, "kWh/100km")
    const monFuel = build(widget.monthly?.totalCombustionConsumption, "L/100km")
    const monElec = build(widget.monthly?.totalElectricConsumption, "kWh/100km")

    // 上次行程（默认展示）：燃油+电耗并存则合并，缺省显示可用的
    const lastText = [lastFuel, lastElec].filter(Boolean).join(" · ") || undefined
    // 本月平均
    const monthText = [monFuel, monElec].filter(Boolean).join(" · ") || undefined

    const primary = lastText ?? monthText
    if (!primary) return undefined
    return { value: primary, unit: "", lastTrip: lastText, monthly: monthText }
  } catch (error) {
    console.warn("sustainability unavailable:", error instanceof Error ? error.message : String(error))
    return undefined
  }
}

export interface VehicleListItem {
  vin: string
  brand: "BMW" | "MINI"
  model: string
  licensePlate?: string
  // 是否已开通互联驾驶（未开通的车辆无法获取车况，选择时需提示）
  connected: boolean
}

// 同时拉取宝马和 MINI 的车辆条目（x-user-agent 品牌标识决定接口返回哪个品牌）
async function fetchVehicleEntries(
  session: BMWSessionSecrets,
  brand: "BMW" | "MINI",
): Promise<Array<{ vin: string; brand: "BMW" | "MINI"; vehicle: RawVehicle; connected: boolean }>> {
  const vehicles = await requestJSON<{
    mappingInfos?: Array<{
      vin?: unknown
      cnData?: RawVehicle
      isAssociated?: unknown
      vehicleMappingType?: unknown
    }>
  }>(
    "/eadrax-vcs/v5/vehicle-list",
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "x-user-agent": brandUserAgent(brand),
      },
      body: "{}",
    },
  )
  const entries: Array<{ vin: string; brand: "BMW" | "MINI"; vehicle: RawVehicle; connected: boolean }> = []
  for (const entry of vehicles.mappingInfos ?? []) {
    const cn = entry.cnData ?? (entry as RawVehicle | undefined)
    const vin = typeof entry?.vin === "string" ? entry.vin : typeof cn?.vin === "string" ? cn.vin : ""
    if (!vin) continue
    // 已连接判断：任一正向信号（vehicleMappingType=CONNECTED / isAssociated / cdActiveStatus=ACTIVATED）即视为可用，
    // 避免部分账号返回字段差异导致已开通互联驾驶的车辆被误判为未连接（仅影响选择时的弹窗提示）
    const connected = entry.vehicleMappingType === "CONNECTED" ||
      entry.isAssociated === true ||
      cn?.cdActiveStatus === "ACTIVATED"
    entries.push({
      vin,
      brand,
      vehicle: cn ? { ...cn, vin } : ({ ...(entry as RawVehicle), vin } as RawVehicle),
      connected,
    })
  }
  return entries
}

// 同时拉取两品牌车辆条目（带 15 秒短缓存：登录后「拉快照 + 拉列表」连发时避免重复请求）
// 缓存按账号（gcid）隔离，切换账号后不会读到上一个账号的车辆列表
let entriesCache: { key: string; at: number; data: Array<{ vin: string; brand: "BMW" | "MINI"; vehicle: RawVehicle; connected: boolean }> } | null = null
const ENTRIES_CACHE_MS = 15_000

function vehicleEntriesCacheKey(session: BMWSessionSecrets): string {
  return session.gcid || session.refreshToken.slice(-16)
}

async function fetchAllVehicleEntries(
  session: BMWSessionSecrets,
): Promise<Array<{ vin: string; brand: "BMW" | "MINI"; vehicle: RawVehicle; connected: boolean }>> {
  const cacheKey = vehicleEntriesCacheKey(session)
  if (entriesCache && entriesCache.key === cacheKey && Date.now() - entriesCache.at < ENTRIES_CACHE_MS) return entriesCache.data
  // 两个品牌独立容错：一个品牌失败不影响另一个品牌的数据
  const results = await Promise.allSettled([
    fetchVehicleEntries(session, "BMW"),
    fetchVehicleEntries(session, "MINI"),
  ])
  const data: Array<{ vin: string; brand: "BMW" | "MINI"; vehicle: RawVehicle; connected: boolean }> = []
  let firstError: unknown
  for (const result of results) {
    if (result.status === "fulfilled") data.push(...result.value)
    else if (firstError === undefined) firstError = result.reason
  }
  if (data.length === 0 && firstError !== undefined) throw firstError
  entriesCache = { key: cacheKey, at: Date.now(), data }
  return data
}

export async function fetchVehicleList(session: BMWSessionSecrets): Promise<VehicleListItem[]> {
  const items: VehicleListItem[] = []
  const seen = new Set<string>()
  for (const entry of await fetchAllVehicleEntries(session)) {
    const upper = entry.vin.toUpperCase()
    if (seen.has(upper)) continue
    seen.add(upper)
    items.push({
      vin: entry.vin,
      brand: entry.brand,
      model: typeof entry.vehicle.model === "string" ? entry.vehicle.model : "",
      licensePlate: typeof entry.vehicle.licensePlate === "string" ? entry.vehicle.licensePlate : undefined,
      connected: entry.connected,
    })
  }
  return items
}

export async function fetchFirstVehicleSnapshot(
  session: BMWSessionSecrets,
  targetVin?: string,
): Promise<VehicleSnapshot> {
  const allEntries = await fetchAllVehicleEntries(session)
  let selected = allEntries[0]
  if (targetVin && targetVin.trim()) {
    const wanted = targetVin.trim().toUpperCase()
    const matched = allEntries.find(candidate => candidate.vin.toUpperCase() === wanted)
    // 指定车辆不存在时不得回退到其他车辆（避免选 A 显示 B，特别是本地远控与当前车辆身份不一致）
    if (!matched) throw new Error("VEHICLE_NOT_FOUND")
    selected = matched
  }
  if (!selected) throw new Error("VEHICLE_LIST_EMPTY")
  const { vin, brand, vehicle } = selected
  // state / profile / maintenance 互相独立，并行拉取（非关键接口失败不影响主流程）
  const [stateResponse, profile, maintenance] = await Promise.all([
    requestJSON<{ state?: Record<string, any> }>("/eadrax-vcs/v4/vehicles/state", {
      method: "GET",
      headers: {
        authorization: `Bearer ${session.accessToken}`,
        "bmw-vin": vin,
        "x-user-agent": brandUserAgent(brand),
      },
    }),
    // 识别逻辑①：profile 的 driveTrain 直接字段（取不到时返回 unknown，交给用户手动覆盖兑底）
    fetchVehicleProfile(session, vin, brand),
    fetchMaintenance(session, vin, brand),
  ])
  if (!stateResponse.state || typeof stateResponse.state !== "object") throw new Error("VEHICLE_STATE_INVALID")
  const snapshot = applyEnergyOverride(
    normalizeVehicle({ ...vehicle, brand: typeof vehicle.brand === "string" && vehicle.brand.trim() || brand }, stateResponse.state, driveTypeFromProfile(profile), isMildHybridProfile(profile), profile),
  )
  const consumption = await fetchConsumption(session, vin, brand)
  if (consumption) {
    snapshot.energy.consumption = consumption.value
    snapshot.energy.consumptionUnit = consumption.unit
    if (consumption.lastTrip != null) snapshot.energy.consumptionLastTrip = consumption.lastTrip
    if (consumption.monthly != null) snapshot.energy.consumptionMonthly = consumption.monthly
  }
  // 保养提醒：即将到期/已到期的 CBS 保养项加入「需要关注」
  const maintenanceChecks = buildMaintenanceChecks(maintenance)
  if (maintenanceChecks.length > 0) {
    snapshot.checks = [...snapshot.checks, ...maintenanceChecks]
  }
  return snapshot
}

// 自定义图始终优先。主页和桌面组件使用同一份经过解码验证的官方缓存。
export function loadCachedCarImage(snapshot: VehicleSnapshot): UIImage | null {
  return loadCustomCarImage(snapshot.vin) ?? cachedOfficialImage(snapshot.vin)
}

async function requestCarImage(snapshot: VehicleSnapshot, widget: boolean): Promise<ImageCheck> {
  try {
    const session = loadSession()
    if (!session) return unavailable("A01", "当前没有登录，请在本机检查连接状态")
    if (!snapshot.vin) return unavailable("V01", "缺少车辆信息，请刷新车况")
    let usable = session
    if (Date.parse(session.accessTokenExpiresAt) <= Date.now() + 60_000) {
      usable = await renewSession(session)
      saveSession(usable)
    }
    const vin = snapshot.vin.toUpperCase()
    const brand = snapshot.identity.brand?.trim().toLowerCase() === "mini" ? "MINI" : "BMW"
    const deadline = Date.now() + (widget ? 5500 : 16000)
    async function getImage(view: "v5" | "v3"): Promise<ImageCheck> {
      // 仅请求当前车辆的外观图，保留本脚本直连宝马的主机和已有的登录流程。
      const modern = view === "v5"
      const url = modern
        ? `${BMW_HOST}/eadrax-ics/v5/presentation/vehicles/images?carView=VehicleStatus&toCrop=true`
        : `${BMW_HOST}/eadrax-ics/v3/presentation/vehicles/${encodeURIComponent(vin)}/images?carView=VehicleStatus`
      // 首次就允许服务选择响应格式。两个版本都要通过图片解码和尺寸校验才能缓存。
      const imageHeaders: Record<string, string> = { accept: "*/*" }
      if (modern) {
        imageHeaders["bmw-vin"] = vin
        imageHeaders["bmw-app-vehicle-type"] = "connected"
      }
      const started = Date.now()
      const timeout = Math.min((deadline - started) / 1000, widget ? (modern ? 3 : 2.4) : (modern ? 7 : 8))
      if (timeout < 0.25) return unavailable("N04", "车图等待时间已用完")
      let redirectStopped = false
      let reading = false
      try {
        const response = await fetch(url, {
          method: "GET",
          headers: { ...BMW_HEADERS, ...imageHeaders, "x-user-agent": brandUserAgent(brand), authorization: `Bearer ${usable.accessToken}` },
          timeout,
          handleRedirect: async request => {
            if (request.url.startsWith(BMW_HOST + "/")) return request
            redirectStopped = true
            return null
          },
          debugLabel: "official car image " + view,
        })
        if (redirectStopped) return unavailable("N03", "车图需要跨站跳转，已停止")
        if (!response.ok) return imageHTTPFailure(response.status)
        if (response.status === 204) return unavailable("HTTP 204", "服务没有返回车图")
        if ((response.expectedContentLength ?? 0) > 12 * 1024 * 1024) {
          return unavailable("I02", "文件超过 12 MB，未加载")
        }
        reading = true
        const data = await response.data()
        const result = decodeOfficialImage(vin, data, response.mimeType)
        if (result.image) return result
        return { ...result, message: result.message + " · HTTP " + Number(response.status) }
      } catch {
        if (redirectStopped) return unavailable("N03", "车图需要跨站跳转，已停止")
        if (Date.now() - started >= timeout * 1000 - 150) return unavailable("N04", "车图等待过久，可能超时")
        return reading ? unavailable("N02", "收到了响应，但未能读完图片") : unavailable("N01", "未取得车图响应，请检查网络后再试")
      }
    }
    let result = await getImage("v5")
    let summary = "v5 "
    // 权限拒绝、限流、跨站跳转均不再请求。旧接口最多尝试一次。
    if (["HTTP 204","HTTP 400","HTTP 404","HTTP 405","HTTP 406","HTTP 410","HTTP 415","HTTP 422","HTTP 501","I01","I02","I03","I04"].includes(result.code)) {
      summary += result.code + " → v3 "
      result = await getImage("v3")
    }
    return { ...result, message: summary + result.message }
  } catch {
    return unavailable("A02", "登录状态暂时不可用，请先刷新车况")
  }
}

// 同一进程内，相同车辆的并发刷新只下载一次。
const loadingImages = new Map<string, Promise<ImageCheck>>()
export async function checkOfficialCarImage(snapshot: VehicleSnapshot, widget = false): Promise<ImageCheck> {
  if (snapshot.source !== "network" || !snapshot.vin || !/^[A-HJ-NPR-Z0-9]{17}$/i.test(snapshot.vin)) {
    return unavailable("V01", "尚无有效的当前车辆信息，请先刷新车况")
  }
  const key = snapshot.vin.toUpperCase()
  const active = loadingImages.get(key)
  if (active) return active
  const task = requestCarImage(snapshot, widget).finally(() => loadingImages.delete(key))
  loadingImages.set(key, task)
  return task
}

export async function fetchOfficialCarImage(snapshot: VehicleSnapshot, widget = false): Promise<UIImage | null> {
  return (await checkOfficialCarImage(snapshot, widget)).image
}
