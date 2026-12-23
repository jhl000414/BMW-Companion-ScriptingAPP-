import {
  GeometryReader,
  HStack,
  Image,
  Rectangle,
  Script,
  Spacer,
  Text,
  VStack,
  Widget,
  ZStack,
} from "scripting"
import type { VehicleSnapshot } from "./domain"
import { fetchOfficialCarImage, loadCachedCarImage } from "./bmw-client"
import { loadCustomWallpaper } from "./assets"
import { isLightGradient, resolveWallpaperKind, wallpaperGradient } from "./wallpaper"
import { BrandLogo } from "./brand-logo"
import { batteryPercentOf, consumptionDisplay, doorWindowStatus, formatSyncTime, fuelPercentOf, lockInfo, primaryEnergyPercent, safetySummary } from "./formatters"
import { refreshConnectedSnapshot } from "./refresh"
import {
  loadRuntimeMode,
  loadSettings,
  loadWidgetSnapshot,
  parseWidgetParameter,
  resolvePrivacy,
  scriptKeyNamespace,
} from "./storage"

const ACCENT = "#166DFF"
const CARD_BG = { light: "#F6F8FC", dark: "#111827" } as any
const SUB_BG = "tertiarySystemBackground"

// 强制深色背景：WidgetKit 里 preferredColorScheme 不生效（小组件只能跟随系统深浅色），
// 因此手动把背景色与系统自适应文字色替换为深色值。
let FORCE_DARK = false

function setForceDark(value: boolean): void {
  FORCE_DARK = value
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
function onDarkSurface(): boolean {
  if (BG_MODE === "photo") return true
  if (BG_MODE === "color") return !BG_LIGHT
  return FORCE_DARK || Device.colorScheme === "dark"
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
  if (BG_MODE === "photo") return whiteText(name)
  if (BG_MODE === "color") return BG_LIGHT ? darkText(name) : whiteText(name)
  if (!FORCE_DARK) return name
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
  return FORCE_DARK ? { light: "#111827", dark: "#111827" } : CARD_BG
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
  if (status === "warning") return "#FF9F0A"
  if (status === "unknown") return "#8E8E93"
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
        <Image systemName="car.side.fill" font={46} foregroundStyle={ACCENT} />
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
        <Image systemName="car.side.fill" font={12} foregroundStyle={ACCENT} />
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

// ---------- 小号 ----------

function SmallWidget({ snapshot, car }: { snapshot: VehicleSnapshot; car: UIImage | null }) {
  const info = lockInfo(snapshot)
  const lockColor = info.driving ? "#0A84FF" : info.unknown ? "#8E8E93" : info.locked ? "#30D158" : "#FF453A"
  const lockIcon = info.driving ? "car.fill" : info.locked ? "lock.shield.fill" : "xmark.shield.fill"
  // 与中/大号保持一致：优先用显示名称（自定义名称已由 loadWidgetSnapshot 覆盖到 displayName）
  const model = snapshot.identity.displayName
  const rangeText = snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}km` : "—km"
  const fuelText = energySecondaryText(snapshot)
  return (
    <VStack
      alignment="leading"
      spacing={6}
      padding={10}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      widgetURL={deepLink("overview")}
      widgetBackground={widgetContainerBackground()}
      foregroundStyle={darkColor("label")}
    >
      {/* 第一行：车辆名称（自定义名优先）+ 右上角锁状态 */}
      <HStack spacing={6}>
        <Text font="title3" fontWeight="bold" lineLimit={1} minScaleFactor={0.5}>
          {model}
        </Text>
        <Spacer minLength={0} />
        <Image systemName={lockIcon} font={14} foregroundStyle={lockColor as any} />
      </HStack>
      {/* 副标题：剩余里程 + 油量/电量，如 500km/35L 或 500km/80% */}
      <HStack spacing={4}>
        <Image systemName={energyIcon(snapshot)} font={9} foregroundStyle={ACCENT} />
        <Text font="caption" foregroundStyle={darkColor("secondaryLabel")} lineLimit={1} minScaleFactor={0.8}>
          {`${rangeText}/${fuelText}`}
        </Text>
      </HStack>
      {/* 车辆图片（占据中间剩余空间） */}
      <Spacer minLength={0} />
      <CarView car={car} />
      {/* 右下角：更新时间 */}
      <HStack>
        <Spacer minLength={0} />
        <Text font={9} foregroundStyle={darkColor("secondaryLabel")}>{syncTimeText(snapshot)}</Text>
      </HStack>
    </VStack>
  )
}

// ---------- 中号 ----------

function MediumRow({ icon, label, value }: { icon: string; label: string; value: string }) {
  return (
    <HStack spacing={4} frame={{ maxWidth: Infinity, alignment: "leading" }}>
      <Image systemName={icon} font={9} foregroundStyle={ACCENT} frame={{ width: 13 }} />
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
      <Image systemName={icon} font={9} foregroundStyle={ACCENT} frame={{ width: 13 }} />
      <Spacer minLength={0} />
      <Text font={10} fontWeight="semibold" lineLimit={1} minScaleFactor={0.6} foregroundStyle={darkColor(tone ?? "label")}>{value}</Text>
    </HStack>
  )
}

// 状态胶囊：绿=正常 / 橙=异常
function StatusPill({ safe, text }: { safe: boolean; text: string }) {
  const color = safe ? "#30D158" : "#FF9F0A"
  const icon = safe ? "checkmark.shield.fill" : "exclamationmark.triangle.fill"
  return (
    <HStack spacing={3} padding={{ horizontal: 7, vertical: 3 }} background={`${color}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
      <Image systemName={icon} font={9} foregroundStyle={color as any} />
      <Text font={9} fontWeight="semibold" foregroundStyle={color as any} lineLimit={1}>{text}</Text>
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
  // 统一安全判断（锁车/门窗/天窗/愼盖/后备箱/胎压/告警/数据新鲜度）+ 刷新失败时不得显示 ALL GOOD
  const isAllGood = !WIDGET_REFRESH_FAILED && safetySummary(snapshot).safe
  const settings = loadSettings()
  const expand = height != null || stretch
  const h = expand ? { maxHeight: Infinity } : {}
  return (
    <VStack
      spacing={3}
      frame={height != null
        ? { maxWidth: Infinity, height, alignment: "topLeading" }
        : { maxWidth: Infinity, alignment: "topLeading" }}
    >
      {/* 头部：车型 + 车牌 + logo（整行） */}
      <HStack spacing={6} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <Text font="title3" fontWeight="bold" lineLimit={1} minScaleFactor={0.6}>
          {snapshot.identity.displayName}
        </Text>
        <Spacer minLength={0} />
        {settings.showPlate !== false && (snapshot.identity.plate || snapshot.identity.plateMasked) ? (
          <Text font={8} foregroundStyle={darkColor("secondaryLabel")} lineLimit={1} minScaleFactor={0.6}>{snapshot.identity.plate ?? snapshot.identity.plateMasked ?? ""}</Text>
        ) : null}
        <LogoView brand={snapshot.identity.brand} size={16} />
      </HStack>

      {/* 主体：左信息 + 右车图 */}
      <HStack spacing={12} frame={{ maxWidth: Infinity, alignment: "leading", ...h }}>
        {/* 左列：车况 + 胎压 + 定位 + 刷新时间 */}
        <VStack alignment="leading" spacing={6} frame={{ width: 138, alignment: "topLeading", ...h }}>
          {/* 第一行：总里程 | 油耗 */}
          <HStack spacing={8} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <StatCard icon="gauge.with.dots.needle.67percent" value={snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()}㎞` : "—"} />
            <StatCard icon="flame.fill" value={consumptionText(snapshot)} />
          </HStack>
          {/* 第二行：续航 | 油量/电量（按车型） */}
          <HStack spacing={8} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <StatCard icon="map" value={snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm}㎞` : "—㎞"} />
            <StatCard icon={energyIcon(snapshot)} value={energySecondaryText(snapshot)} />
          </HStack>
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
            <Text font={9} foregroundStyle={darkColor("secondaryLabel")} lineLimit={2} frame={{ maxWidth: Infinity, height: 22, alignment: "leading" }}>{privacy ? "位置已隐藏" : (snapshot.location?.address ?? "位置不可用")}</Text>
          </HStack>
          {/* 弹性空隙：可擑展时把最后一行压到底部 */}
          {expand ? <Spacer minLength={0} /> : null}
          {/* 第六行：刷新时间 + 锁车状态 */}
          <HStack spacing={3} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <Image systemName="clock.fill" font={9} foregroundStyle={darkColor("secondaryLabel")} />
            <Text font={9} foregroundStyle={darkColor("secondaryLabel")}>{syncTimeText(snapshot)}</Text>
            <Spacer minLength={0} />
            <LockBadge snapshot={snapshot} />
          </HStack>
        </VStack>

        {/* 右列：ALL GOOD 水印（右上，不压车图）+ 车辆图 + 状态胶囊 */}
        <ZStack frame={{ maxWidth: Infinity, ...h }} padding={{ leading: 5 }}>
          {isAllGood ? (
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
        <Image systemName={icon} font={9} foregroundStyle={ACCENT} />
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
  const color = info.driving ? "#0A84FF" : info.unknown ? "#8E8E93" : info.locked ? "#30D158" : "#FF453A"
  const icon = info.driving ? "car.fill" : info.locked ? "lock.shield.fill" : "xmark.shield.fill"
  return (
    <HStack spacing={3} padding={{ horizontal: 7, vertical: 3 }} background={`${color}1A` as any} clipShape={{ type: "capsule", style: "continuous" }}>
      <Image systemName={icon} font={9} foregroundStyle={color as any} />
      <Text font={9} fontWeight="semibold" foregroundStyle={color as any}>{info.text}</Text>
    </HStack>
  )
}

function LargeWidget({ snapshot, car, mapImage, privacy, infoHeight, wallpaper, wallpaperDim }: {
  snapshot: VehicleSnapshot
  car: UIImage | null
  mapImage: UIImage | null
  privacy: boolean
  // 与中号组件一致的车辆信息可用高度
  infoHeight: number
  // 图片壁纸：只铺在上半部分（与中号一模一样的可视区域）
  wallpaper?: UIImage | null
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
              <ZStack frame={{ width: proxy.size.width, height: proxy.size.height }} clipped>
                <Image
                  image={wallpaper}
                  resizable
                  scaleToFill
                  frame={{ width: proxy.size.width, height: proxy.size.height }}
                  allowsHitTesting={false}
                />
                <Rectangle
                  fill={`rgba(0,0,0,${wallpaperDim ?? 0.35})` as any}
                  frame={{ width: proxy.size.width, height: proxy.size.height }}
                />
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
        <GeometryReader>
          {(proxy) => (
            <ZStack frame={{ width: proxy.size.width, height: proxy.size.height }} clipped>
              <Image
                image={mapImage}
                resizable
                scaleToFill
                frame={{ width: proxy.size.width, height: proxy.size.height }}
              />
            </ZStack>
          )}
        </GeometryReader>
      ) : (
        <VStack
          alignment="center"
          spacing={4}
          frame={{ maxWidth: Infinity, maxHeight: Infinity }}
          background={darkColor(SUB_BG)}
        >
          <Image systemName={privacy ? "eye.slash.fill" : "map.fill"} font={22} foregroundStyle={darkColor("secondaryLabel")} />
          <Text font={9} foregroundStyle={darkColor("secondaryLabel")}>{privacy ? "地图已隐藏" : "位置不可用"}</Text>
        </VStack>
      )}
    </VStack>
  )
}

// 读取 App 在「停车位置」页/刷新时生成的地图快照（App Group 共享目录，组件可读）
// 校验：必须属于当前车辆 VIN、位置一致、生成时间未过期（防止切换车辆/退出登录后还显示上一辆车的停车地图）
function loadMapImage(snapshot: VehicleSnapshot): UIImage | null {
  try {
    const settings = loadSettings()
    const location = snapshot.location
    const vin = snapshot.vin?.trim().toUpperCase()
    if (!location || !vin) return null
    if ((settings.lastMapVin ?? "").toUpperCase() !== vin) return null
    if (settings.lastMapLocationLat == null || settings.lastMapLocationLng == null) return null
    if (Math.abs(settings.lastMapLocationLat - location.latitude) > 0.0004) return null
    if (Math.abs(settings.lastMapLocationLng - location.longitude) > 0.0004) return null
    const generated = settings.lastMapGeneratedAt ? Date.parse(settings.lastMapGeneratedAt) : NaN
    if (!Number.isFinite(generated) || Date.now() - generated > 24 * 60 * 60 * 1000) return null
    // 渲染版本不一致（如旧版 Carto 水印地图）不得使用，等下次刷新重建
    if (settings.lastMapVersion !== 5) return null
    const path = `${FileManager.appGroupDocumentsDirectory}/car-location-map-${scriptKeyNamespace()}-${vin}.png`
    return UIImage.fromFile(path)
  } catch {
    return null
  }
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
    let snapshot = loadWidgetSnapshot()
    const settings = loadSettings()
    const family = Widget.family
    const parameter = parseWidgetParameter(Widget.parameter)

    // 自定义壁纸：系统自带背景（透明/模糊）时不去覆盖，否则背景图会破坏透明效果
    const systemDrawnBackground =
      (Widget as any).isTransparentMode === true || (Widget as any).isBlurMode === true
    const wallpaperKind = systemDrawnBackground || family === "accessoryRectangular"
      ? "none"
      : resolveWallpaperKind(settings)
    const gradientLight = wallpaperKind === "color"
      ? isLightGradient(settings.wallpaperColorTop, settings.wallpaperColorBottom)
      : false
    const wallpaper = wallpaperKind === "photo"
      ? loadCustomWallpaper(family === "systemSmall" ? "small" : "wide")
      : null
    const gradient = wallpaperKind === "color"
      ? wallpaperGradient(settings.wallpaperColorTop, settings.wallpaperColorBottom)
      : null
    if (wallpaper) setBackground("photo")
    else if (gradient) setBackground("color", gradientLight, gradient)
    else setBackground("card")
    setForceDark(settings.alwaysDarkBackground === true)
    // 组件按设定间隔刷新一次：快照过旧时自动拉新数据（失败则沿用旧数据）
    if (loadRuntimeMode() === "connected") {
      snapshot = await refreshWidgetSnapshotIfStale(snapshot)
    }
    const privacy = resolvePrivacy(parameter, settings)

    // 小/中/大号都需要车辆图；优先用本地缓存（自定义图 > App Group 官方图），首次无缓存时再请求
    const needsCar = family === "systemSmall" || family === "systemMedium" || family === "systemLarge" || family === "systemExtraLarge"
    let car = needsCar ? loadCachedCarImage(snapshot) : null
    if (needsCar && !car) {
      car = await Promise.race([
        fetchOfficialCarImage(snapshot),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 6000)),
      ])
    }
    const mapImage = loadMapImage(snapshot)

    // 中/大号共用同一块信息区高度：按组件宽度推算中号的可用高度（约 0.4675 × 宽 - 上下内边距）
    const displaySize = Widget.displaySize
    const displayWidth = displaySize && displaySize.width > 0 ? displaySize.width : 338
    const infoHeight = Math.max(104, Math.round(displayWidth * 0.4675) - 20)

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
            wallpaperDim={settings.wallpaperDim ?? 0.35}
          />
        )
        break
      default:
        content = <SmallWidget snapshot={snapshot} car={car} />
    }

    // 自定义壁纸：小/中号铺满整个组件；大号只铺上半部分（在 LargeWidget 内部处理，与中号可视区域一致）
    if (wallpaper && family !== "systemLarge" && family !== "systemExtraLarge") {
      const dim = Math.min(0.85, Math.max(0, settings.wallpaperDim ?? 0.35))
      const baseContent = content
      content = (
        <GeometryReader>
          {(proxy) => {
            const width = proxy.size.width
            const height = proxy.size.height
            return (
              <ZStack frame={{ width, height }} clipped>
                <Image image={wallpaper} resizable scaleToFill frame={{ width, height }} clipped />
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
    Widget.present(content, {
      reloadPolicy: { policy: "after", date: new Date(Date.now() + intervalMinutes * 60 * 1000) },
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
          <Image systemName="car.side.fill" font={30} foregroundStyle={ACCENT} />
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
