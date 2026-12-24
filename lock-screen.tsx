import { Circle, DateLabel, GeometryReader, HStack, Image, Label, Spacer, Text, VStack, ZStack } from "scripting"
import type { VehicleSnapshot } from "./domain"
import type { HolidayId } from "./holiday-calendar"
import { batteryPercentOf, displayFreshness, doorWindowDetails, fuelPercentOf, lockInfo } from "./formatters"

type Family = "accessoryCircular" | "accessoryRectangular" | "accessoryInline"

export function isLockScreenFamily(value: string): value is Family {
  return value === "accessoryCircular" || value === "accessoryRectangular" || value === "accessoryInline"
}

// 用单色符号适配 iOS 的锁屏渲染方式，避免把桌面壁纸、全彩车图缩到几十个点。
const symbols: Record<HolidayId, string> = {
  christmas: "snowflake", eve: "bell.fill", xmas: "gift.fill",
  spring: "sparkles", reunion: "house.fill", firstday: "sun.max.fill",
  lantern: "flame.fill", dragon: "water.waves", moon: "moon.fill",
  national: "star.fill", halloween: "bat.fill", newyear: "fireworks",
  qixi: "heart.circle.fill", valentine: "heart.fill",
}
function ornament(id?: HolidayId | null): string | undefined {
  if (!id) return
  const name = symbols[id]
  try {
    if (!UIImage.fromSFSymbol || UIImage.fromSFSymbol(name)) return name
  } catch {}
  return id === "halloween" ? "moon.stars.fill" : id === "dragon" ? "drop.fill" : "sparkles"
}

const valid = (n?: number, max = Infinity) =>
  n != null && Number.isFinite(n) && n >= 0 && n <= max ? Math.round(n) : undefined

function readings(s: VehicleSnapshot) {
  const e = s.energy
  const fuel = e.type === "electric" ? undefined : valid(fuelPercentOf(s), 100)
  const battery = e.type === "fuel" ? undefined : valid(batteryPercentOf(s), 100)
  const liters = e.type === "electric" ? undefined : valid(e.remainingLiters)
  const percent = battery ?? fuel
  const oilText = fuel != null ? fuel + "%" : liters != null ? liters + "L" : undefined
  const batteryText = battery != null ? battery + "%" : undefined
  const electric = battery != null || e.type === "electric"
  return {
    km: valid(e.rangeKm), percent, oilText, batteryText,
    main: batteryText ?? oilText ?? "—",
    icon: electric ? "bolt.fill" : e.type === "unknown" && !oilText ? "car.side.fill" : "fuelpump.fill",
    label: electric ? "电量" : "油量",
    dual: e.type === "hybrid" || (!!oilText && !!batteryText),
  }
}

type Notice = { short: string; detail: string; symbol: string; normal?: boolean }
function carNotice(s: VehicleSnapshot): Notice {
  const lock = lockInfo(s)
  const { doors, windows } = doorWindowDetails(s)
  const warning = (short: string, detail = short): Notice => ({
    short, detail: lock.text + " · " + detail,
    symbol: "exclamationmark.triangle.fill",
  })
  // 先显示已知的开闭件或安全问题。双门车型与车况详情页使用同一套分项判定。
  let issue: Notice | undefined
  if (doors.message) issue = warning("车门未关", doors.message.replace("有车门", "车门").replace("未关闭", "未关"))
  else if (s.access.hood === "open") issue = warning("前盖未关", "引擎盖未关")
  else if (s.access.trunk === "open") issue = warning("尾门未关", "后备箱未关")
  else if (windows.message) issue = warning("车窗未关", windows.message.replace("有车窗", "车窗").replace("未关闭", "未关").replace(/([前后])车窗/, "$1窗"))
  else if (s.access.roof === "open") issue = warning("天窗未关")
  else if (Object.values(s.tires ?? {}).some(t => t?.status === "warning")) issue = warning("胎压异常")
  // 不在锁屏上直接显示可能包含个人信息的服务器消息。
  else if (s.checks.some(v => v.severity === "warning" || v.severity === "critical")) issue = warning("车辆告警")
  if (issue) return issue
  if (lock.driving) return { short: "行驶中", detail: lock.text, symbol: "car.fill" }
  if (lock.unknown) return { short: "锁车未知", detail: lock.text, symbol: "questionmark.circle.fill" }
  if (!lock.locked) return { short: "未锁", detail: "车辆未上锁", symbol: "lock.open.fill" }
  if (doors.state !== "closed" || windows.state !== "closed") {
    return { short: "状态未知", detail: "已上锁 · 门窗状态未知", symbol: "questionmark.circle.fill" }
  }
  if (s.charging?.state === "charging" && s.energy.type !== "fuel") {
    return { short: "充电中", detail: "已上锁 · 正在充电", symbol: "bolt.fill" }
  }
  return { short: "已锁", detail: "已上锁 · 门窗已关", symbol: "lock.fill", normal: true }
}

interface Props {
  family: Family
  url: string
  snapshot?: VehicleSnapshot
  interval?: number
  failed?: boolean
  loginRequired?: boolean
  privacy?: boolean
  holiday?: HolidayId | null
}

// 上次成功拉取决定更新时间。车辆上报时间只标识车况属于哪一次报告。
function relativeUpdate(time: number, now: number): string {
  if (!Number.isFinite(time) || time > now) return "更新时间未知"
  const minutes = Math.floor((now - time) / 60_000)
  if (minutes === 0) return "刚刚更新"
  if (minutes === 30) return "半小时前更新"
  if (minutes < 60) return minutes + "分钟前更新"
  if (minutes < 1440) return Math.floor(minutes / 60) + "小时前更新"
  return Math.floor(minutes / 1440) + "天前更新"
}

function lastReport(current: Notice): Notice {
  // 历史记录不能延续「正在行驶/充电」，也不能让动态状态盖住具体告警。
  if (current.normal) return { ...current, short: "上次已锁", detail: "上次已锁 · 门窗已关" }
  if (current.symbol === "car.fill" || current.symbol === "bolt.fill") {
    const label = current.symbol === "car.fill" ? "上次在行驶" : "上次在充电"
    return { short: label, detail: label, symbol: "clock.fill" }
  }
  const detail = current.detail.split(" · ").pop() || current.short
  return { ...current, short: "上次" + current.short, detail: "上次上报 · " + detail }
}

function projection({ snapshot: s, interval, failed, privacy, holiday, loginRequired }: Props) {
  if (!s || s.source === "unavailable") return null
  const now = Date.now()
  const values = readings(s)
  const fetched = Date.parse(s.fetchedAt)
  const cached = Date.parse(s.cachedAt)
  const observed = s.vehicleObservedAt == null ? fetched : Date.parse(s.vehicleObservedAt)
  const validTime = (t: number) => Number.isFinite(t) && t <= now
  const minutes = interval ?? 30
  const synced = validTime(fetched) && validTime(cached) && now - Math.min(fetched, cached) < minutes * 60_000
  const freshness = displayFreshness(s, minutes, now)
  const problem = loginRequired ? "请登录" : failed ? "刷新失败"
    : !synced ? "待更新" : !validTime(observed) ? "上报异常"
    : s.source !== "network" && freshness !== "fresh" ? "待更新" : null
  const past = !problem && freshness !== "fresh"
  const current = carNotice(s)
  const notice: Notice = problem
    ? { short: problem, detail: problem + " · 上次数据", symbol: loginRequired ? "person.crop.circle.badge.exclamationmark" : "clock.fill" }
    : past ? lastReport(current) : current
  const stamp = relativeUpdate(fetched, now)
  // 插混缺少电量时不把油量当作充电进度。
  const missingCharge = s.charging?.state === "charging" && s.energy.type !== "fuel" && !values.batteryText
  const distance = values.km != null ? values.km + " km" : undefined
  const tag = ornament(holiday)
  const metric = distance ?? (values.main !== "—" ? values.main : "")
  const inline = [notice.short, problem ? stamp : metric].filter(Boolean).join(" · ")
  const sub = !notice.normal ? notice.short
    : values.dual && values.main !== "—" ? values.label : distance ?? (values.main === "—" ? "暂无数据" : values.label)
  return {
    ...values, notice, inline, sub, stamp,
    since: validTime(fetched) && now - fetched >= 60_000 ? fetched : undefined,
    ringValue: missingCharge ? undefined : values.percent, ringText: missingCharge ? "—" : values.main,
    title: privacy ? "车辆状态" : s.identity.displayName.trim() || "车辆状态",
    symbol: notice.normal ? tag : notice.symbol,
    header: tag ?? "car.side.fill",
  }
}

type Model = ReturnType<typeof projection>
const unknownIcon = "questionmark.circle.fill"

// 圆环顶部留出 54° 给状态图标。只给真实百分比画环，0% 保留底轨，升数不冒充百分比。
function RoundFace({ data, size }: { data: Model; size: number }) {
  const scale = size / 72
  const ring = 63.5 * scale
  const stroke = { shapeStyle: "label", strokeStyle: { lineWidth: 4.7 * scale, lineCap: "round" } } as const
  const pct = data?.ringValue
  const main = data?.ringText ?? "—"
  const mainSize = main.length >= 4 ? 17.5 : 19.5
  return (
    <ZStack frame={{ width: size, height: size }}>
      {pct != null ? (
        <Circle trim={{ from: 0, to: 0.85 }} stroke={stroke} opacity={0.25}
          rotationEffect={-63} frame={{ width: ring, height: ring }} />
      ) : null}
      {pct != null && pct > 0 ? (
        <Circle trim={{ from: 0, to: 0.85 * pct / 100 }} stroke={stroke}
          rotationEffect={-63} frame={{ width: ring, height: ring }} widgetAccentable />
      ) : null}
      <Image systemName={data?.symbol ?? data?.icon ?? unknownIcon} font={13 * scale}
        frame={{ width: 21 * scale, height: 15 * scale }} offset={{ x: 0, y: -29 * scale }} />
      <VStack spacing={0} frame={{ width: 50 * scale }} offset={{ x: 0, y: 4 * scale }}>
        <Text font={mainSize * scale} fontWeight="bold" lineLimit={1} minScaleFactor={0.68} monospacedDigit>{main}</Text>
        <Text font={10 * scale} fontWeight="medium" lineLimit={1} minScaleFactor={0.72}
          frame={{ width: 44 * scale }}>{data?.sub ?? "暂无数据"}</Text>
      </VStack>
    </ZStack>
  )
}

function EnergyValue({ icon, value, size }: { icon: string; value: string; size: number }) {
  return (
    <HStack spacing={2}>
      <Image systemName={icon} font={size * 0.85} />
      <Text font={size} fontWeight="semibold" lineLimit={1} minScaleFactor={0.64} monospacedDigit>{value}</Text>
    </HStack>
  )
}

function RectangleFace({ data, scale }: { data: Model; scale: number }) {
  const dual = data?.oilText != null && data.batteryText != null
  return (
    <VStack alignment="leading" spacing={2 * scale} frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "leading" }}>
      <HStack spacing={4 * scale}>
        <Image systemName={data?.header ?? unknownIcon} font={12 * scale} widgetAccentable />
        <Text font={12.5 * scale} fontWeight="semibold" lineLimit={1} minScaleFactor={0.72}>
          {data?.title ?? "车辆状态"}
        </Text>
        <Spacer minLength={0} />
        {data && data.since != null && typeof DateLabel !== "undefined" ? (
          <HStack spacing={0} font={10.5 * scale} opacity={0.85} layoutPriority={1}
            frame={{ maxWidth: 82 * scale, alignment: "trailing" }}>
            <DateLabel date={new Date(data.since)} style="relative" lineLimit={1} minScaleFactor={0.65} monospacedDigit />
            <Text lineLimit={1} minScaleFactor={0.78} fixedSize={{ horizontal: true, vertical: false }}>前更新</Text>
          </HStack>
        ) : data ? (
          <Text font={10.5 * scale} lineLimit={1} minScaleFactor={0.74} layoutPriority={1}
            monospacedDigit opacity={0.85}>{data.stamp}</Text>
        ) : null}
      </HStack>
      {data ? (
        <HStack spacing={4 * scale}>
          <HStack spacing={2} alignment="firstTextBaseline">
            <Text font={(dual ? 22 : 24) * scale} fontWeight="bold" lineLimit={1}
              minScaleFactor={0.62} monospacedDigit>{data.km ?? "—"}</Text>
            <Text font={12 * scale} fontWeight="medium">km</Text>
          </HStack>
          <Spacer minLength={0} />
          {dual ? <EnergyValue icon="fuelpump.fill" value={data.oilText!} size={11.5 * scale} /> : null}
          <EnergyValue icon={data.icon} value={data.main} size={(dual ? 11.5 : 17) * scale} />
        </HStack>
      ) : <Text font={20 * scale} fontWeight="bold" lineLimit={1}>暂无数据</Text>}
      <HStack spacing={4 * scale}>
        <Image systemName={data?.notice.symbol ?? unknownIcon} font={11 * scale} />
        <Text font={11.5 * scale} fontWeight="medium" lineLimit={1} minScaleFactor={0.72}>
          {data?.notice.detail ?? "点开查看车况"}
        </Text>
      </HStack>
    </VStack>
  )
}

export function LockScreenWidget(props: Props) {
  const data = projection(props)
  if (props.family === "accessoryInline") {
    // 日期行由系统排版，只提供一个原生 Label，状态永远置于可能被截断的续航前面。
    return <Label systemImage={data?.symbol ?? data?.notice.symbol ?? unknownIcon}
      title={data?.inline ?? "暂无车况"} widgetURL={props.url} />
  }
  const round = props.family === "accessoryCircular"
  const spoken = data ? [
    round ? "" : data.title, data.notice.detail, data.km == null ? "" : data.km + "公里",
    data.oilText ? "油量" + data.oilText : "", data.batteryText ? "电量" + data.batteryText : "", data.stamp,
  ].filter(Boolean).join("，") : "暂无车况"
  return (
    <ZStack widgetURL={props.url} accessibilityLabel={spoken} frame={{ maxWidth: Infinity, maxHeight: Infinity }}>
      <GeometryReader>
        {proxy => {
          const w = proxy.size.width > 0 ? proxy.size.width : (round ? 72 : 160)
          const h = proxy.size.height > 0 ? proxy.size.height : 72
          return (
            <ZStack frame={{ width: w, height: h }}>
              {round ? <RoundFace data={data} size={Math.min(w, h, 86)} />
                : <RectangleFace data={data} scale={Math.min(w / 160, h / 69, 1.09)} />}
            </ZStack>
          )
        }}
      </GeometryReader>
    </ZStack>
  )
}
