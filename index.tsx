// BMW MINI Linker
// 作者: @厦门硬骨头
// 仅限个人学习使用，请勿用于商业用途。
import {
  Button,
  Gauge,
  HStack,
  Image,
  LazyVGrid,
  Link,
  List,
  Map,
  Marker,
  Navigation,
  NavigationLink,
  NavigationStack,
  Picker,
  ProgressView,
  ScrollView,
  Script,
  Section,
  Spacer,
  Text,
  VStack,
  Widget,
  ZStack,
  useEffect,
  useMemo,
  useObservable,
  useState,
} from "scripting"
import { ConnectionPage } from "./connection-page"
import { CustomizePage } from "./customize-page"
import { WidgetPreviewPage } from "./widget-preview-page"
import { syncSchedules } from "./holiday-sync"
import { holidayMode } from "./holiday-themes"
import { checkOfficialCarImage, loadCachedCarImage } from "./bmw-client"
import { CoffeeFooter } from "./coffee-card"
import { BrandLogo } from "./brand-logo"
import { refreshMapSnapshot } from "./map-snapshot"
import { connectionStatusLabel, isLoginRequired, refreshConnectedSnapshot } from "./refresh"
import { loadSession } from "./session-vault"
import type { KnownState, TireState, VehicleSnapshot } from "./domain"
import { CHANGELOG, CURRENT_VERSION, versionNewer, type VersionNote } from "./changelog"
import {
  batteryPercentOf,
  chargingLabel,
  consumptionDisplay,
  displayAddress,
  doorWindowStatus,
  formatRelativeTime,
  formatSyncTime,
  formatUpdatedTime,
  freshnessColor,
  freshnessLabel,
  fuelPercentOf,
  doorWindowDetails,
  knownStateLabel,
  lockInfo,
  primaryEnergyPercent,
  displaySafety,
  tireSummaryText,
} from "./formatters"
import {
  customCarImageConfig,
  getFreshness,
  loadRuntimeMode,
  loadSettings,
  loadSnapshot,
  refreshDemoSnapshot,
  saveSettings,
} from "./storage"

const PROJECT_NAME = "BMW MINI Linker"
const ACCENT = "#166DFF"
const CARD = "secondarySystemBackground"

// 首页自动刷新冷却：数据在 5 分钟内的不重复自动刷新（手动点刷新不受限制）
const AUTO_REFRESH_COOLDOWN_MS = 5 * 60_000

// 刷新失败的用户可见说明：登录过期 → 引导重新登录；否则优先显示宝马返回的原因
function describeRefreshFailure(error: unknown): { text: string; needsLogin: boolean } {
  const code = error instanceof Error ? error.message : String(error)
  if (code === "SESSION_EXPIRED" || code === "SESSION_MISSING") {
    return { text: "登录已过期，请重新登录后再刷新。", needsLogin: true }
  }
  if (code === "VEHICLE_NOT_FOUND") {
    return { text: "未找到当前选择的车辆，请到「设置 → 连接与会话管理」重新选择车辆。", needsLogin: false }
  }
  const serverMessage = (error as { serverMessage?: unknown } | null)?.serverMessage
  if (typeof serverMessage === "string" && serverMessage) {
    return { text: serverMessage, needsLogin: false }
  }
  return { text: "刷新失败，请稍后重试。", needsLogin: false }
}

// 车况展示按所选车辆品牌切换（BMW / MINI）
function vehicleBrand(snapshot: VehicleSnapshot): string {
  return snapshot.identity.brand?.toLowerCase() === "mini" ? "MINI" : "BMW"
}

// 数据来源说明：连接态网络数据 / 不可用占位 / 演示数据
function sourceLabel(snapshot: VehicleSnapshot): string {
  if (snapshot.source === "network") return `${vehicleBrand(snapshot)} 数据`
  if (snapshot.source === "unavailable") return "暂无数据"
  return "演示数据"
}

// 品牌车标已改为内置矢量绘制（见 brand-logo.tsx），不再依赖远程图片

declare const Dialog: any
declare const Safari: any

function StatusPill({ icon, title, color, spinning = false }: { icon: string; title: string; color: string; spinning?: boolean }) {
  return (
    <HStack
      spacing={5}
      padding={{ horizontal: 9, vertical: 5 }}
      background={`${color}18` as any}
      clipShape={{ type: "capsule", style: "continuous" }}
    >
      {spinning ? (
        <SpinningIcon systemName={icon} color={color} />
      ) : (
        <Image systemName={icon} font="caption" foregroundStyle={color as any} />
      )}
      <Text font="caption" fontWeight="semibold" foregroundStyle={color as any}>{title}</Text>
    </HStack>
  )
}

// 持续旋转的图标：配合 Animation.repeatForever 让刷新箭头动态转动
function SpinningIcon({ systemName, color }: { systemName: string; color: string }) {
  const deg = useObservable(0)
  useEffect(() => {
    deg.setValue(360)
  }, [])
  return (
    <Image
      systemName={systemName}
      font="caption"
      foregroundStyle={color as any}
      rotationEffect={deg.value}
      animation={{
        animation: Animation.linear(1).repeatForever(false),
        value: deg.value,
      }}
    />
  )
}

function MetricCard({
  icon,
  title,
  value,
  subtitle,
  tint = ACCENT,
}: {
  icon: string
  title: string
  value: string
  subtitle: string
  tint?: string
}) {
  return (
    <VStack
      alignment="leading"
      spacing={9}
      padding={14}
      frame={{ minHeight: 112, maxWidth: Infinity, alignment: "leading" }}
      background={CARD}
      clipShape={{ type: "rect", cornerRadius: 18, style: "continuous" }}
    >
      <HStack>
        <Image systemName={icon} font="body" foregroundStyle={tint as any} />
        <Spacer />
        <Text font="caption2" foregroundStyle="tertiaryLabel">{title}</Text>
      </HStack>
      <Text font="title2" fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.7}>
        {value}
      </Text>
      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>{subtitle}</Text>
    </VStack>
  )
}

function AccessRow({ icon, label, state }: { icon: string; label: string; state: KnownState }) {
  const ok = state === "closed"
  const unknown = state === "unknown"
  const color = unknown ? "#8E8E93" : ok ? "#30D158" : "#FF453A"
  return (
    <HStack spacing={10} padding={{ vertical: 7 }}>
      <Image systemName={icon} font="body" foregroundStyle={color as any} frame={{ width: 24 }} />
      <Text font="body" foregroundStyle="label">{label}</Text>
      <Spacer />
      <Text font="subheadline" fontWeight="medium" foregroundStyle={color as any}>
        {unknown ? "未知" : ok ? "已关闭" : "未关闭"}
      </Text>
    </HStack>
  )
}

// 紧凑卡片：用于车门/车窗左右并排展示（单行：左侧图标+名称，右侧状态）
function AccessCell({ icon, label, state }: { icon: string; label: string; state: KnownState }) {
  const ok = state === "closed"
  const unknown = state === "unknown"
  const color = unknown ? "#8E8E93" : ok ? "#30D158" : "#FF453A"
  const text = unknown ? "状态未知" : ok ? "已关闭" : "未关闭"
  return (
    <HStack
      spacing={6}
      padding={10}
      frame={{ maxWidth: Infinity }}
      background={CARD}
      clipShape={{ type: "rect", cornerRadius: 12 }}
    >
      <Image systemName={icon} font="body" foregroundStyle={color as any} />
      <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1}>{label}</Text>
      <Spacer />
      <Text font="subheadline" fontWeight="semibold" foregroundStyle={color as any} lineLimit={1}>{text}</Text>
    </HStack>
  )
}

function TireCard({ tirePosition, tire }: { tirePosition: string; tire?: TireState }) {
  const warning = tire?.status === "warning"
  const color = !tire || tire.status === "unknown" ? "#8E8E93" : warning ? "#FF9F0A" : "#30D158"
  return (
    <VStack
      alignment="leading"
      spacing={5}
      padding={11}
      frame={{ maxWidth: Infinity, alignment: "leading" }}
      background="tertiarySystemBackground"
      clipShape={{ type: "rect", cornerRadius: 13 }}
    >
      <Text font="caption2" foregroundStyle="secondaryLabel">{tirePosition}</Text>
      <Text font="headline" fontWeight="semibold" foregroundStyle={color as any}>
        {tire?.pressureBar != null ? `${tire.pressureBar.toFixed(1)} bar` : "—"}
      </Text>
      <Text font="caption2" foregroundStyle="tertiaryLabel">
        {warning
          ? (tire?.targetBar != null ? `建议 ${tire.targetBar.toFixed(1)} bar` : "胎压异常，请检查")
          : !tire || tire.status === "unknown" ? "状态未知" : "正常"}
      </Text>
    </VStack>
  )
}

// 能源量标签：燃油/轻混→油量；纯电→电量；混动→油量及电量
function fuelElectricityLabel(snapshot: VehicleSnapshot): string {
  if (snapshot.energy.type === "electric") return "电量"
  if (snapshot.energy.type === "hybrid") return "油量及电量"
  return "油量"
}

// 有些燃油车只返回剩余升数，不能据此推断百分比。真实的 0 L 仍要显示。
function remainingFuelText(snapshot: VehicleSnapshot): string | undefined {
  const { type, remainingLiters } = snapshot.energy
  if (type === "electric" || remainingLiters == null || !Number.isFinite(remainingLiters) || remainingLiters < 0) return
  return `${Math.round(remainingLiters * 10) / 10} L`
}

// 能源量数值：按类型输出油量/电量（混动同时输出两者）；油量与电量独立，不相互兑底
function fuelElectricityValue(snapshot: VehicleSnapshot): string {
  const fuel = snapshot.energy.type === "electric" ? undefined : fuelPercentOf(snapshot)
  const battery = snapshot.energy.type === "fuel" ? undefined : batteryPercentOf(snapshot)
  const oil = fuel != null ? `${Math.round(fuel)}%` : remainingFuelText(snapshot)
  const fuelText = oil != null ? `油量 ${oil}` : null
  const batteryText = battery != null ? `电量 ${Math.round(battery)}%` : null
  const parts = [energyTypeLabel(snapshot), fuelText, batteryText].filter((value): value is string => Boolean(value))
  if (parts.length === 1) parts.push("暂无数据")
  return parts.join(" · ")
}

function energyTypeLabel(snapshot: VehicleSnapshot): string {
  switch (snapshot.energy.type) {
    case "electric": return "纯电车"
    case "hybrid": return "混动车"
    case "fuel": return snapshot.energy.mildHybrid ? "燃油车（48V 轻混）" : "燃油车"
    default: return "车辆能源"
  }
}

function EnergyHero({ snapshot }: { snapshot: VehicleSnapshot }) {
  // 百分比缺失时直接显示升数或占位，不创建会显示空油箱的 Gauge。
  const level = primaryEnergyPercent(snapshot)
  const liters = remainingFuelText(snapshot)
  const range = snapshot.energy.rangeKm
  const electric = snapshot.energy.type === "electric"
  // 能耗按设置选择类别展示（上次行程 / 本月平均）；实际数据取自哪个周期，标题就显示哪个
  const consumptionMode = loadSettings().fuelConsumptionMode ?? "lastTrip"
  const consumption = consumptionDisplay(snapshot, consumptionMode)
  const consumptionLabel = consumption?.label ?? ""
  const consumptionText = consumption?.text
  // 车图优先用本地缓存（自定义图 > App Group 官方图），无缓存时再请求官方图（按 VIN）
  const carImageKey = `${customCarImageConfig(snapshot.vin).updatedAt}:${snapshot.vin ?? ""}`
  const [carImage, setCarImage] = useState<UIImage | null>(() => loadCachedCarImage(snapshot))
  useEffect(() => {
    let cancelled = false
    const cached = loadCachedCarImage(snapshot)
    if (cached) {
      setCarImage(cached)
    } else {
      setCarImage(null)
      checkOfficialCarImage(snapshot)
        .then(result => {
          if (cancelled) return
          if (result.image) setCarImage(loadCachedCarImage(snapshot) ?? result.image)
          if (result.saved) Widget.reloadAll()
        })
        .catch(() => {})
    }
    return () => { cancelled = true }
  // 同一辆车首次下载失败，刷新车况获得新快照后也应重新检查。
  }, [snapshot, carImageKey])
  return (
    <HStack
      spacing={12}
      padding={16}
      background={{ light: "#EAF2FF", dark: "#10233F" } as any}
      clipShape={{ type: "rect", cornerRadius: 24, style: "continuous" }}
      frame={{ maxWidth: Infinity, alignment: "leading" }}
    >
      {level != null && Number.isFinite(level) && level >= 0 && level <= 100 ? (
        <Gauge
          value={level}
          min={0}
          max={100}
          gaugeStyle="accessoryCircularCapacity"
          tint={ACCENT}
          label={<Image systemName={electric ? "bolt.fill" : "fuelpump.fill"} />}
          currentValueLabel={<Text font="headline" fontWeight="bold">{`${Math.round(level)}%`}</Text>}
          frame={{ width: 76, height: 76 }}
        />
      ) : (
        <VStack spacing={4} frame={{ width: 76, height: 76 }} foregroundStyle={ACCENT}
          accessibilityLabel={liters ? `剩余油量 ${liters}` : `${fuelElectricityLabel(snapshot)}暂无数据`}>
          <Image systemName={electric ? "bolt.fill" : "fuelpump.fill"} font={19} />
          <Text font={21} fontWeight="bold" lineLimit={1} minScaleFactor={0.7} monospacedDigit>{liters ?? "—"}</Text>
        </VStack>
      )}
      <VStack alignment="leading" spacing={2} layoutPriority={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
        <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>
          预计剩余续航
        </Text>
        {/* 数字与单位分开：空间不够时只缩小数字，不再出现 “49…” 截断 */}
        <HStack spacing={4} alignment="firstTextBaseline" frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <Text font={32} fontWeight="bold" foregroundStyle="label" lineLimit={1} minScaleFactor={0.45} monospacedDigit>
            {range != null ? `${range}` : "—"}
          </Text>
          <Text font="subheadline" fontWeight="semibold" foregroundStyle="secondaryLabel" lineLimit={1}>
            km
          </Text>
        </HStack>
        {consumptionText != null ? (
          <VStack alignment="leading" spacing={0} frame={{ maxWidth: Infinity, alignment: "leading" }}>
            <Text font="caption2" foregroundStyle="tertiaryLabel" lineLimit={1}>
              {consumptionLabel}
            </Text>
            <HStack spacing={4} alignment="firstTextBaseline" frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <Image systemName={electric ? "bolt.car.fill" : "fuelpump.fill"} font="caption2" foregroundStyle={ACCENT} />
              <Text font="caption2" foregroundStyle="secondaryLabel" lineLimit={2} minScaleFactor={0.7}>
                {consumptionText}
              </Text>
            </HStack>
          </VStack>
        ) : null}
      </VStack>
      {carImage ? (
        <Image
          image={carImage}
          resizable
          scaleToFit
          frame={{ width: 82, height: 56 }}
        />
      ) : null}
    </HStack>
  )
}

function VehicleHeader({ snapshot, refreshing = false, refreshResult = null }: {
  snapshot: VehicleSnapshot
  refreshing?: boolean
  refreshResult?: "success" | "failure" | null
}) {
  // 刷新时间：按 App 习惯展示（刚刚更新 / N 分钟前更新 / N 小时前更新 / 日期时间），基于最近一次刷新时间 fetchedAt
  const fetchedMs = Date.parse(snapshot.fetchedAt)
  const fetchedAgeMinutes = Number.isFinite(fetchedMs) ? Math.max(0, (Date.now() - fetchedMs) / 60000) : Number.POSITIVE_INFINITY
  const refreshFresh = fetchedAgeMinutes <= (loadSettings().freshnessMinutes ?? 15)
  let pillIcon: string
  let pillTitle: string
  let pillColor: string
  let pillSpinning = false
  if (refreshing) {
    pillIcon = "arrow.clockwise"
    pillTitle = "正在获取车况"
    pillColor = "#30D158"
    pillSpinning = true
  } else if (refreshResult === "success") {
    pillIcon = "checkmark.circle.fill"
    pillTitle = "已更新"
    pillColor = "#30D158"
  } else if (refreshResult === "failure") {
    pillIcon = "exclamationmark.triangle.fill"
    pillTitle = "刷新失败"
    pillColor = "#FF453A"
  } else {
    pillIcon = refreshFresh ? "checkmark.circle.fill" : "clock.fill"
    pillTitle = formatUpdatedTime(snapshot.fetchedAt)
    pillColor = refreshFresh ? "#30D158" : "#8E8E93"
  }
  const brand = snapshot.identity.brand?.toLowerCase() === "mini" ? "MINI" : "BMW"
  return (
    <VStack alignment="leading" spacing={14}>
      <HStack alignment="top">
        <VStack alignment="leading" spacing={3}>
          <Text font="largeTitle" fontWeight="bold" lineLimit={1} minScaleFactor={0.7}>
            {snapshot.identity.displayName}
          </Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel">
            {[snapshot.identity.model, loadSettings().showPlate !== false ? (snapshot.identity.plate ?? snapshot.identity.plateMasked) : null].filter(Boolean).join(" · ")}
          </Text>
        </VStack>
        <Spacer />
        <BrandLogo brand={snapshot.identity.brand} size={40} onDark={Device.colorScheme === "dark"} />
      </HStack>
      <HStack spacing={8}>
        <StatusPill icon={pillIcon} title={pillTitle} color={pillColor} spinning={pillSpinning} />
        <Text font="caption" foregroundStyle="tertiaryLabel">{sourceLabel(snapshot)}</Text>
      </HStack>
      <Text font="caption" foregroundStyle="tertiaryLabel">
        车辆上报 {formatSyncTime(snapshot.vehicleObservedAt).replace(/更新$/, "") || "未知"}
      </Text>
    </VStack>
  )
}

function StatusDetailsPage({ showClose = false }: { showClose?: boolean }) {
  const dismiss = Navigation.useDismiss()
  const [snapshot, setSnapshot] = useState(() => loadSnapshot())
  const [refreshing, setRefreshing] = useState(false)
  const [refreshFailure, setRefreshFailure] = useState<{ text: string; needsLogin: boolean } | null>(null)
  const safety = displaySafety(snapshot, loadSettings().refreshIntervalMinutes ?? 30, !!refreshFailure)
  const { doors, windows } = doorWindowDetails(snapshot)
  const { parts: doorStates, showRear: rearDoorVisible } = doors
  const { parts: windowStates, showRear: rearWindowVisible } = windows
  // 下拉刷新：从宝马服务重新拉取该车快照（失败沿用当前数据，并把原因告知用户）
  const refreshStatus = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const next = await refreshConnectedSnapshot()
      setSnapshot(next)
      setRefreshFailure(null)
      Widget.reloadAll()
    } catch (error) {
      setRefreshFailure(describeRefreshFailure(error))
    } finally {
      setRefreshing(false)
    }
  }
  return (
    <List
      navigationTitle="车辆状态"
      navigationBarTitleDisplayMode="inline"
      refreshable={refreshStatus}
      toolbar={showClose ? {
        topBarLeading: [
          <Button
            title="关闭"
            systemImage="xmark.circle.fill"
            action={dismiss}
            fontWeight="semibold"
            foregroundStyle={ACCENT}
            accessibilityLabel="关闭 BMW Companion"
          />,
        ],
      } : undefined}
    >
      {refreshFailure ? (
        <Section>
          <HStack spacing={10}>
            <Image systemName="exclamationmark.triangle.fill" foregroundStyle="#FF9F0A" />
            <VStack alignment="leading" spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <Text font="subheadline">{refreshFailure.text}</Text>
              {refreshFailure.needsLogin ? (
                <Text font="caption" foregroundStyle="secondaryLabel">请在「设置 → 连接 BMW」重新登录</Text>
              ) : null}
            </VStack>
          </HStack>
        </Section>
      ) : null}
      <Section
        header={<Text font="headline">安全状态</Text>}
      >
        <HStack spacing={10}>
          <Image
            systemName={safety.safe ? "checkmark.shield.fill" : "exclamationmark.shield.fill"}
            foregroundStyle={(safety.safe ? "#30D158" : "#FF9F0A") as any}
          />
          <Text font="headline" lineLimit={1} minScaleFactor={0.7}>{safety.text}</Text>
          <Spacer />
          <Text foregroundStyle="secondaryLabel">{lockInfo(snapshot).text}</Text>
        </HStack>
      </Section>
      <Section header={<Text font="headline">车门</Text>}>
        {doorStates ? (
          <>
            <HStack spacing={8}>
              <AccessCell icon="car.top.door.front.left.open" label={rearDoorVisible ? "左前" : "左门"} state={doorStates.leftFront} />
              <AccessCell icon="car.top.door.front.right.open" label={rearDoorVisible ? "右前" : "右门"} state={doorStates.rightFront} />
            </HStack>
            {rearDoorVisible ? (
              <HStack spacing={8} padding={{ top: 8 }}>
                <AccessCell icon="car.top.door.rear.left.open" label="左后" state={doorStates.leftRear} />
                <AccessCell icon="car.top.door.rear.right.open" label="右后" state={doorStates.rightRear} />
              </HStack>
            ) : null}
          </>
        ) : doors.state !== "unknown" ? (
          <AccessRow icon="car.top.door.front.left.open" label="车门" state={doors.state} />
        ) : (
          <Text font="caption" foregroundStyle="secondaryLabel">未收到车门分项数据。</Text>
        )}
        {doors.parts && doors.summaryOnlyOpen ? (
          <Text font="caption" foregroundStyle="#FF9F0A">车辆上报有车门未关闭，具体位置未确认。</Text>
        ) : null}
      </Section>
      <Section header={<Text font="headline">车窗</Text>}>
        {windowStates ? (
          <>
            <HStack spacing={8}>
              <AccessCell icon="car.window.left" label={rearWindowVisible ? "左前" : "左窗"} state={windowStates.leftFront} />
              <AccessCell icon="car.window.right" label={rearWindowVisible ? "右前" : "右窗"} state={windowStates.rightFront} />
            </HStack>
            {rearWindowVisible ? (
              <HStack spacing={8} padding={{ top: 8 }}>
                <AccessCell icon="car.window.left" label="左后" state={windowStates.leftRear} />
                <AccessCell icon="car.window.right" label="右后" state={windowStates.rightRear} />
              </HStack>
            ) : null}
          </>
        ) : windows.state !== "unknown" ? (
          <AccessRow icon="car.window.left" label="车窗" state={windows.state} />
        ) : (
          <Text font="caption" foregroundStyle="secondaryLabel">未收到车窗分项数据。</Text>
        )}
        {windows.parts && windows.summaryOnlyOpen ? (
          <Text font="caption" foregroundStyle="#FF9F0A">车辆上报有车窗未关闭，具体位置未确认。</Text>
        ) : null}
      </Section>
      <Section header={<Text font="headline">天窗与开闭件</Text>}>
        {snapshot.access.roof !== "unknown" ? <AccessRow icon="rectangle.split.3x1" label="天窗" state={snapshot.access.roof} /> : null}
        {snapshot.access.hood !== "unknown" ? <AccessRow icon="car.side.front.open" label="引擎盖" state={snapshot.access.hood} /> : null}
        {snapshot.access.trunk !== "unknown" ? <AccessRow icon="car.side.rear.open" label="后备箱" state={snapshot.access.trunk} /> : null}
        {snapshot.access.roof === "unknown" && snapshot.access.hood === "unknown" && snapshot.access.trunk === "unknown" ? (
          <Text font="caption" foregroundStyle="secondaryLabel">该车辆未提供相关状态数据。</Text>
        ) : null}
      </Section>
      <Section header={<Text font="headline">能源与里程</Text>}>
        <HStack spacing={10} padding={{ vertical: 7 }}>
          <Image systemName={snapshot.energy.type === "electric" ? "bolt.fill" : "fuelpump.fill"} font="body" foregroundStyle={ACCENT} frame={{ width: 24 }} />
          <Text>{fuelElectricityLabel(snapshot)}</Text>
          <Spacer />
          <Text font="caption" foregroundStyle="secondaryLabel">{fuelElectricityValue(snapshot)}</Text>
        </HStack>
        <HStack spacing={10} padding={{ vertical: 7 }}>
          <Image systemName="arrow.right.circle" font="body" foregroundStyle={ACCENT} frame={{ width: 24 }} />
          <Text>剩余续航</Text>
          <Spacer />
          <Text font="caption" foregroundStyle="secondaryLabel">{snapshot.energy.rangeKm != null ? `${snapshot.energy.rangeKm} km` : "—"}</Text>
        </HStack>
        <HStack spacing={10} padding={{ vertical: 7 }}>
          <Image systemName="gauge.with.dots.needle.67percent" font="body" foregroundStyle={ACCENT} frame={{ width: 24 }} />
          <Text>总里程</Text>
          <Spacer />
          <Text font="caption" foregroundStyle="secondaryLabel">{snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()} km` : "—"}</Text>
        </HStack>
        {snapshot.charging ? (
          <HStack spacing={10} padding={{ vertical: 7 }}>
            <Image systemName="bolt.circle" font="body" foregroundStyle={ACCENT} frame={{ width: 24 }} />
            <Text>充电状态</Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">{chargingLabel(snapshot.charging.state)}</Text>
          </HStack>
        ) : null}
        {snapshot.charging && snapshot.charging.targetPercent != null ? (
          <HStack spacing={10} padding={{ vertical: 7 }}>
            <Image systemName="target" font="body" foregroundStyle={ACCENT} frame={{ width: 24 }} />
            <Text>充电目标</Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">{snapshot.charging.targetPercent}%</Text>
          </HStack>
        ) : null}
      </Section>
    </List>
  )
}

function TireDetailsPage() {
  const snapshot = loadSnapshot()
  return (
    <ScrollView navigationTitle="轮胎状态" navigationBarTitleDisplayMode="inline">
      <VStack spacing={16} padding={16}>
        <VStack alignment="leading" spacing={5} frame={{ maxWidth: Infinity, alignment: "leading" }}>
          <Text font="title2" fontWeight="bold">四轮胎压</Text>
          <Text font="subheadline" foregroundStyle="secondaryLabel">{snapshot.source === "network" ? "数据来自车辆最近一次同步。" : snapshot.source === "unavailable" ? "暂无可用车况数据。" : "当前为演示数据。"}</Text>
        </VStack>
        <LazyVGrid
          columns={[
            { size: { type: "flexible" }, spacing: 10 },
            { size: { type: "flexible" }, spacing: 10 },
          ]}
          spacing={10}
        >
          {snapshot.tires ? (
            <>
              <TireCard tirePosition="左前" tire={snapshot.tires.frontLeft} />
              <TireCard tirePosition="右前" tire={snapshot.tires.frontRight} />
              <TireCard tirePosition="左后" tire={snapshot.tires.rearLeft} />
              <TireCard tirePosition="右后" tire={snapshot.tires.rearRight} />
            </>
          ) : (
            <VStack
              alignment="center"
              spacing={6}
              padding={24}
              frame={{ maxWidth: Infinity, alignment: "center" }}
              background={CARD}
              clipShape={{ type: "rect", cornerRadius: 16 }}
            >
              <Image systemName="tirepressure" font={30} foregroundStyle="secondaryLabel" />
              <Text font="subheadline" foregroundStyle="secondaryLabel">该车辆未提供胎压数据。</Text>
            </VStack>
          )}
        </LazyVGrid>
      </VStack>
    </ScrollView>
  )
}

function LocationPage({ showClose = false }: { showClose?: boolean }) {
  const dismiss = Navigation.useDismiss()
  const snapshot = loadSnapshot()
  const settings = loadSettings()
  const location = snapshot.location
  const privacy = settings.privacyMode

  const updateWidgetMap = async () => {
    if (!location || privacy) return
    const ok = await refreshMapSnapshot(location.latitude, location.longitude, snapshot.identity.displayName, snapshot.vin)
    void Dialog?.alert?.({
      title: ok ? "已更新" : "更新失败",
      message: ok ? "已请求刷新大号组件，显示时间由系统安排。" : "暂时无法加载地图，请检查网络后重试。",
      buttonLabel: "好",
    })
  }

  if (!location) {
    return (
      <VStack navigationTitle="停车位置" spacing={12} padding={24}>
        <Image systemName="location.slash.fill" font={42} foregroundStyle="secondaryLabel" />
        <Text font="headline">位置不可用</Text>
      </VStack>
    )
  }
  const mapURL = `https://maps.apple.com/?ll=${location.latitude},${location.longitude}&q=${encodeURIComponent(snapshot.identity.displayName)}`
  return (
    <ScrollView
      navigationTitle="停车位置"
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarLeading: showClose ? [
          <Button
            title="关闭"
            systemImage="xmark.circle.fill"
            action={dismiss}
            fontWeight="semibold"
            foregroundStyle={ACCENT}
            accessibilityLabel="关闭 BMW Companion"
          />,
        ] : undefined,
        topBarTrailing: privacy ? [] : [
          <Button
            title="更新组件地图"
            systemImage="arrow.triangle.2.circlepath"
            action={() => void updateWidgetMap()}
            fontWeight="semibold"
            foregroundStyle={ACCENT}
          />,
        ],
      }}
    >
      <VStack spacing={14} padding={16}>
        {privacy ? (
          <VStack
            spacing={10}
            frame={{ maxWidth: Infinity, height: 270 }}
            background={CARD}
            clipShape={{ type: "rect", cornerRadius: 20 }}
          >
            <Image systemName="eye.slash.fill" font={38} foregroundStyle="secondaryLabel" />
            <Text font="headline">隐私模式已隐藏地图</Text>
          </VStack>
        ) : (
          <Map
            initialCameraPosition={MapCameraPosition.region({
              center: { latitude: location.latitude, longitude: location.longitude },
              span: { latitudeDelta: 0.002, longitudeDelta: 0.002 },
            })}
            mapStyle={{ style: "standard", showsTraffic: true }}
            frame={{ maxWidth: Infinity, height: 270 }}
            clipShape={{ type: "rect", cornerRadius: 20 }}
          >
            <Marker
              title={snapshot.identity.displayName}
              coordinate={{ latitude: location.latitude, longitude: location.longitude }}
              systemImage="car.fill"
              tint={ACCENT}
            />
          </Map>
        )}
        <VStack
          alignment="leading"
          spacing={8}
          padding={16}
          frame={{ maxWidth: Infinity, alignment: "leading" }}
          background={CARD}
          clipShape={{ type: "rect", cornerRadius: 18 }}
        >
          <Text font="headline">{displayAddress(snapshot, privacy)}</Text>
          <Text font="caption" foregroundStyle="secondaryLabel">
            {`车辆上报于 ${formatRelativeTime(location.observedAt)}`}
          </Text>
          {!privacy ? (
            <Button title="在 Apple 地图中打开" systemImage="map.fill" action={() => Safari?.openURL?.(mapURL)} />
          ) : null}
        </VStack>
      </VStack>
    </ScrollView>
  )
}


function SettingsPage() {
  const settings0 = loadSettings()
  const [connectionLabel, setConnectionLabel] = useState(() => connectionStatusLabel())
  const holidayPreview = useMemo(() => <WidgetPreviewPage holiday />, [])
  // 组件刷新间隔（分钟）：快照超过该时长未更新时，组件渲染时自动拉新
  const [refreshMinutes, setRefreshMinutes] = useState(settings0.refreshIntervalMinutes ?? 30)
  const persistRefreshMinutes = (value: number) => {
    setRefreshMinutes(value)
    saveSettings({ ...loadSettings(), refreshIntervalMinutes: value })
    Widget.reloadAll()
  }
  // 油耗显示：选择显示的类别（上次行程 / 本月平均）
  const [fuelConsumptionMode, setFuelConsumptionMode] = useState<"lastTrip" | "monthly">(settings0.fuelConsumptionMode ?? "lastTrip")
  const persistFuelConsumptionMode = (value: "lastTrip" | "monthly") => {
    setFuelConsumptionMode(value)
    saveSettings({ ...loadSettings(), fuelConsumptionMode: value })
    Widget.reloadAll()
  }

  const customizeDestination = useMemo(() => <CustomizePage />, [])
  const connectionDestination = useMemo(() => <ConnectionPage />, [])

  // 点击「关于 → 版本」弹出更新日志
  const [showChangelog, setShowChangelog] = useState(false)
  return (
    <List
      navigationTitle="设置"
      onAppear={() => setConnectionLabel(connectionStatusLabel())}
      navigationBarTitleDisplayMode="inline"
      sheet={{
        isPresented: showChangelog,
        onChanged: setShowChangelog,
        content: <UpdateSheet notes={CHANGELOG} />,
      }}
    >
      <Section
        header={<Text font="headline">BMW 账号</Text>}
      >
        <NavigationLink destination={connectionDestination}>
          <HStack>
            <Image systemName="car.badge.key.fill" foregroundStyle={ACCENT} />
            <Text>连接与会话管理</Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">{connectionLabel}</Text>
          </HStack>
        </NavigationLink>
      </Section>
      <Section header={<Text font="headline">外观</Text>}>
        <NavigationLink destination={customizeDestination}>
          <HStack>
            <Image systemName="paintpalette.fill" foregroundStyle={ACCENT} />
            <Text>自定义外观</Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">主题 / 配色 / 车辆</Text>
          </HStack>
        </NavigationLink>
        <NavigationLink destination={holidayPreview}>
          <HStack>
            <Image systemName="sparkles" foregroundStyle={ACCENT} />
            <Text>节日主题预览</Text>
          </HStack>
        </NavigationLink>
      </Section>
      <Section
        header={<Text font="headline">刷新间隔</Text>}
        footer={<Text font="caption">组件超过该时长未更新数据时，会在系统刷新时自动拉取最新车况。数值越小越及时，但会更频繁请求宝马服务。</Text>}
      >
        <Picker
          value={String(refreshMinutes)}
          onChanged={(value: string) => persistRefreshMinutes(Number(value))}
          pickerStyle="menu"
          title="刷新间隔"
          systemImage="arrow.clockwise"
        >
          <Text tag="15">15 分钟</Text>
          <Text tag="30">30 分钟</Text>
          <Text tag="60">60 分钟</Text>
          <Text tag="120">2 小时</Text>
        </Picker>
      </Section>
      <Section
        header={<Text font="headline">油耗显示</Text>}
        footer={<Text font="caption">选择车况页与组件中显示能耗的类别。</Text>}
      >
        <Picker
          value={fuelConsumptionMode}
          onChanged={(value: string) => persistFuelConsumptionMode(value as "lastTrip" | "monthly")}
          pickerStyle="menu"
          title="油耗显示"
          systemImage="flame.fill"
        >
          <Text tag="lastTrip">上次行程</Text>
          <Text tag="monthly">本月平均</Text>
        </Picker>
      </Section>
      <Section
        header={<Text font="headline">关于</Text>}
        footer={
          <VStack alignment="leading" spacing={3}>
            <Text font="caption" foregroundStyle="secondaryLabel">点击版本号可查看更新日志</Text>
            <Text font="caption" foregroundStyle="secondaryLabel">本插件完全免费，如果遇到任何售卖请及时投诉。</Text>
            <Text font="caption" foregroundStyle="secondaryLabel">本工具仅供个人学习使用</Text>
            <Text font="caption" foregroundStyle="secondaryLabel">请勿用于商业用途</Text>
          </VStack>
        }
      >
        <HStack>
          <Text>版本</Text>
          <Spacer />
          <Button
            title={CURRENT_VERSION}
            action={() => setShowChangelog(true)}
            foregroundStyle="secondaryLabel"
          />
        </HStack>
        <HStack>
          <Text>作者</Text>
          <Spacer />
          <Text foregroundStyle="secondaryLabel">@厦门硬骨头</Text>
        </HStack>
        <Link url="https://qun.qq.com/universal-share/share?ac=1&authKey=CKOUbxyi8UYm3oz8sboNeezGyBAkKpYn5ihduL3MqPz%2F8jdz9iEIji02uv5fcsgP&busi_data=eyJncm91cENvZGUiOiI4MTI0MzMyOSIsInRva2VuIjoiNjlmWWZlTGJ6UnR3NHZReUNPZExjSUp2WXZPWkpaeWZEVEdTR1FsS3dLQVkxbk92bU1MVFdFYmFHU2c2TkczbiIsInVpbiI6IjQ5MzIxNDg3MiJ9&data=9bDeOii4T7L0nrjay-6OAnsSeus0sY63xcxLurytdiwqa3oDhSi5zR6v5vkqYUVEqFfQ9c4RZVhT8IfGwZbzNA&svctype=4&tempid=h5_group_info">
          <HStack>
            <Text>点我进群</Text>
            <Spacer />
            <Text foregroundStyle="secondaryLabel">QQ群：81243329</Text>
            <Image systemName="arrow.up.right" font={12} foregroundStyle="secondaryLabel" />
          </HStack>
        </Link>
      </Section>
    </List>
  )
}

function LocationMapCard({ snapshot, location }: { snapshot: VehicleSnapshot; location: NonNullable<VehicleSnapshot["location"]> }) {
  const center = {
    latitude: location.latitude,
    longitude: location.longitude,
  }
  const camera = useObservable<MapCameraPosition>(
    MapCameraPosition.region({
      center,
      span: { latitudeDelta: 0.002, longitudeDelta: 0.002 },
    }),
  )
  // 车辆位置变化后重新居中视角，避免首次刷新地图还停在旧位置
  useEffect(() => {
    camera.setValue(
      MapCameraPosition.region({
        center,
        span: { latitudeDelta: 0.002, longitudeDelta: 0.002 },
      }),
    )
  }, [location.latitude, location.longitude])
  const bounds = MapCameraBounds.centerCoordinateBounds(
    { center, span: { latitudeDelta: 0.001, longitudeDelta: 0.001 } },
    { minimumDistance: 200, maximumDistance: 250 },
  )
  // 单击地图 → 在系统地图 App 中打开车辆位置（ll 定位到原坐标，q 只显示车辆名称）
  const openInMaps = () => {
    const { latitude, longitude } = location
    const name = encodeURIComponent(snapshot.identity.displayName)
    void Safari.openURL(`maps://?ll=${latitude},${longitude}&q=${name}&z=16`)
  }
  return (
    <VStack alignment="leading" spacing={8}>
      <Text font="title3" fontWeight="bold">车辆位置</Text>
      <ZStack
        frame={{ maxWidth: Infinity, height: 220 }}
        clipShape={{ type: "rect", cornerRadius: 20 }}
        contentShape={{ type: "rect", cornerRadii: { topLeading: 20, bottomLeading: 20, bottomTrailing: 20, topTrailing: 20 } }}
        onTapGesture={openInMaps}
        accessibilityLabel="在系统地图中打开车辆位置"
      >
        <Map
          cameraPosition={camera}
          cameraBounds={bounds}
          allowsHitTesting={false}
          mapStyle={{ style: "standard", showsTraffic: false }}
          frame={{ maxWidth: Infinity }}
        >
          <Marker
            title={snapshot.identity.displayName}
            coordinate={center}
            systemImage="car.fill"
            tint={ACCENT}
          />
        </Map>
      </ZStack>
      <Text font="caption" foregroundStyle="secondaryLabel">
        {displayAddress(snapshot, false)} · 最近同步 {formatSyncTime(location.observedAt ?? snapshot.vehicleObservedAt)}
      </Text>
    </VStack>
  )
}

function DashboardPage() {
  const dismiss = Navigation.useDismiss()
  const [snapshot, setSnapshot] = useState(() => loadSnapshot())
  const [refreshing, setRefreshing] = useState(false)
  const [refreshResult, setRefreshResult] = useState<"success" | "failure" | null>(null)
  const [refreshFailure, setRefreshFailure] = useState<{ text: string; needsLogin: boolean } | null>(null)
  const freshness = getFreshness(snapshot)
  const accessDetails = doorWindowDetails(snapshot)
  const safety = displaySafety(snapshot, loadSettings().refreshIntervalMinutes ?? 30, !!refreshFailure)
  const brand = vehicleBrand(snapshot)
  const detailsDestination = useMemo(() => <StatusDetailsPage />, [])
  const connectionDestination = useMemo(() => <ConnectionPage />, [])
  const tireDestination = useMemo(() => <TireDetailsPage />, [])
  const settingsDestination = useMemo(() => <SettingsPage />, [])
  const customizeDestination = useMemo(() => <CustomizePage />, [])

  // 从设置/连接页返回时（登录成功或切换车辆后），自动重载最新快照
  const reloadFromStorage = () => {
    const next = loadSnapshot()
    setSnapshot(next)
    // 切换车辆/重新登录后清除上一辆车遗留的刷新失败提示与刷新结果
    const expired = isLoginRequired()
    setRefreshFailure(expired ? { text: "登录已过期，请重新登录后再刷新。", needsLogin: true } : null)
    setRefreshResult(expired ? "failure" : null)
  }

  const refresh = async () => {
    if (refreshing) return
    const session = loadSession()
    if (!session || isLoginRequired()) {
      // 连接模式（曾登录）但会话丢失：提示重新登录，不冒充刷新成功；仅演示模式才刷新演示数据
      if (loadRuntimeMode() === "connected") {
        setRefreshResult("failure")
        setRefreshFailure({ text: "登录已过期，请重新登录后再刷新。", needsLogin: true })
        return
      }
      const next = refreshDemoSnapshot()
      setSnapshot(next)
      setRefreshResult("success")
      Widget.reloadAll()
      return
    }
    setRefreshing(true)
    try {
      const next = await refreshConnectedSnapshot()
      setSnapshot(next)
      setRefreshResult("success")
      setRefreshFailure(null)
      Widget.reloadAll()
    } catch (error) {
      setRefreshResult("failure")
      setRefreshFailure(describeRefreshFailure(error))
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <ScrollView
      navigationTitle="车况"
      navigationBarTitleDisplayMode="large"
      onAppear={() => {
        reloadFromStorage()
        const settings = loadSettings()
        if (holidayMode(settings) === "auto" && !settings.privacyMode) {
          void syncSchedules(new Date()).then(changed => { if (changed) Widget.reloadAll() }).catch(() => {})
        }
        // 每次打开首页自动刷新车况（5 分钟内数据较新则跳过，避免频繁请求）
        const snapshot = loadSnapshot()
        const cachedAt = Date.parse(snapshot.cachedAt)
        if (!Number.isFinite(cachedAt) || Date.now() - cachedAt >= AUTO_REFRESH_COOLDOWN_MS) {
          void refresh()
        }
      }}
      toolbar={{
        topBarLeading: [
          <Button
            title="关闭"
            systemImage="xmark.circle.fill"
            action={dismiss}
            fontWeight="semibold"
            foregroundStyle={ACCENT}
            accessibilityLabel="关闭 BMW Companion"
          />,
        ],
        topBarTrailing: [
          <NavigationLink destination={customizeDestination}>
            <Image systemName="paintpalette.fill" foregroundStyle={ACCENT} accessibilityLabel="自定义外观" />
          </NavigationLink>,
          <NavigationLink destination={settingsDestination}>
            <Image systemName="gearshape.fill" foregroundStyle={ACCENT} />
          </NavigationLink>,
        ],
      }}
      refreshable={refresh}
    >
      <VStack alignment="leading" spacing={16} padding={{ horizontal: 16, top: 10, bottom: 28 }}>
        <VehicleHeader snapshot={snapshot} refreshing={refreshing} refreshResult={refreshResult} />
        {refreshFailure ? (
          <NavigationLink destination={connectionDestination} frame={{ maxWidth: Infinity }}>
            <HStack
              spacing={10}
              padding={14}
              frame={{ maxWidth: Infinity, alignment: "leading" }}
              background={CARD}
              clipShape={{ type: "rect", cornerRadius: 17 }}
            >
              <Image systemName="exclamationmark.triangle.fill" foregroundStyle="#FF9F0A" font="title3" />
              <VStack alignment="leading" spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
                <Text font="subheadline" lineLimit={3}>{refreshFailure.text}</Text>
                {refreshFailure.needsLogin ? (
                  <Text font="caption" foregroundStyle={ACCENT}>点此前往「连接 BMW」重新登录</Text>
                ) : null}
              </VStack>
            </HStack>
          </NavigationLink>
        ) : null}
          <EnergyHero snapshot={snapshot} />

        <LazyVGrid
          columns={[
            { size: { type: "flexible" }, spacing: 10 },
            { size: { type: "flexible" }, spacing: 10 },
          ]}
          spacing={10}
        >
          <NavigationLink destination={detailsDestination} frame={{ maxWidth: Infinity }}>
            <MetricCard
              icon={snapshot.driving ? "car.fill" : snapshot.access.lock === "locked" ? "lock.shield.fill" : "lock.open.fill"}
              title="车辆安全"
              value={lockInfo(snapshot).text}
              subtitle={doorWindowStatus(snapshot).text}
              tint={safety.safe ? "#30D158" : "#FF9F0A"}
            />
          </NavigationLink>
          <MetricCard
            icon="gauge.with.dots.needle.67percent"
            title="总里程"
            value={snapshot.mileageKm != null ? `${snapshot.mileageKm.toLocaleString()} km` : "—"}
            subtitle={sourceLabel(snapshot)}
          />
        </LazyVGrid>

        <VStack alignment="leading" spacing={10}>
          <HStack>
            <Text font="title3" fontWeight="bold">需要关注</Text>
            <Spacer />
            <StatusPill
              icon={snapshot.checks.length ? "exclamationmark.triangle.fill" : "checkmark.circle.fill"}
              title={snapshot.checks.length ? `${snapshot.checks.length} 项` : "全部正常"}
              color={snapshot.checks.length ? "#FF9F0A" : "#30D158"}
            />
          </HStack>
          {snapshot.checks.length ? snapshot.checks.map(check => {
            const critical = check.severity === "critical"
            const icon = critical ? "exclamationmark.octagon.fill" : "exclamationmark.triangle.fill"
            const color = critical ? "#FF453A" : "#FF9F0A"
            return (
              <HStack
                key={check.id}
                spacing={12}
                padding={14}
                frame={{ maxWidth: Infinity, alignment: "leading" }}
                background={CARD}
                clipShape={{ type: "rect", cornerRadius: 17 }}
              >
                <Image systemName={icon} foregroundStyle={color as any} font="title3" />
                <VStack alignment="leading" spacing={3} layoutPriority={1}>
                  <Text font="headline" lineLimit={2}>{check.title}</Text>
                  {check.detail && check.detail !== check.title ? (
                    <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={3}>{check.detail}</Text>
                  ) : null}
                </VStack>
              </HStack>
            )
          }) : (
            <Text foregroundStyle="secondaryLabel">暂无需要关注的项目</Text>
          )}
        </VStack>

        {snapshot.location && !loadSettings().privacyMode ? (
          <LocationMapCard snapshot={snapshot} location={snapshot.location} />
        ) : null}

        <VStack alignment="leading" spacing={10}>
          <Text font="title3" fontWeight="bold">快速查看</Text>
          <NavigationLink destination={detailsDestination}>
            <HStack
              spacing={12}
              padding={14}
              background={CARD}
              clipShape={{ type: "rect", cornerRadius: 17 }}
            >
              <Image systemName="car.2.fill" foregroundStyle="#30D158" font="title3" />
              <VStack alignment="leading" spacing={2}>
                <Text font="headline">车辆状态</Text>
                <Text font="caption" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.7}>
                  {knownStateLabel(accessDetails.doors.state, "车门")} · {knownStateLabel(accessDetails.windows.state, "车窗")}
                </Text>
              </VStack>
              <Spacer />
              <Image systemName="chevron.right" foregroundStyle="tertiaryLabel" />
            </HStack>
          </NavigationLink>
          <NavigationLink destination={tireDestination}>
            <HStack spacing={12} padding={14} background={CARD} clipShape={{ type: "rect", cornerRadius: 17 }}>
              <Image systemName="circle.circle.fill" foregroundStyle="#FF9F0A" font="title3" />
              <VStack alignment="leading" spacing={2}>
                <Text font="headline">四轮胎压</Text>
                <Text font="caption" foregroundStyle="secondaryLabel">{tireSummaryText(snapshot)}</Text>
              </VStack>
              <Spacer />
              <Image systemName="chevron.right" foregroundStyle="tertiaryLabel" />
            </HStack>
          </NavigationLink>
        </VStack>
        <CoffeeFooter />
      </VStack>
    </ScrollView>
  )
}

// 更新展示 sheet：版本更新后首次进入插件时弹出，下滑即可关闭
function UpdateSheet({ notes }: { notes: VersionNote[] }) {
  return (
    <VStack
      spacing={0}
      alignment="leading"
      padding={20}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      presentationDetents={["medium", "large"]}
      presentationDragIndicator="visible"
    >
      <Text font="title2" fontWeight="bold">更新内容</Text>
      <ScrollView>
        <VStack alignment="leading" spacing={16} padding={{ top: 14, bottom: 20 }}>
          {notes.map(note => (
            <VStack key={note.version} alignment="leading" spacing={6}>
              <Text font="headline">v{note.version} · {note.title}</Text>
              {note.notes.map((line, index) => (
                <HStack key={index} spacing={8} alignment="firstTextBaseline">
                  <Text font="caption" foregroundStyle={ACCENT}>•</Text>
                  <Text font="subheadline" foregroundStyle="secondaryLabel">{line}</Text>
                </HStack>
              ))}
            </VStack>
          ))}
        </VStack>
      </ScrollView>
    </VStack>
  )
}

function RootView() {
  const route = String(Script.queryParameters.route ?? "overview")
  const initial = route === "location"
    ? <LocationPage showClose />
    : route === "status"
      ? <StatusDetailsPage showClose />
      : <DashboardPage />
  const [showUpdate, setShowUpdate] = useState(false)
  const lastSeen = loadSettings().lastSeenVersion ?? ""
  useEffect(() => {
    if (!lastSeen || versionNewer(CURRENT_VERSION, lastSeen)) setShowUpdate(true)
  }, [])
  // 弹层展示完整更新日志（触发时机仍只看是否有新版本）
  const updateNotes = CHANGELOG
  const closeUpdate = (visible: boolean) => {
    setShowUpdate(visible)
    if (!visible) {
      saveSettings({ ...loadSettings(), lastSeenVersion: CURRENT_VERSION })
    }
  }
  return (
    <NavigationStack
      sheet={{
        isPresented: showUpdate,
        onChanged: closeUpdate,
        content: <UpdateSheet notes={updateNotes} />,
      }}
    >
      {initial}
    </NavigationStack>
  )
}

async function main() {
  try {
    loadSnapshot()
    await Navigation.present({ element: <RootView />, modalPresentationStyle: "overFullScreen" })
  } catch (error: any) {
    const message = error?.message ? String(error.message) : String(error)
    try {
      await Dialog?.alert?.({ title: "BMW Companion 无法打开", message, buttonLabel: "关闭" })
    } catch {}
  } finally {
    Script.exit()
  }
}

void main()
