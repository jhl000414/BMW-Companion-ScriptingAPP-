import type { HolidayId } from "./holiday-calendar"

export type EnergyType = "fuel" | "electric" | "hybrid" | "unknown"
export type KnownState = "closed" | "open" | "unknown"
export type LockState = "locked" | "unlocked" | "unknown"
export type ChargingState = "charging" | "complete" | "paused" | "scheduled" | "connected" | "stopped" | "disconnected" | "unknown"
export type Freshness = "fresh" | "stale" | "expired" | "missing" | "invalid"
// （已废弃）旧版登录 nonce 服务配置字段已从设置中移除；历史存储里的这些字段会在下次保存时自动丢弃，不再读取

export interface TireState {
  pressureBar?: number
  targetBar?: number
  status: "normal" | "warning" | "unknown"
}

export interface VehicleCheck {
  id: string
  severity: "info" | "warning" | "critical"
  title: string
  detail?: string
}

export interface VehicleSnapshot {
  schemaVersion: 1
  localVehicleId: string
  // Raw VIN. Kept only to address the official vehicle-image endpoint; the
  // widget fetches that image itself, so the VIN must survive in the snapshot.
  vin?: string
  identity: {
    displayName: string
    brand?: string
    model?: string
    // 原始车身资料。部分车型把尾门也计入门数，未上报时不填。
    doorCount?: 2 | 3 | 4 | 5
    bodyCode?: string
    plateMasked?: string
    plate?: string
  }
  // 车辆是否行驶中（state.pwf === "DRIVING"；行驶时车况页锁车位显示“行驶中”）
  driving?: boolean
  energy: {
    type: EnergyType
    // 主量（组件用）：油车=油量%，电车=电量%，混动=电量%
    levelPercent?: number
    // 油量 %（油车/混动）
    fuelPercent?: number
    // 电量 %（电车/混动）
    batteryPercent?: number
    remainingLiters?: number
    rangeKm?: number
    // Number for fuel/electric-only; string (e.g. "6.5 L/100km · 14.2 kWh/100km") for hybrids.
    consumption?: number | string
    consumptionUnit?: string
    // 能耗按类别展示文本（上次行程 / 本月平均；存在则按设置立即切换）
    consumptionLastTrip?: string
    consumptionMonthly?: string
    // 能耗接口返回的状态（如 TripHistoryNotActive：账号/车机未开启行程数据）
    consumptionStatus?: string
    // 48V 轻混平台（显示为燃油车，但标注轻混）
    mildHybrid?: boolean
  }
  mileageKm?: number
  access: {
    lock: LockState
    doors: KnownState
    windows: KnownState
    roof: KnownState
    hood: KnownState
    trunk: KnownState
    // 细化：各车门/车窗独立状态（接口返回时才有，否则 undefined）
    doorStates?: {
      leftFront: KnownState
      leftRear: KnownState
      rightFront: KnownState
      rightRear: KnownState
    }
    windowStates?: {
      leftFront: KnownState
      leftRear: KnownState
      rightFront: KnownState
      rightRear: KnownState
    }
  }
  tires?: {
    frontLeft?: TireState
    frontRight?: TireState
    rearLeft?: TireState
    rearRight?: TireState
  }
  charging?: {
    state: ChargingState
    estimatedCompletionAt?: string
    // 充电目标电量（%），纯电/混动接口返回（如 80）
    targetPercent?: number
  }
  location?: {
    latitude: number
    longitude: number
    address?: string
    observedAt?: string
  }
  checks: VehicleCheck[]
  vehicleObservedAt?: string
  fetchedAt: string
  cachedAt: string
  source: "network" | "legacy" | "fixture" | "unavailable"
}

// 自定义壁纸：无 / 相册图片 / 双色上下渐变
export type WallpaperKind = "none" | "photo" | "color"

export type WidgetAppearance = "system" | "light" | "dark"

export interface CompanionSettings {
  schemaVersion: 1
  privacyMode: boolean
  freshnessMinutes: number
  staleHours: number
  // 组件自动刷新间隔（分钟）：快照超过该时长未更新时，组件渲染时自动拉新
  refreshIntervalMinutes?: number
  defaultVehicleId: string
  selectedVin?: string
  // 无胎压数据时的占位文案（部分车型不返回胎压，组件空出两行时显示）
  noTiresLine1?: string
  noTiresLine2?: string
  // （已废弃）旧版 nonce 服务配置：不再读取，仅在旧版本遗留数据中可能存在
  // 记住手机号，避免重复输入（仅本机保存）
  savedPhone?: string
  // 已查看过的更新版本号（用于「更新展示」sheet，见 changelog.ts）
  lastSeenVersion?: string
  // 浅色模式下也强制组件使用深色背景
  alwaysDarkBackground?: boolean
  // 旧版总开关保持原值。自动模式默认开启，关闭总开关时保留模式和手动选择。
  holidayThemesEnabled?: boolean
  holidayThemesAutomatic?: boolean
  fixedHolidayTheme?: HolidayId
  // 手动能源类型覆盖（按 VIN 兑底，key 为 VIN；自动识别失败/有误时用户可手动指定）
  energyTypeOverrides?: Record<string, "fuel" | "electric" | "hybrid">
  // 连接页加群提示横幅最近一次关闭的日期（YYYY-MM-DD）：当天关闭后不再显示，次日恢复
  groupBannerDismissedDate?: string
  // 油耗显示：选择显示的类别（上次行程 / 本月平均）
  fuelConsumptionMode?: "lastTrip" | "monthly"
  // 大号组件最后一次生成的地图经纬度（用于位置跳变检测，更新时回写）
  lastMapLocationLat?: number
  lastMapLocationLng?: number
  // 地图缓存归属：车辆 VIN / 生成时间 / 晨昏模式 / 渲染版本
  lastMapVin?: string
  lastMapGeneratedAt?: string
  lastMapDark?: boolean
  lastMapVersion?: number
  // 自定义车辆显示名称（只改展示，不影响宝马账号）；按 VIN 分别保存，未命中时回退到 customDisplayName
  customDisplayName?: string
  customDisplayNames?: Record<string, string>
  // 是否显示车牌（默认开启）
  showPlate?: boolean
  // 自定义车辆图（网络链接下载后保存到本地；开启后替代官方车辆实拍图）；按 VIN 分别保存
  customCarImageUrl?: string
  customCarImageEnabled?: boolean
  customCarImageUpdatedAt?: string
  customCarImageUrlByVin?: Record<string, string>
  customCarImageEnabledByVin?: Record<string, boolean>
  customCarImageUpdatedAtByVin?: Record<string, string>
  // 自定义壁纸（从系统相册选择，保存到 App Group；作为组件背景铺满显示）
  // legacy：早期版本只有这个开关，现已由 wallpaperKind 取代（仅用于兼容迁移）
  customWallpaperEnabled?: boolean
  // 壁纸类型：无 / 本地图片 / 系统颜色上下渐变
  wallpaperKind?: WallpaperKind
  // 渐变两端颜色（十六进制）
  wallpaperColorTop?: string
  wallpaperColorBottom?: string
  // 图片壁纸的压暗程度 0~0.85，保证文字可读
  wallpaperDim?: number
}

export interface WidgetParameter {
  vehicleId?: string
  theme?: "overview" | "energy" | "safety"
  holidayPreview?: string
  appearancePreview?: "light" | "dark"
  privacy?: "inherit" | "on" | "off"
}
