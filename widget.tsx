import {
  type Color,
  type DynamicImageSource,
  GeometryReader,
  HStack,
  Image,
  Rectangle,
  Script,
  Spacer,
  SVG,
  Text,
  VStack,
  Widget,
  ZStack,
} from "scripting"
import type { VehicleSnapshot, WidgetAppearance } from "./domain"
import { fixedGreeting, getHoliday, nextHolidayChange, type HolidayId } from "./holiday-calendar"
import { savedSchedules, syncSchedules } from "./holiday-sync"
import { holidayMode, HOLIDAYS, isHolidayId } from "./holiday-themes"
import { holidayWallpaper } from "./holiday-art"
import { meterSVG } from "./holiday-meter"
import { letteringSVG } from "./holiday-lettering"
import { fetchOfficialCarImage, loadCachedCarImage } from "./bmw-client"
import { loadCustomWallpaper } from "./assets"
import { isLightGradient, resolveWallpaperKind, wallpaperGradient } from "./wallpaper"
import { BrandLogo } from "./brand-logo"
import { batteryPercentOf, consumptionDisplay, doorWindowStatus, formatSyncTime, fuelPercentOf, lockInfo, primaryEnergyPercent, displaySafety } from "./formatters"
import { refreshConnectedSnapshot } from "./refresh"
import { loadAdaptiveWidgetMap, WidgetMapView, type WidgetMap } from "./map-snapshot"
import {
  loadRuntimeMode,
  loadSettings,
  loadWidgetSnapshot,
  parseWidgetParameter,
  resolvePrivacy,
  widgetAppearance,
} from "./storage"

const ACCENT = "#166DFF"
const CARD_BG = { light: "#F6F8FC", dark: "#111827" } as any
const SUB_BG = "tertiarySystemBackground"

// 与壁纸状态使用同一渲染周期，每次运行根据设备当地日期和预览参数重算。
let HOLIDAY: HolidayId | null = null
let SHOW_GREETING = false

// 系统模式把两套资源交给 Scripting，在同一条时间线内随实际显示环境切换。
// 原来的强制深色开关和手动预览都使用固定值，不受环境二次覆盖。
let APPEARANCE: WidgetAppearance = "system"

function adaptive<T>(light: T, dark: T): T | DynamicImageSource<T> {
  return APPEARANCE === "system" ? { light, dark } : APPEARANCE === "dark" ? dark : light
}

function themedWallpaper(id: HolidayId, small: boolean): UIImage | DynamicImageSource<UIImage> | null {
  if (APPEARANCE !== "system") return holidayWallpaper(id, small, APPEARANCE === "light")
  const light = holidayWallpaper(id, small, true)
  const dark = holidayWallpaper(id, small, false)
  // 任一张解码失败，使用同样支持深浅切换的渐变，避免文字与背景同色。
  return light && dark ? { light, dark } : null
}

function widgetAccent() {
  return HOLIDAY ? adaptive<Color>(HOLIDAYS[HOLIDAY].dayAccent, HOLIDAYS[HOLIDAY].accent) : ACCENT
}

function stateColors() {
  return HOLIDAY ? {
    driving: adaptive<Color>("#035CA4", "#65C9FF"),
    locked: adaptive<Color>("#006642", "#61EEA8"),
    unknown: adaptive<Color>("#526277", "#C5CAD2"),
    unlocked: adaptive<Color>("#B22431", "#FF776C"),
  } : { driving: "#0A84FF", locked: "#30D158", unknown: "#8E8E93", unlocked: "#FF453A" }
}

function warningColor() {
  return HOLIDAY ? adaptive<Color>("#99460C", "#FF9F0A") : "#FF9F0A"
}

function pillBackground() {
  return adaptive<Color>("rgba(255,255,255,0.89)", "rgba(4,19,38,0.68)")
}

function lockTint(info: ReturnType<typeof lockInfo>) {
  const colors = stateColors()
  return info.driving ? colors.driving : info.unknown ? colors.unknown : info.locked ? colors.locked : colors.unlocked
}

// 背景模式：card 普通卡片 / photo 图片壁纸 / color 双色渐变
let BG_MODE: "card" | "photo" | "color" = "card"
// 颜色背景是否为浅色（决定文字用深色）
let BG_LIGHT = false
// 颜色背景的渐变（LinearGradient 对象）
let BG_GRADIENT: any = null

function setBackground(mode: "card" | "photo" | "color", light = false, gradient: any = null): void {
  BG_MODE = mode
  BG_LIGHT = light
  BG_GRADIENT = gradient
}

// 当前组件是否处于深色背景上（决定 MINI 字标是否反白）
function onDarkSurface(): boolean | "system" {
  if (!HOLIDAY && BG_MODE !== "card") return !BG_LIGHT
  return APPEARANCE === "system" ? "system" : APPEARANCE === "dark"
}

// 深色背景（图片壁纸 / 深色渐变）下的文字颜色
function whiteText(name: string): any {
  switch (name) {
    case "label": return "#FFFFFF"
    case "secondaryLabel": return "rgba(255,255,255,0.78)"
    case "tertiaryLabel": return "rgba(255,255,255,0.55)"
    case "secondarySystemBackground": return "rgba(0,0,0,0.28)"
    case "tertiarySystemBackground": return "rgba(0,0,0,0.34)"
    default: return name
  }
}

// 浅色渐变背景下的文字颜色（固定深色，不跟随系统深浅色）
function darkText(name: string): any {
  switch (name) {
    case "label": return "#111827"
    case "secondaryLabel": return "rgba(17,24,39,0.62)"
    case "tertiaryLabel": return "rgba(17,24,39,0.45)"
    case "secondarySystemBackground": return "rgba(255,255,255,0.45)"
    case "tertiarySystemBackground": return "rgba(255,255,255,0.55)"
    default: return name
  }
}

function darkColor(name: string): any {
  if (HOLIDAY) {
    switch (name) {
      case "label": return adaptive("#112339", "#FFFFFF")
      case "secondaryLabel": return adaptive("#405368", "rgba(255,255,255,0.78)")
      case "tertiaryLabel": return adaptive("#526277", "rgba(255,255,255,0.65)")
      case "secondarySystemBackground":
      case "tertiarySystemBackground": return adaptive("#E3ECF5", "#192738")
    }
  }
  if (BG_MODE === "photo") return whiteText(name)
  if (BG_MODE === "color") return BG_LIGHT ? darkText(name) : whiteText(name)
  if (APPEARANCE === "system") return name
  if (APPEARANCE === "light") return darkText(name)
  switch (name) {
    case "label": return "#FFFFFF"
    case "secondaryLabel": return "rgba(235,235,245,0.6)"
    case "tertiaryLabel": return "rgba(235,235,245,0.3)"
    case "secondarySystemBackground": return "#1C1C1E"
    case "tertiarySystemBackground": return "#2C2C2E"
    default: return name
  }
}

function widgetContainerBackground(): any {
  // 图片壁纸：不设容器背景，由 main() 里的背景图层铺满（设了颜色会把背景图盖住）
  if (BG_MODE === "photo") return undefined
  // 颜色壁纸：直接用上下渐变作为容器背景
  if (BG_MODE === "color") return BG_GRADIENT
  return adaptive(CARD_BG.light, CARD_BG.dark)
}

function deepLink(route: "overview" | "status" | "location"): string {
  return Script.createRunURLScheme("BMW MINI Linker", { route })
}

// ---------- 通用展示小工具 ----------

// 组件刷新失败标志：刷新失败时沿用旧数据，但界面需明确提示（刷新失败/旧数据）
let WIDGET_REFRESH_FAILED = false

// 统一时间口径：组件里的“更新时间”指最近一次刷新时间（fetchedAt），像普通 App 一样显示“18:05更新”
function syncTimeText(snapshot: VehicleSnapshot): string {
  return formatSyncTime(snapshot.fetchedAt)
}

function fuelLevelText(snapshot: VehicleSnapshot): string {
  const e = snapshot.energy
  // 按能源类型取对应百分比（油/电不相互兑底）
  const pctValue = e.type === "electric" ? batteryPercentOf(snapshot)
    : e.type === "fuel" ? fuelPercentOf(snapshot)
    : primaryEnergyPercent(snapshot)
  const percent = pctValue != null ? `${Math.round(pctValue)}%` : ""
  const liters = e.remainingLiters != null ? `${Math.round(e.remainingLiters)}L` : ""
  // 燃油车剩余油量统一显示百分比（宝马接口的升数不一定返回，百分比总能取到）
  if (e.type === "fuel") return percent || liters || "—"
  if (liters && percent) return `${liters}/${percent}`
  return liters || percent || "—"
}

function consumptionText(snapshot: VehicleSnapshot): string {
  // 按设置选择类别：上次行程 / 本月平均（实际数据来自哪个周期就显示哪个，与主程序一致）
  const mode = loadSettings().fuelConsumptionMode ?? "lastTrip"
  const display = consumptionDisplay(snapshot, mode)
  const raw = display?.text
  if (raw == null) return "—"
  // 中号/大号组件空间有限，去掉“/100km”后缀（如 L/100km → L，kWh/100km → kWh；
  // 混动的字符串油耗同样去掉，如 “6.5 L/100km · 14.2 kWh/100km” → “6.5 L · 14.2 kWh”）。
  return raw.replace(/\/100km/g, "")
}

// 按车型返回“油量/电量”文本：燃油车→%，纯电车→%，混动车→L/%。
function energySecondaryText(snapshot: VehicleSnapshot): string {
  const e = snapshot.energy
  const liters = e.remainingLiters != null ? `${Math.round(e.remainingLiters)}L` : ""
  const pctValue = e.type === "electric" ? batteryPercentOf(snapshot)
    : e.type === "fuel" ? fuelPercentOf(snapshot)
    : primaryEnergyPercent(snapshot)
  const percent = pctValue != null ? `${Math.round(pctValue)}%` : ""
  switch (e.type) {
    case "electric": return percent || "—"
    case "hybrid": return liters && percent ? `${liters}/${percent}` : liters || percent || "—"
    // 燃油车剩余油量显示百分比（宝马接口升数不一定返回，百分比总能取到），升数仅作兜底
    case "fuel": return percent || liters || "—"
    default: return liters || percent || "—"
  }
}

// 按车型返回能源图标：纯电→闪电，燃油/混动→加油机。
function energyIcon(snapshot: VehicleSnapshot): string {
  return snapshot.energy.type === "electric" ? "bolt.fill" : "fuelpump.fill"
}

function tirePairColor(status?: string): any {
  if (status === "warning") return warningColor()
  if (status === "unknown") return stateColors().unknown
  return darkColor("label")
}

// ---------- 通用小部件 ----------

function LogoView({ brand, size = 20 }: { brand?: string | null; size?: number }) {
  return <BrandLogo brand={brand} size={size} onDark={onDarkSurface()} />
}

function CarView({ car, maxHeight = 108 }: { car: UIImage | null; maxHeight?: number }) {
  return (
    <ZStack frame={{ maxWidth: Infinity, maxHeight }}>
      {car ? (
        <Image image={car} resizable scaleToFit frame={{ maxWidth: Infinity, maxHeight }} />
      ) : (
        <Image systemName="car.side.fill" font={46} foregroundStyle={widgetAccent()} />
      )}
    </ZStack>
  )
}

function TirePair({ label, tire }: { label: string; tire?: { pressureBar?: number; status?: string } }) {
  return (
    <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Text font={9} foregroundStyle={darkColor("secondaryLabel")}>{label}</Text>
      <Spacer minLength={0} />
      <Text font={10} fontWeight="semibold" foregroundStyle={tirePairColor(tire?.status)}>
        {tire?.pressureBar != null ? tire.pressureBar.toFixed(1) : "—"}
      </Text>
    </HStack>
  )
}

// ---------- 锁屏矩形 ----------

function AccessoryRectangular({ snapshot }: { snapshot: VehicleSnapshot }) {
  const info = lockInfo(snapshot)
  return (
    <VStack alignment="leading" spacing={3} widgetURL={deepLink("overview")} widgetAccentable>
      <HStack spacing={5}>
        <Text font="caption" fontWeight="semibold" lineLimit={1}>{snapshot.identity.displayName}</Text>
        <Spacer minLength={0} />
        <Image systemName="car.side.fill" font={12} foregroundStyle={widgetAccent()} />
      </HStack>
      <HStack spacing={6} alignment="firstTextBaseline">
        <Text font="headline" fontWeight="bold">
          {snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}㎞` : "—㎞"}
        </Text>
        <Text font="caption2" foregroundStyle={darkColor("secondaryLabel")}>{fuelLevelText(snapshot)}</Text>
      </HStack>
      <HStack spacing={4}>
        <Image
          systemName={info.driving ? "car.fill" : info.locked ? "lock.shield.fill" : "xmark.shield.fill"}
          font={9}
          foregroundStyle={(info.driving ? "#0A84FF" : info.locked ? "#30D158" : "#FF453A") as any}
        />
        <Text font="caption2" lineLimit={1}>{info.text} · {syncTimeText(snapshot)}</Text>
      </HStack>
    </VStack>
  )
}

function HolidayGreeting({ id }: { id: HolidayId }) {
  const style = HOLIDAYS[id]
  return (
    <HStack spacing={3} foregroundStyle={widgetAccent()}>
      <Image systemName="sparkles" font={9} />
      <Text font={9} fontWeight="medium" lineLimit={1} minScaleFactor={0.8}>{style.greeting}</Text>
    </HStack>
  )
}

// 燃油车、电车与混动车的图案始终和旁边显示的数字采用同一个数据源。
function HolidayEnergy({ id, snapshot, small = false, compact = false }: {
  id: HolidayId; snapshot: VehicleSnapshot; small?: boolean; compact?: boolean
}) {
  const pct = primaryEnergyPercent(snapshot)
  const energy = pct == null ? undefined : Math.round(pct)
  const night = meterSVG(id, energy)
  const code = night ? adaptive(meterSVG(id, energy, true), night) : ""
  const width = small ? 103 : 138
  const range = snapshot.energy.rangeKm
  const fontSize = small || compact ? 14 : 16
  const icon = snapshot.energy.type !== "fuel" && batteryPercentOf(snapshot) != null
    ? "bolt.fill" : energyIcon(snapshot)
  return (
    <VStack alignment="leading" spacing={0} frame={{ width, alignment: "leading" }}>
      <HStack spacing={3} frame={{ width }}>
        <HStack alignment="firstTextBaseline" spacing={2}>
          <Text font={fontSize} fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>{range ?? "—"}</Text>
          <Text font={10}>km</Text>
        </HStack>
        <Spacer minLength={0} />
        <Image systemName={icon} font={10} foregroundStyle={widgetAccent()} />
        <Text font={small || compact ? 12 : 14} fontWeight="semibold" minScaleFactor={0.58} lineLimit={1}>
          {energySecondaryText(snapshot)}
        </Text>
      </HStack>
      {code ? (
        <SVG code={code} renderingMode="original" widgetAccentedRenderingMode="fullColor" resizable
          frame={{ width, height: small ? 12 : compact ? 13 : 16 }} />
      ) : null}
    </VStack>
  )
}

// ---------- 小号 ----------

function SmallWidget({ snapshot, car }: { snapshot: VehicleSnapshot; car: UIImage | null }) {
  const info = lockInfo(snapshot)
  // 与中/大号保持一致：优先用显示名称（自定义名称已由 loadWidgetSnapshot 覆盖到 displayName）
  const model = snapshot.identity.displayName
  const rangeText = snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}km` : "—km"
  const fuelText = energySecondaryText(snapshot)
  return (
    <VStack
      alignment="leading"
      spacing={HOLIDAY ? 3 : 6}
      padding={10}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      widgetURL={deepLink("overview")}
      widgetBackground={widgetContainerBackground()}
      foregroundStyle={darkColor("label")}
    >
      {/* 右上角保留品牌标志，行驶时下方不再重复显示汽车图标。 */}
      <HStack spacing={6}>
        <Text font={HOLIDAY ? 19 : "title3"} fontWeight="bold" lineLimit={1} minScaleFactor={0.5}>
          {model}
        </Text>
        <Spacer minLength={0} />
        <LogoView brand={snapshot.identity.brand} size={16} />
      </HStack>
      <HStack alignment="top" spacing={2}>
        {HOLIDAY ? <HolidayEnergy id={HOLIDAY} snapshot={snapshot} small /> : (
          <HStack spacing={4}>
            <Image systemName={energyIcon(snapshot)} font={9} foregroundStyle={widgetAccent()} />
            <Text font="caption" foregroundStyle={darkColor("secondaryLabel")} lineLimit={1} minScaleFactor={0.7}>
              {`${rangeText}/${fuelText}`}
            </Text>
          </HStack>
        )}
        <Spacer minLength={0} />
        {!info.driving ? (
          <Image systemName={info.locked ? "lock.shield.fill" : "xmark.shield.fill"}
            font={12} frame={{ width: 16, height: 16 }}
            foregroundStyle={lockTint(info) as any}
            background={HOLIDAY ? pillBackground() : "clear"} clipShape="circle" accessibilityLabel={info.text} />
        ) : null}
      </HStack>
      <Spacer minLength={0} />
      <CarView car={car} />
      <HStack spacing={3}>
        {HOLIDAY && SHOW_GREETING ? <HolidayGreeting id={HOLIDAY} /> : null}
        <Spacer minLength={0} />
        <Text font={9} lineLimit={1} minScaleFactor={0.68} foregroundStyle={darkColor("secondaryLabel")}>{syncTimeText(snapshot)}</Text>
      </HStack>
    </VStack>
  )
}

// ---------- 中号 ----------

function MediumRow({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <HStack spacing={4} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Image systemName={icon} font={9} foregroundStyle={widgetAccent()} frame={{ width: 13 }} />
      <Text font={8} foregroundStyle={darkColor("secondaryLabel")}>{label}</Text>
      <Spacer minLength={0} />
      <Text font={9} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>{value}</Text>
    </HStack>
  )
}

// 车况行：图标靠左、数值靠右（无文字标签，图标即可示意）
function StatCard({ icon, value, tone }: { icon: string; value: string; tone?: string }) {
  return (
    <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Image systemName={icon} font={9} foregroundStyle={widgetAccent()} frame={{ width: 13 }} />
      <Spacer minLength={0} />
      <Text font={10} fontWeight="semibold" lineLimit={1} minScaleFactor={0.6} foregroundStyle={darkColor(tone ?? "label")}>{value}</Text>
    </HStack>
  )
}

// 状态胶囊：绿=正常 / 橙=异常
function StatusPill({ safe, text }: { safe: boolean; text: string }) {
  const color = safe ? stateColors().locked : warningColor()
  const icon = safe ? "checkmark.shield.fill" : "exclamationmark.triangle.fill"
  return (
    <HStack spacing={3} padding={{ horizontal: 7, vertical: HOLIDAY ? 1 : 3 }} background={HOLIDAY ? pillBackground() : `${color}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
      <Image systemName={icon} font={9} foregroundStyle={color as any} />
      <Text font={9} fontWeight="semibold" foregroundStyle={color as any} lineLimit={1} minScaleFactor={0.72}>{text.length > 12 && text.includes("车门") && text.includes("车窗") ? "车门和车窗未关闭" : text}</Text>
    </HStack>
  )
}

// 中号与大号共用：头部 + 左信息 + 右车图。fill=true 时填满可用高度（中号），false 时紧凑（大号顶部）。
function StatusBoard({ snapshot, car, privacy, height, stretch = false }: {
  snapshot: VehicleSnapshot
  car: UIImage | null
  privacy: boolean
  // 固定整体高度（大号用：与中号可用高度一致）
  height?: number
  // 不固定高度但需要擑满可用空间（中号用）
  stretch?: boolean
}) {
  const dw = doorWindowStatus(snapshot)
  const settings = loadSettings()
  const safety = displaySafety(snapshot, settings.refreshIntervalMinutes ?? 30, WIDGET_REFRESH_FAILED)
  // 节日只决定字形，平日固定主题也保留两行普通字。
  const lettering = HOLIDAY && SHOW_GREETING && safety.safe ? HOLIDAY : null
  const compact = !!HOLIDAY && height != null && height < 135
  const tight = !!HOLIDAY && height != null && height < 149
  const expand = height != null || stretch
  const h = expand ? { maxHeight: Infinity } : {}
  return (
    <VStack
      spacing={HOLIDAY ? 1 : 3}
      frame={height != null
        ? { maxWidth: Infinity, height, alignment: "topLeading" }
        : { maxWidth: Infinity, alignment: "topLeading" }}
    >
      {/* 头部：车型 + 车牌 + logo（整行） */}
      <HStack spacing={6} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <Text font={HOLIDAY ? (compact ? 17 : 19) : "title3"} fontWeight="bold" lineLimit={1} minScaleFactor={0.6}>
          {snapshot.identity.displayName}
        </Text>
        {HOLIDAY && SHOW_GREETING ? <HolidayGreeting id={HOLIDAY} /> : null}
        <Spacer minLength={0} />
        {settings.showPlate !== false && (snapshot.identity.plate || snapshot.identity.plateMasked) ? (
          <Text font={8} foregroundStyle={darkColor("secondaryLabel")} lineLimit={1} minScaleFactor={0.6}
            padding={HOLIDAY ? { horizontal: 4, vertical: 2 } : 0}
            background={HOLIDAY ? pillBackground() : "clear"}
            clipShape={{ type: "rect", cornerRadius: 4 }}>{snapshot.identity.plate ?? snapshot.identity.plateMasked ?? ""}</Text>
        ) : null}
        <LogoView brand={snapshot.identity.brand} size={16} />
      </HStack>

      {/* 主体：左信息 + 右车图 */}
      <HStack spacing={12} frame={{ maxWidth: Infinity, alignment: "leading", ...h }}>
        {/* 左列：车况 + 胎压 + 定位 + 刷新时间 */}
        <VStack alignment="leading" spacing={HOLIDAY ? (compact ? 0 : tight ? 1 : 2) : 6} frame={{ width: 138, alignment: "topLeading", ...h }}>
          {HOLIDAY ? <HolidayEnergy id={HOLIDAY} snapshot={snapshot} compact={tight} /> : null}
          {/* 总里程 | 油耗 */}
          <HStack spacing={8} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <StatCard icon="gauge.with.dots.needle.67percent" value={snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()}㎞` : "—"} />
            <StatCard icon="flame.fill" value={consumptionText(snapshot)} />
          </HStack>
          {/* 日常布局沿用原续航与油量行，节日布局已将两项置顶。 */}
          {!HOLIDAY ? (
            <HStack spacing={8} frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <StatCard icon="map" value={snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}㎞` : "—㎞"} />
              <StatCard icon={energyIcon(snapshot)} value={energySecondaryText(snapshot)} />
            </HStack>
          ) : null}
          {/* 第三、四行：胎压 2×2（左上=左前 / 右上=右前 / 左下=左后 / 右下=右后） */}
          {snapshot.tires ? (
            <HStack spacing={8} frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <VStack alignment="leading" spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                <TirePair label="左前" tire={snapshot.tires?.frontLeft} />
                <TirePair label="左后" tire={snapshot.tires?.rearLeft} />
              </VStack>
              <VStack alignment="leading" spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                <TirePair label="右前" tire={snapshot.tires?.frontRight} />
                <TirePair label="右后" tire={snapshot.tires?.rearRight} />
              </VStack>
            </HStack>
          ) : (settings.noTiresLine1 || settings.noTiresLine2) ? (
            <VStack alignment="leading" spacing={2}>
              {settings.noTiresLine1 ? <Text font={9} foregroundStyle={darkColor("secondaryLabel")} lineLimit={1}>{settings.noTiresLine1}</Text> : null}
              {settings.noTiresLine2 ? <Text font={9} foregroundStyle={darkColor("secondaryLabel")} lineLimit={1}>{settings.noTiresLine2}</Text> : null}
            </VStack>
          ) : null}
          {/* 第五行：定位 */}
          <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <Image systemName="location.fill" font={9} foregroundStyle={darkColor("secondaryLabel")} />
            <Text font={9} foregroundStyle={darkColor("secondaryLabel")} lineLimit={compact ? 1 : 2} frame={{ maxWidth: Infinity, height: compact ? 12 : 22, alignment: "leading" }}>{privacy ? "位置已隐藏" : (snapshot.location?.address ?? "位置不可用")}</Text>
          </HStack>
          {/* 弹性空隙：可擑展时把最后一行压到底部 */}
          {expand ? <Spacer minLength={0} /> : null}
          {/* 第六行：刷新时间 + 锁车状态 */}
          <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <Image systemName="clock.fill" font={9} foregroundStyle={darkColor("secondaryLabel")} />
            <Text font={9} lineLimit={1} minScaleFactor={0.7} foregroundStyle={darkColor("secondaryLabel")}>{safety.reportTime ?? syncTimeText(snapshot)}</Text>
            <Spacer minLength={0} />
            <LockBadge snapshot={snapshot} />
          </HStack>
        </VStack>

        {/* 右列：节日艺术字与日常水印共用一处。它们都在车图后方，不挤占底部提示。 */}
        <ZStack frame={{ maxWidth: Infinity, ...h }} padding={{ leading: 5 }}>
          {lettering ? (
            <VStack alignment="leading" spacing={0} frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}>
              {/* 沿用原生两行文字的实际排版尺寸。只覆盖字形，外层才撑满右列。 */}
              <Text font={24} fontWeight="bold" lineLimit={2} foregroundStyle="clear"
                accessibilityLabel="ALL GOOD"
                overlay={
                  <SVG code={adaptive(letteringSVG(lettering, true), letteringSVG(lettering, false))}
                    renderingMode="original" widgetAccentedRenderingMode="fullColor" resizable />
                }
              >
                {"ALL\nGOOD"}
              </Text>
            </VStack>
          ) : safety.safe ? (
            <Text
              font={24}
              fontWeight="bold"
              lineLimit={2}
              frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
            >
              {"ALL\nGOOD"}
            </Text>
          ) : null}
          <VStack alignment="center" spacing={0} frame={{ maxWidth: Infinity, maxHeight: Infinity }} padding={{ top: 4 }}>
            <CarView car={car} maxHeight={76} />
          </VStack>
          <HStack frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "bottom" }}>
            <Spacer minLength={0} />
            <StatusPill safe={dw.safe && !WIDGET_REFRESH_FAILED} text={WIDGET_REFRESH_FAILED ? "刷新失败" : dw.text} />
          </HStack>
        </ZStack>
      </HStack>
    </VStack>
  )
}

function MediumWidget({ snapshot, car, privacy, infoHeight }: {
  snapshot: VehicleSnapshot
  car: UIImage | null
  privacy: boolean
  infoHeight: number
}) {
  return (
    <VStack
      spacing={0}
      padding={10}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      widgetURL={deepLink("overview")}
      widgetBackground={widgetContainerBackground()}
      foregroundStyle={darkColor("label")}
    >
      <StatusBoard snapshot={snapshot} car={car} privacy={privacy} height={infoHeight} />
    </VStack>
  )
}

// ---------- 大号（卡片式布局：标题 → 数据卡（左胎压/右车况）→ 地图 → 地址/数据状态） ----------

function LargeStat({ icon, value, label }: { icon: string; value: string; label: string }) {
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <HStack spacing={3}>
        <Image systemName={icon} font={9} foregroundStyle={widgetAccent()} />
        <Text font={10} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7}>{value}</Text>
      </HStack>
      <Text font={7} foregroundStyle={darkColor("secondaryLabel")}>{label}</Text>
    </VStack>
  )
}

function TireCell({ label, tire }: { label: string; tire?: { pressureBar?: number; status?: string } }) {
  return (
    <VStack alignment="leading" spacing={1} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Text font={7} foregroundStyle={darkColor("secondaryLabel")}>{label}</Text>
      <Text font={11} fontWeight="semibold" lineLimit={1} minScaleFactor={0.8} foregroundStyle={tirePairColor(tire?.status)}>
        {tire?.pressureBar != null ? tire.pressureBar.toFixed(1) : "—"}
      </Text>
    </VStack>
  )
}

function LockBadge({ snapshot }: { snapshot: VehicleSnapshot }) {
  const info = lockInfo(snapshot)
  const color = lockTint(info)
  const icon = info.driving ? "car.fill" : info.locked ? "lock.shield.fill" : "xmark.shield.fill"
  return (
    <HStack spacing={3} padding={{ horizontal: 7, vertical: HOLIDAY ? 1 : 3 }} background={HOLIDAY ? pillBackground() : `${color}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
      <Image systemName={icon} font={9} foregroundStyle={color as any} />
      <Text font={9} fontWeight="semibold" lineLimit={1} minScaleFactor={0.7} foregroundStyle={color as any}>{info.text}</Text>
    </HStack>
  )
}

// 只在大号组件的接缝处混合两层。普通卡片和颜色渐变用现有容器底色，
// 图片主题用对应的收边色。自定义照片用深色底，与白色状态文字保持对比。
function imageEdgeColor() {
  return HOLIDAY ? adaptive<Color>(HOLIDAYS[HOLIDAY].dayBase, HOLIDAYS[HOLIDAY].base) : "#111827"
}

function BlendedMap({ map, photo }: { map: WidgetMap; photo: boolean }) {
  return (
    <GeometryReader>
      {({ size: { width, height } }) => {
        const fade = Math.min(0.24, 42 / Math.max(1, height))
        return (
          <ZStack frame={{ width, height }} clipped>
            {photo ? <Rectangle fill={imageEdgeColor()} frame={{ width, height }} /> : null}
            <ZStack
              frame={{ width, height }}
              mask={
                <Rectangle frame={{ width, height }} fill={{
                  startPoint: "top", endPoint: "bottom",
                  stops: [
                    { color: "rgba(0,0,0,0)", location: 0 },
                    { color: "rgba(0,0,0,0.15)", location: fade * 0.25 },
                    { color: "rgba(0,0,0,0.52)", location: fade * 0.5 },
                    { color: "rgba(0,0,0,0.86)", location: fade * 0.75 },
                    { color: "#000000", location: fade },
                    { color: "#000000", location: 1 },
                  ],
                }} />
              }
            >
              <WidgetMapView map={map} />
            </ZStack>
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}

function LargeWidget({ snapshot, car, mapImage, privacy, infoHeight, wallpaper, wallpaperDim }: {
  snapshot: VehicleSnapshot
  car: UIImage | null
  mapImage: WidgetMap | null
  privacy: boolean
  // 与中号组件一致的车辆信息可用高度
  infoHeight: number
  // 图片壁纸：只铺在上半部分（与中号一模一样的可视区域）
  wallpaper?: UIImage | DynamicImageSource<UIImage> | null
  wallpaperDim?: number
}) {
  // 信息区固定成中号同样的高度，剩下的空间全部给地图（地图高度由布局自动算）
  const infoBlockHeight = infoHeight + 20
  return (
    <VStack
      spacing={0}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      widgetURL={deepLink("overview")}
      widgetBackground={widgetContainerBackground()}
      foregroundStyle={darkColor("label")}
    >
      {/* 模块一：车辆信息（与中号组件完全一致的高度、排版和背景图） */}
      <ZStack frame={{ maxWidth: Infinity, height: infoBlockHeight }} clipped>
        {wallpaper ? (
          <GeometryReader>
            {(proxy) => (
              <ZStack alignment="bottom" frame={{ width: proxy.size.width, height: proxy.size.height }} clipped>
                <Image
                  image={wallpaper}
                  widgetAccentedRenderingMode={HOLIDAY ? "fullColor" : undefined}
                  resizable
                  scaleToFill
                  frame={{ width: proxy.size.width, height: proxy.size.height }}
                  allowsHitTesting={false}
                />
                <Rectangle
                  fill={`rgba(0,0,0,${wallpaperDim ?? 0.35})` as any}
                  frame={{ width: proxy.size.width, height: proxy.size.height }}
                />
                {!privacy && mapImage ? (
                  <Rectangle
                    frame={{ width: proxy.size.width, height: 9 }} fill={imageEdgeColor()}
                    mask={<Rectangle fill={{ colors: ["clear", "#000000"], startPoint: "top", endPoint: "bottom" }} />}
                    allowsHitTesting={false}
                  />
                ) : null}
              </ZStack>
            )}
          </GeometryReader>
        ) : null}
        <VStack spacing={8} padding={10} frame={{ maxWidth: Infinity, height: infoBlockHeight }}>
          <StatusBoard snapshot={snapshot} car={car} privacy={privacy} height={infoHeight} />
        </VStack>
      </ZStack>

      {/* 模块二：地图（占满剩余高度） */}
      {!privacy && mapImage ? (
        <BlendedMap map={mapImage} photo={!!wallpaper} />
      ) : (
        <VStack
          alignment="center"
          spacing={4}
          frame={{ maxWidth: Infinity, maxHeight: Infinity }}
          background={darkColor(SUB_BG)}
        >
          <Image systemName={privacy ? "eye.slash.fill" : "map.fill"} font={22} foregroundStyle={darkColor("secondaryLabel")} />
          <Text font={9} foregroundStyle={darkColor("secondaryLabel")}>{privacy ? "地图已隐藏" : snapshot.location ? "地图暂不可用" : "位置不可用"}</Text>
        </VStack>
      )}
    </VStack>
  )
}

// 组件自动刷新：保存的快照超过设定间隔 → 向 BMW 拉取最新车况；
// 任何失败（离线/会话失效/接口错误）都回退到已有快照，但会在界面上标记“刷新失败”。
async function refreshWidgetSnapshotIfStale(snapshot: VehicleSnapshot): Promise<VehicleSnapshot> {
  if (snapshot.source === "network") {
    const age = Date.now() - Date.parse(snapshot.cachedAt)
    // 刷新间隔可在「设置 → 刷新间隔」自定义（默认 30 分钟）
    const intervalMinutes = loadSettings().refreshIntervalMinutes ?? 30
    if (Number.isFinite(age) && age < intervalMinutes * 60 * 1000) return snapshot
  }
  try {
    return await refreshConnectedSnapshot()
  } catch {
    WIDGET_REFRESH_FAILED = true
    return snapshot
  }
}

async function main() {
  try {
    WIDGET_REFRESH_FAILED = false
    let snapshot = loadWidgetSnapshot()
    const settings = loadSettings()
    const family = Widget.family
    const parameter = parseWidgetParameter(Widget.parameter)
    APPEARANCE = parameter.appearancePreview === "light" || parameter.appearancePreview === "dark"
      ? parameter.appearancePreview : widgetAppearance(settings)

    // 系统透明/模拟透明/模糊背景与锁屏优先。节日只在渲染时覆盖外观，不改用户自定义素材。
    const systemDrawnBackground = Widget.isTransparentBackground === true ||
      (Widget as any).isTransparentMode === true || (Widget as any).isBlurMode === true
    const themedSize = family === "systemSmall" || family === "systemMedium" || family === "systemLarge"
    const allowTheme = themedSize && !systemDrawnBackground
    const privacy = resolvePrivacy(parameter, settings)
    const mode = allowTheme ? holidayMode(settings, parameter.holidayPreview) : null
    const automatic = mode === "auto"
    if (automatic && !privacy && !parameter.holidayPreview) await syncSchedules(new Date(), true)
    const now = new Date()
    // 节日样式预览展示完整效果。「跟随当前设置」与桌面相同，固定模式仅读本地日历。
    const fixed = mode && mode !== "auto" && !isHolidayId(parameter.holidayPreview) ? mode : null
    const schedules = automatic || fixed ? savedSchedules(now.getFullYear()) : undefined
    HOLIDAY = mode === "auto" ? getHoliday(now, schedules) : mode
    const greeting = fixed ? fixedGreeting(fixed, now, schedules) : null
    SHOW_GREETING = greeting?.visible ?? !!HOLIDAY
    const wallpaperKind = systemDrawnBackground || family === "accessoryRectangular" || HOLIDAY
      ? "none"
      : resolveWallpaperKind(settings)
    const gradientLight = wallpaperKind === "color"
      ? isLightGradient(settings.wallpaperColorTop, settings.wallpaperColorBottom)
      : false
    const wallpaper = HOLIDAY
      ? themedWallpaper(HOLIDAY, family === "systemSmall")
      : wallpaperKind === "photo" ? loadCustomWallpaper(family === "systemSmall" ? "small" : "wide") : null
    const dim = HOLIDAY ? 0 : Math.min(0.85, Math.max(0, settings.wallpaperDim ?? 0.35))
    const gradient = HOLIDAY && !wallpaper
      ? adaptive(
          wallpaperGradient(HOLIDAYS[HOLIDAY].dayBase, HOLIDAYS[HOLIDAY].dayGlow),
          wallpaperGradient(HOLIDAYS[HOLIDAY].base, HOLIDAYS[HOLIDAY].glow),
        )
      : wallpaperKind === "color" ? wallpaperGradient(settings.wallpaperColorTop, settings.wallpaperColorBottom) : null
    if (wallpaper) setBackground("photo")
    else if (gradient) setBackground("color", gradientLight, gradient)
    else setBackground("card")
    // 组件按设定间隔刷新一次：快照过旧时自动拉新数据（失败则沿用旧数据）
    if (loadRuntimeMode() === "connected") {
      snapshot = await refreshWidgetSnapshotIfStale(snapshot)
    }
    // 小/中/大号都需要车辆图；优先用本地缓存（自定义图 > App Group 官方图），首次无缓存时再请求
    const needsCar = family === "systemSmall" || family === "systemMedium" || family === "systemLarge" || family === "systemExtraLarge"
    const large = family === "systemLarge" || family === "systemExtraLarge"
    const cachedCar = needsCar ? loadCachedCarImage(snapshot) : null
    // 车况未到刷新时间也要能补底图或切换深浅色。和首次加载车图并行，等两者完成再退出扩展。
    const [car, mapImage] = await Promise.all([
      needsCar && !cachedCar ? Promise.race([
        fetchOfficialCarImage(snapshot, true),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 6000)),
      ]) : cachedCar,
      large && !privacy ? loadAdaptiveWidgetMap(snapshot, APPEARANCE) : null,
    ])

    // 中/大号共用同一块信息区高度：按组件宽度推算中号的可用高度（约 0.4675 × 宽 - 上下内边距）
    const displaySize = Widget.displaySize
    const displayWidth = displaySize && displaySize.width > 0 ? displaySize.width : 338
    const blockHeight = family === "systemMedium" && displaySize?.height > 0
      ? displaySize.height : Math.round(displayWidth * 0.4675)
    const infoHeight = Math.max(104, blockHeight - 20)

    let content
    switch (family) {
      case "accessoryRectangular":
        content = <AccessoryRectangular snapshot={snapshot} />
        break
      case "systemSmall":
        content = <SmallWidget snapshot={snapshot} car={car} />
        break
      case "systemMedium":
        content = <MediumWidget snapshot={snapshot} car={car} privacy={privacy} infoHeight={infoHeight} />
        break
      case "systemLarge":
      case "systemExtraLarge":
        content = (
          <LargeWidget
            snapshot={snapshot}
            car={car}
            mapImage={mapImage}
            privacy={privacy}
            infoHeight={infoHeight}
            wallpaper={wallpaper}
            wallpaperDim={dim}
          />
        )
        break
      default:
        content = <SmallWidget snapshot={snapshot} car={car} />
    }

    // 自定义壁纸：小/中号铺满整个组件；大号只铺上半部分（在 LargeWidget 内部处理，与中号可视区域一致）
    if (wallpaper && family !== "systemLarge" && family !== "systemExtraLarge") {
      const baseContent = content
      content = (
        <GeometryReader>
          {(proxy) => {
            const width = proxy.size.width
            const height = proxy.size.height
            return (
              <ZStack frame={{ width, height }} clipped>
                <Image image={wallpaper} widgetAccentedRenderingMode={HOLIDAY ? "fullColor" : undefined} resizable scaleToFill frame={{ width, height }} clipped />
                <Rectangle fill={`rgba(0,0,0,${dim})` as any} frame={{ width, height }} />
                {baseContent}
              </ZStack>
            )
          }}
        </GeometryReader>
      )
    }

    // 系统级重排间隔跟随设置（默认 30 分钟），与「设置 → 刷新间隔」保持一致
    const intervalMinutes = settings.refreshIntervalMinutes ?? 30
    // 换装或祝福语变化时，向 WidgetKit 请求在当地午夜重排。车况刷新仍遵守原间隔。
    const boundary = automatic ? nextHolidayChange(now, schedules) : greeting?.change
    const nextRefresh = Math.min(Date.now() + intervalMinutes * 60_000, boundary?.getTime() ?? Infinity)
    Widget.present(content, {
      reloadPolicy: { policy: "after", date: new Date(nextRefresh) },
    })
  } catch (error) {
    // 组件渲染失败兑底：展示最小占位，避免组件直接空白/无法添加
    console.warn("widget render failed:", error instanceof Error ? error.message : String(error))
    try {
      Widget.present(
        <VStack
          alignment="center"
          spacing={6}
          padding={12}
          frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "center" }}
          widgetBackground={CARD_BG}
          foregroundStyle="secondaryLabel"
        >
          <Image systemName="car.side.fill" font={30} foregroundStyle={widgetAccent()} />
          <Text font={10}>BMW MINI Linker</Text>
        </VStack>,
        { reloadPolicy: { policy: "after", date: new Date(Date.now() + 15 * 60 * 1000) } },
      )
    } catch {}
  } finally {
    Script.exit()
  }
}

void main()
