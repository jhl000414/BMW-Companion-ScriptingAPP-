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

// 只使用官方车型信息。省略后排是本次快照的展示决策，不写回门数。
// “4 系”和“Cooper”等名称本身不能区分两侧门与四侧门。
export function isTwoDoorModel(model?: string, pairedFrontOnly = false): boolean {
  const name = model?.trim().replace(/[‐‑–—_]/g, "-") ?? ""
  if (/countryman|clubman|aceman|gran\s*[- ]?(?:coup[eé]|tourer)|active\s*tourer|四门|五门|(?:four|five)\s*[- ]?doors?|[45]\s*[- ]?(?:door|门)|\b(?:i?X[1-7]|F55|F65|F54|F60|U25|R60|J05|\d{3}Li|sedan|touring)\b/i.test(name)) return false
  // Cooper、Cooper S、JCW 等同名车型，须有前门、前窗两组分项互相印证。
  if (pairedFrontOnly) return true
  return /\b(?:Z[1348]|i8|M2|M4|J01|F56|F57|F66|F67|R56|R57)\b|\b(?:2|3|two|three)\s*[- ]?doors?\b|(?:两|双|二|三|2|3)门|cabrio|convertible|roadster|\bcoup[eé](?:\b|$)|敞篷/i.test(name) ||
    /^(?:mini\s*)?(?:electric\s*)?cooper\s*(?:se|e)(?:\s+electric)?$/i.test(name)
}

function twoSideDoors(snapshot: VehicleSnapshot): boolean {
  const { identity, access } = snapshot
  const { doorStates, windowStates } = access
  // 任一实际后排信号都不能忽略。四窗两门（或反过来）按缺项处理。
  if (hasRearReading(doorStates) || hasRearReading(windowStates)) return false
  // 部分车型的 3/5 门计数包含尾门。
  const count = identity.doorCount
  if (count === 2 || count === 3) return true
  if (count === 4 || count === 5) return false
  const code = identity.bodyCode?.toUpperCase()
  if (code && /^(?:J01|F56|F57|F66|F67|R56|R57|G29|G42|G87|G22|G23|G82|G83)$/.test(code)) return true
  if (code && /^(?:F55|F65|F54|F60|R60|U25|J05|F44|F74|G26|G16)$/.test(code)) return false
  const bothFront = (parts: SideStates) => reported(parts?.leftFront) && reported(parts?.rightFront)
  return isTwoDoorModel(identity.model, bothFront(doorStates) && bothFront(windowStates))
}

type SideStates = VehicleSnapshot["access"]["doorStates"]
const reported = (state?: KnownState) => state === "closed" || state === "open"

const hasRearReading = (parts: SideStates) => reported(parts?.leftRear) || reported(parts?.rightRear)

// 分别处理门和窗。有可靠分项时优先使用分项，明确的“开”始终优先。
// 接口只给汇总时采用该组的汇总；绝不把没收到另一组状态当成已关闭。
function accessGroup(parts: SideStates, combined: KnownState, twoDoor: boolean, label: "车门" | "车窗", requireDetails: boolean) {
  const hasDetail = hasRearReading(parts) || reported(parts?.leftFront) || reported(parts?.rightFront)
  const showRear = hasDetail && !twoDoor
  const opened: string[] = []
  let missing = false
  if (parts && hasDetail) {
    const check = (state: KnownState, side: string) => {
      if (state === "open") opened.push(side + label)
      else if (state !== "closed") missing = true
    }
    check(parts.leftFront, "左前")
    check(parts.rightFront, "右前")
    if (showRear) {
      check(parts.leftRear, "左后")
      check(parts.rightRear, "右后")
    }
  }
  const summaryOnlyOpen = !opened.length && combined === "open"
  const state: KnownState = opened.length || summaryOnlyOpen ? "open"
    : hasDetail ? (missing ? "unknown" : "closed")
    : !requireDetails && combined === "closed" ? "closed" : "unknown"
  const message = opened.length > 1 ? "多个" + label + "未关闭"
    : opened.length ? opened[0] + "未关闭" : summaryOnlyOpen ? "有" + label + "未关闭" : null
  return { parts: hasDetail ? parts : undefined, showRear, state, message, summaryOnlyOpen }
}

// 详情、首页、桌面组件和快捷指令共用相同的门窗范围。
export function doorWindowDetails(snapshot: VehicleSnapshot) {
  const a = snapshot.access
  const twoDoor = twoSideDoors(snapshot)
  // MINI 一组有四个明确分项时，另一组整组缺报也提示缺项。
  // 两组都只有汇总时仍分别采用汇总状态。BMW 原有的单组汇总回退保持不变。
  const mini = snapshot.identity.brand?.trim().toUpperCase() === "MINI"
  const fourReadings = (parts: SideStates) => mini && reported(parts?.leftFront) && reported(parts?.rightFront) &&
    reported(parts?.leftRear) && reported(parts?.rightRear)
  return {
    doors: accessGroup(a.doorStates, a.doors, twoDoor, "车门", fourReadings(a.windowStates)),
    windows: accessGroup(a.windowStates, a.windows, twoDoor, "车窗", fourReadings(a.doorStates)),
  }
}

export function doorWindowStatus(snapshot: VehicleSnapshot): { safe: boolean; text: string } {
  const { doors, windows } = doorWindowDetails(snapshot)
  const messages = [doors.message, windows.message].filter(Boolean)
  if (messages.length) return { safe: false, text: messages.join(" · ") }
  if (doors.state === "unknown" || windows.state === "unknown") {
    const none = !doors.parts && !windows.parts && doors.state === "unknown" && windows.state === "unknown"
    return { safe: false, text: none ? "门窗状态未知" : "部分门窗状态未知" }
  }
  return { safe: true, text: "门窗均已关闭" }
}

// 详情、快捷指令和桌面使用同一套锁车、开闭件与告警检查。
// 显示时不把缺少胎压读数和纯信息通知当成告警。明确的胎压告警仍优先。
function vehicleIssue(snapshot: VehicleSnapshot, scope: "safety" | "display"): string | undefined {
  const access = snapshot.access
  if (access.lock === "unknown") return "锁车状态未知"
  if (access.lock !== "locked") return "车辆未锁"
  const dw = doorWindowStatus(snapshot)
  if (!dw.safe) return dw.text
  if (access.roof === "open") return "天窗未关闭"
  if (access.hood === "open") return "引擎盖未关闭"
  if (access.trunk === "open") return "后备箱未关闭"
  if (snapshot.tires) {
    const list = [snapshot.tires.frontLeft, snapshot.tires.frontRight, snapshot.tires.rearLeft, snapshot.tires.rearRight]
    if (list.some(t => t?.status === "warning")) return "轮胎气压异常"
    if (scope === "safety" && list.some(t => t?.status !== "normal")) return "胎压状态未知"
  }
  const check = snapshot.checks.find(c => scope === "safety" || c.severity !== "info")
  if (check) return check.title || "车辆有告警"
}

// 快捷指令的安全结论仍要求最新且完整的数据。
export function safetySummary(snapshot: VehicleSnapshot, now = Date.now()): { safe: boolean; text: string } {
  if (getFreshness(snapshot, now) !== "fresh") return { safe: false, text: "数据待更新" }
  const issue = vehicleIssue(snapshot, "safety")
  return issue ? { safe: false, text: issue } : { safe: true, text: "车辆安全" }
}

// 桌面和锁屏使用同一个有效期。车端上报时间、接口返回时间和本地缓存时间都要有效。
export function displayFreshness(
  snapshot: VehicleSnapshot, refreshMinutes: number, now = Date.now(),
): "fresh" | "stale" | "pending" {
  const freshness = getFreshness(snapshot, now)
  if (snapshot.source === "unavailable" || (freshness !== "fresh" && freshness !== "stale")) return "pending"
  const fetched = Date.parse(snapshot.fetchedAt)
  const cached = Date.parse(snapshot.cachedAt)
  const observed = snapshot.vehicleObservedAt == null ? fetched : Date.parse(snapshot.vehicleObservedAt)
  if (![fetched, cached, observed].every(t => Number.isFinite(t) && t <= now)) return "pending"
  if (!(now - Math.min(fetched, cached) < refreshMinutes * 60_000)) return "pending"
  if (freshness === "stale" && snapshot.source !== "network") return "pending"
  return freshness
}

// 停车后服务器可以多次返回同一份车辆上报。只在本轮同步有效时沿用未过期的上报，
// 超出新鲜期的字样需要同时展示车辆上报时间，不能把拉取时间当成上报时间。
export function displaySafety(
  snapshot: VehicleSnapshot, refreshMinutes: number, refreshFailed: boolean, now = Date.now(),
): { safe: boolean; text: string; reportTime?: string } {
  const pending = { safe: false, text: "数据待更新" }
  if (refreshFailed) return { safe: false, text: "刷新失败" }
  if (snapshot.driving) return { safe: false, text: "行驶中" }
  const freshness = displayFreshness(snapshot, refreshMinutes, now)
  if (freshness === "pending") return pending
  const issue = vehicleIssue(snapshot, "display")
  if (issue) return { safe: false, text: issue }
  if (freshness === "stale") {
    const stamp = formatSyncTime(snapshot.vehicleObservedAt ?? snapshot.fetchedAt, new Date(now)).replace(/更新$/, "")
    const verb = snapshot.vehicleObservedAt ? "上报" : "同步"
    return { safe: true, text: `${stamp} ${verb}时无告警`, reportTime: stamp + verb }
  }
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

// 能耗取不到时的提示文案：接口明确告知行程数据未开启时，引导用户去 App/车机打开
 export function consumptionUnavailableText(snapshot: VehicleSnapshot): string {
  const status = snapshot.energy.consumptionStatus?.trim().toLowerCase() ?? ""
  if (status === "triphistorynotactive") return "行程数据未开启"
  return "能耗不可用"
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

