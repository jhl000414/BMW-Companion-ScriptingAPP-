import type { ChargingState, Freshness, KnownState, LockState, VehicleSnapshot } from "./domain"
import { getFreshness } from "./storage"

export function formatRelativeTime(iso?: string, now = Date.now()): string {
  if (!iso) return "时间未知"
  const timestamp = new Date(iso).getTime()
  if (!Number.isFinite(timestamp)) return "时间未知"
  const minutes = Math.max(0, Math.round((now - timestamp) / 60000))
  if (minutes < 1) return "刚刚"
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  return `${Math.round(hours / 24)} 天前`
}

// 刷新时间展示（像普通 App）：刚刚更新 / 5 分钟前更新 / 2 小时前更新 / 超过 1 天显示日期时间
export function formatUpdatedTime(iso?: string, now = Date.now()): string {
  if (!iso) return "更新时间未知"
  const timestamp = Date.parse(iso)
  if (!Number.isFinite(timestamp)) return "更新时间未知"
  const minutes = Math.max(0, Math.round((now - timestamp) / 60000))
  if (minutes < 1) return "刚刚更新"
  if (minutes < 60) return `${minutes} 分钟前更新`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours} 小时前更新`
  return formatSyncTime(iso)
}

// 车辆最近同步时间：当天显示 HH:mm更新，跨天显示 MM-dd HH:mm更新。
export function formatSyncTime(iso?: string, now = new Date()): string {
  if (!iso) return ""
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ""
  const pad = (n: number) => String(n).padStart(2, "0")
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`
  return `${sameDay ? hm : `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`}更新`
}

export function freshnessLabel(value: Freshness): string {
  switch (value) {
    case "fresh": return "数据最新"
    case "stale": return "显示上次数据"
    case "expired": return "数据已过期"
    case "invalid": return "数据不可用"
    default: return "尚无数据"
  }
}

export function freshnessColor(value: Freshness): string {
  switch (value) {
    case "fresh": return "#30D158"
    case "stale": return "#FF9F0A"
    case "expired": return "#FF453A"
    default: return "#8E8E93"
  }
}

export interface LockInfo {
  text: string
  locked: boolean
  unknown: boolean
  driving?: boolean
}

// 锁车状态唯一来源：车况页卡片、详情页、小组件共用同一逻辑
// 统一文案：已上锁 / 已解锁 / 锁车状态未知；车辆行驶中则显示“行驶中”
export function lockInfo(snapshot: { access: { lock: LockState }; driving?: boolean }): LockInfo {
  if (snapshot.driving) return { text: "行驶中", locked: false, unknown: false, driving: true }
  if (snapshot.access.lock === "unknown") return { text: "锁车状态未知", locked: false, unknown: true }
  const locked = snapshot.access.lock === "locked"
  return { text: locked ? "已上锁" : "已解锁", locked, unknown: false }
}

export function knownStateLabel(value: KnownState, subject: string): string {
  if (value === "closed") return `${subject}已关闭`
  if (value === "open") return `${subject}未关闭`
  return `${subject}状态未知`
}

// 仅明确的两门/敞篷车型才忽略后排状态（后排永远为 unknown），避免四门车数据缺失被当成两门车
const TWO_DOOR_MODEL_PATTERN = /(^|[^0-9])(2|4|8)\s*(系|系列|series|er)(?![0-9])|z4|i8|coupe|cabrio|convertible|roadster/i

export function isTwoDoorModel(model?: string): boolean {
  return Boolean(model && TWO_DOOR_MODEL_PATTERN.test(model))
}

// 车门/车窗关键提醒（车况页安全卡小字与中号/大号组件状态胶囊共用同一逻辑，不判断锁车）
// 逐位置判断：关闭 / 打开 / 未知分别统计，未知不再当作已关闭
export function doorWindowStatus(snapshot: VehicleSnapshot): { safe: boolean; text: string } {
  const a = snapshot.access
  const doors = a.doorStates
  const windows = a.windowStates
  const twoDoor = isTwoDoorModel(snapshot.identity.model)
  const doorOpen: string[] = []
  const windowOpen: string[] = []
  const unknown: string[] = []

  if (doors) {
    const entries: Array<[KnownState, string, boolean]> = [
      [doors.leftFront, "左前车门", false],
      [doors.rightFront, "右前车门", false],
      [doors.leftRear, "左后车门", true],
      [doors.rightRear, "右后车门", true],
    ]
    for (const [state, label, rear] of entries) {
      if (rear && twoDoor) continue
      if (state === "open") doorOpen.push(label)
      else if (state !== "closed") unknown.push(label)
    }
  }
  if (windows) {
    const entries: Array<[KnownState, string, boolean]> = [
      [windows.leftFront, "左前车窗", false],
      [windows.rightFront, "右前车窗", false],
      [windows.leftRear, "左后车窗", true],
      [windows.rightRear, "右后车窗", true],
    ]
    for (const [state, label, rear] of entries) {
      if (rear && twoDoor) continue
      if (state === "open") windowOpen.push(label)
      else if (state !== "closed") unknown.push(label)
    }
  }

  // 没有任何细化状态时回退合并状态
  if (!doors && !windows) {
    if (a.doors === "open" || a.windows === "open") return { safe: false, text: "有门窗未关闭" }
    if (a.doors === "closed" && a.windows === "closed") return { safe: true, text: "门窗均已关闭" }
    return { safe: false, text: "门窗状态未知" }
  }

  const messages: string[] = []
  if (doorOpen.length === 1) messages.push(`${doorOpen[0]}未关闭`)
  else if (doorOpen.length > 1) messages.push("多个车门未关闭")
  if (windowOpen.length === 1) messages.push(`${windowOpen[0]}未关闭`)
  else if (windowOpen.length > 1) messages.push("多个车窗未关闭")
  if (messages.length > 0) return { safe: false, text: messages.join(" · ") }
  if (unknown.length > 0) return { safe: false, text: "部分门窗状态未知" }
  return { safe: true, text: "门窗均已关闭" }
}

// 统一安全判断：首页、桌面组件（ALL GOOD）、锁屏组件、快捷指令共用
// 锁车、四门四窗、天窗/引擎盖/后备箱、胎压、告警、数据新鲜度，任一未知/异常/过期都不算安全
export function safetySummary(snapshot: VehicleSnapshot, now = Date.now()): { safe: boolean; text: string } {
  if (getFreshness(snapshot, now) !== "fresh") {
    // 数据不是最新：不显示“已过期”，用中性提示（安全判断仍为 false，不显示 ALL GOOD）
    return { safe: false, text: "数据待更新" }
  }
  const access = snapshot.access
  if (access.lock === "unknown") return { safe: false, text: "锁车状态未知" }
  if (access.lock !== "locked") return { safe: false, text: "车辆未锁" }
  const dw = doorWindowStatus(snapshot)
  if (!dw.safe) return { safe: false, text: dw.text }
  if (access.roof === "open") return { safe: false, text: "天窗未关闭" }
  if (access.hood === "open") return { safe: false, text: "引擎盖未关闭" }
  if (access.trunk === "open") return { safe: false, text: "后备箱未关闭" }
  if (snapshot.tires) {
    const list = [snapshot.tires.frontLeft, snapshot.tires.frontRight, snapshot.tires.rearLeft, snapshot.tires.rearRight]
    if (list.some(t => t?.status === "warning")) return { safe: false, text: "轮胎气压异常" }
    if (list.some(t => !t || t.status !== "normal")) return { safe: false, text: "胎压状态未知" }
  }
  if (snapshot.checks.length > 0) return { safe: false, text: snapshot.checks[0].title || "车辆有告警" }
  return { safe: true, text: "车辆安全" }
}

export function displayAddress(snapshot: VehicleSnapshot, privacy: boolean): string {
  if (!snapshot.location) return "位置不可用"
  return privacy ? "位置已隐藏" : snapshot.location.address ?? "地址不可用"
}

// —— 能源百分比：油量/电量独立计算，禁止相互兑底 ——
export function fuelPercentOf(snapshot: VehicleSnapshot): number | undefined {
  const e = snapshot.energy
  if (e.fuelPercent != null) return e.fuelPercent
  // 旧快照只有 levelPercent（燃油车）时作为兼容兑底
  if (e.type === "fuel" && e.batteryPercent == null && e.levelPercent != null) return e.levelPercent
  return undefined
}

export function batteryPercentOf(snapshot: VehicleSnapshot): number | undefined {
  const e = snapshot.energy
  if (e.batteryPercent != null) return e.batteryPercent
  if (e.type === "electric" && e.fuelPercent == null && e.levelPercent != null) return e.levelPercent
  if (e.type === "hybrid" && e.fuelPercent == null && e.levelPercent != null) return e.levelPercent
  return undefined
}

// 主量（仪表盘/组件用）：油车=油量%，电车=电量%，混动优先电量再油量；缺失返回 undefined（界面显示占位，不用 0 兜底）
export function primaryEnergyPercent(snapshot: VehicleSnapshot): number | undefined {
  if (snapshot.energy.type === "electric") return batteryPercentOf(snapshot)
  if (snapshot.energy.type === "fuel") return fuelPercentOf(snapshot)
  return batteryPercentOf(snapshot) ?? fuelPercentOf(snapshot)
}

export interface ConsumptionDisplay {
  label: string
  text: string
}

// 能耗展示：实际取到哪个周期的数据就显示对应标题，不把另一周期的数据当当前周期展示
export function consumptionDisplay(
  snapshot: VehicleSnapshot,
  mode: "lastTrip" | "monthly" = "lastTrip",
): ConsumptionDisplay | undefined {
  const last = snapshot.energy.consumptionLastTrip
  const monthly = snapshot.energy.consumptionMonthly
  if (mode === "monthly") {
    if (monthly != null) return { label: "本月平均", text: monthly }
    if (last != null) return { label: "上次行程", text: last }
    return undefined
  }
  if (last != null) return { label: "上次行程", text: last }
  if (monthly != null) return { label: "本月平均", text: monthly }
  return undefined
}

export function chargingLabel(state: ChargingState): string {
  switch (state) {
    case "charging": return "充电中"
    case "complete": return "已充满"
    case "paused": return "充电已暂停"
    case "scheduled": return "预约充电"
    case "connected": return "已连接未充电"
    case "stopped": return "未充电"
    case "disconnected": return "未连接"
    default: return "未知"
  }
}

// 四轮胎压汇总：必须四轮都有有效数据才说“四轮胎压正常”；任何一轮缺失/未知/异常都不能说正常
export function tireSummaryText(snapshot: VehicleSnapshot): string {
  const tires = snapshot.tires
  if (!tires) return "暂无胎压数据"
  const all = [tires.frontLeft, tires.frontRight, tires.rearLeft, tires.rearRight]
  if (all.some(tire => tire?.status === "warning")) return "有轮胎气压异常"
  const valid = all.filter(tire => tire != null && tire.status !== "unknown")
  if (valid.length === 0) return "暂无胎压数据"
  if (valid.length < 4 || all.some(tire => !tire || tire.status === "unknown")) return "部分胎压未知"
  return "四轮胎压正常"
}

