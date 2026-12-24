import { EnvironmentValuesReader, GeometryReader, Image, Script, Widget, ZStack } from "scripting"
import type { VehicleSnapshot, WidgetAppearance } from "./domain"
import { loadSettings, parseWidgetParameter, resolvePrivacy, scriptKeyNamespace, widgetAppearance } from "./storage"
import { loadNightMap, NightMapView, type NightMap } from "./night-map"
import { loadTileMap, TileMapView, VehicleMapMarker, type TileMap } from "./map-tiles"

// v10 起 Pro 只缓存无标记的原生底图，不复用旧版带尖角图钉的快照。
export const MAP_RENDER_VERSION = 10
const MAP_MAX_AGE_MS = 24 * 60 * 60 * 1000

type NativeMap = { kind: "native"; image: UIImage; vehicleName: string }
type BaseMap = NativeMap | TileMap | NightMap
export type WidgetMap = BaseMap | { kind: "adaptive"; light: BaseMap; dark: BaseMap }
type MapRequest = {
  latitude: number
  longitude: number
  vehicleName: string
  vin: string
  dark: boolean
}

export function canUseNativeMap(): boolean {
  try { return Script.hasFullAccess() === true } catch { return false }
}

// 两种外观的图像和元数据分别保存。并行请求不覆盖另一种配色，也不改写外观设置。
type NativeCache = Omit<MapRequest, "vehicleName"> & { version: number; generated: number }
function nativeKey(dark: boolean) {
  return `bmw.companion.v2.${scriptKeyNamespace()}.native-map.${dark ? "dark" : "light"}`
}
function mapSnapshotPath({ vin, dark, version, generated }: NativeCache): string {
  const variant = dark ? "dark" : "light"
  return `${FileManager.appGroupDocumentsDirectory}/car-location-map-${scriptKeyNamespace()}-${vin}-${variant}-v${version}-${generated}.png`
}

function loadNativeCache({ latitude, longitude, vin, dark }: MapRequest): UIImage | null {
  try {
    const meta = Storage.get<NativeCache>(nativeKey(dark), { shared: true })
    if (!meta) return null
    const age = Date.now() - meta.generated
    // 标记固定在正中心。即使只移动几米也必须重取底图，不能沿用上一位置。
    if (!vin || meta.vin !== vin || meta.dark !== dark ||
        meta.version !== MAP_RENDER_VERSION || !Number.isFinite(age) || age < 0 || age >= MAP_MAX_AGE_MS ||
        meta.latitude !== latitude || meta.longitude !== longitude) return null
    return UIImage.fromFile(mapSnapshotPath(meta))
  } catch { return null }
}

async function nativeMap(request: MapRequest): Promise<NativeMap | null> {
  const cached = loadNativeCache(request)
  if (cached) return { kind: "native", image: cached, vehicleName: request.vehicleName }
  const { latitude, longitude, vehicleName, vin, dark } = request
  const center = { latitude, longitude }
  const snap = await MapSnapshotter.take({
    region: { center, span: { latitudeDelta: 0.0008, longitudeDelta: 0.0008 } },
    // 已指定像素尺寸，不再乘设备倍率，控制双份快照的峰值内存。
    size: { width: 620, height: 440 }, scale: 1,
    mapStyle: { style: "standard", showsTraffic: false },
    appearance: dark ? "dark" : "light",
  })
  if (!snap?.image) return null
  try {
    const png = snap.image.toPNGData()
    if (vin && png && !loadSettings().privacyMode) {
      const key = nativeKey(dark)
      const prior = Storage.get<NativeCache>(key, { shared: true })
      const meta = { vin, latitude, longitude, dark, version: MAP_RENDER_VERSION, generated: Date.now() }
      const path = mapSnapshotPath(meta)
      FileManager.writeAsDataSync(path, png)
      Storage.set(key, meta, { shared: true })
      if (prior && prior.dark === dark && /^[A-Z0-9_-]+$/.test(prior.vin) &&
          Number.isFinite(prior.generated) && Number.isInteger(prior.version)) {
        const oldPath = mapSnapshotPath(prior)
        if (oldPath !== path && FileManager.existsSync(oldPath)) FileManager.removeSync(oldPath)
      }
    }
  } catch { /* 写盘失败仍可显示本次结果 */ }
  return { kind: "native", image: snap.image, vehicleName }
}

function vectorDay(map: NightMap | null): NightMap | null {
  return map?.daySvg ? { ...map, svg: map.daySvg, light: true } : null
}

async function loadMap(
  latitude: number, longitude: number, vehicleName: string, vin?: string, appearance?: WidgetAppearance,
  paired = false,
): Promise<BaseMap | null> {
  try {
    const settings = loadSettings()
    const privateMode = Script.env === "widget"
      ? resolvePrivacy(parseWidgetParameter(Widget.parameter), settings) : settings.privacyMode
    if (privateMode || !Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null
    // 组件预览可以临时指定外观，后台预热仍读取组件的深色开关。
    const mode = appearance ?? widgetAppearance(settings)
    const dark = mode === "dark" || (mode === "system" && Device.colorScheme === "dark")
    if (!canUseNativeMap()) {
      // 正常夜景直接使用矢量地物。夜景图源不可达或当地缺路网时，再用原始瓦片应急。
      if (dark) {
        const night = await loadNightMap(latitude, longitude, vehicleName, paired)
        if (night || paired) return night // 双图模式下由已加载的日图兜底，避免重复请求。
      }
      const tiles = await loadTileMap(latitude, longitude, vehicleName, mode)
      if (tiles || paired || dark) return tiles
      return vectorDay(await loadNightMap(latitude, longitude, vehicleName, true))
    }
    // Pro 请求失败时不将其位置发送给其它服务商。
    return await nativeMap({ latitude, longitude, vehicleName, vin: (vin ?? "").trim().toUpperCase(), dark })
  } catch {
    console.warn("停车位置底图暂不可用")
    return null
  }
}

function prepareMap(snapshot: VehicleSnapshot, appearance?: WidgetAppearance, paired = false): Promise<BaseMap | null> {
  const { location, identity, vin } = snapshot
  if (!location || snapshot.source === "unavailable" || (!vin && snapshot.source !== "fixture")) return Promise.resolve(null)
  return loadMap(location.latitude, location.longitude, identity.displayName, vin, appearance, paired)
}

async function within(job: Promise<BaseMap | null>, ms: number): Promise<BaseMap | null> {
  let timer = 0
  try {
    return await Promise.race([
      job,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), Math.max(0, ms)) }),
    ])
  } finally {
    clearTimeout(timer)
  }
}

// 固定配色的组件与预览仅加载一份地图。
export async function loadWidgetMap(snapshot: VehicleSnapshot, appearance?: WidgetAppearance): Promise<BaseMap | null> {
  const job = prepareMap(snapshot, appearance)
  return Script.env === "widget" ? within(job, 5000) : job
}

// 同一条组件时间线可被系统重复用于深浅两种外观，渲染阶段不能再发起网络请求。
export async function loadAdaptiveWidgetMap(
  snapshot: VehicleSnapshot, appearance: WidgetAppearance,
): Promise<WidgetMap | null> {
  if (appearance !== "system" || !EnvironmentValuesReader) return loadWidgetMap(snapshot, appearance)
  const preferDark = Device.colorScheme === "dark"
  const deadline = Date.now() + 4600
  const firstJob = prepareMap(snapshot, preferDark ? "dark" : "light", true)
  const secondJob = prepareMap(snapshot, preferDark ? "light" : "dark", true)
  const first = await within(firstJob, 4000)
  // 冷启动的矢量图需要先取得目录，再请求瓦片。预留两个请求的总用时。
  const extra = first?.kind === "tiles" ? 3000 : first ? 1200 : 4600
  const second = await within(secondJob, Math.min(deadline - Date.now(), extra))
  const dark = preferDark ? first : second
  const light = (preferDark ? second : first) ?? (dark?.kind === "night" ? vectorDay(dark) : null)
  if (light && dark) {
    // 正常日图已就绪，移除备用矢量日图，减少组件持有的字符串。
    if (dark.kind === "night") delete dark.daySvg
    if (light.kind === "night") delete light.daySvg
    return { kind: "adaptive", light, dark }
  }
  // 只拿到免费日图时可在渲染阶段临时调色。其余情况保留唯一成功的底图。
  if (light?.kind === "tiles") return { ...light, forceLight: false, dark: preferDark }
  return light ?? dark
}

export function WidgetMapView({ map }: { map: WidgetMap }) {
  if (map.kind === "adaptive") {
    return (
      <EnvironmentValuesReader keys={["colorScheme"]}>
        {({ colorScheme }) => (
          <WidgetMapView map={(colorScheme ?? Device.colorScheme) === "dark" ? map.dark : map.light} />
        )}
      </EnvironmentValuesReader>
    )
  }
  if (map.kind === "night") return <NightMapView map={map} />
  if (map.kind === "tiles") return <TileMapView map={map} />
  return (
    <GeometryReader>
      {({ size: { width, height } }) => (
        <ZStack frame={{ width, height }} clipped>
          <Image image={map.image} widgetAccentedRenderingMode="fullColor" resizable scaleToFill frame={{ width, height }} />
          <VehicleMapMarker vehicleName={map.vehicleName} width={width} />
        </ZStack>
      )}
    </GeometryReader>
  )
}

// App 登录、切车、手动刷新时，免费版预热共享底图，Pro 更新原生快照。
// 组件内部一律不调用 reloadAll，以免再次触发自己。
export async function refreshMapSnapshot(
  latitude: number, longitude: number, vehicleName = "车辆位置", vin?: string,
): Promise<boolean> {
  const map = await loadMap(latitude, longitude, vehicleName, vin)
  if (!map) return false
  if (Script.env !== "widget") {
    try { Widget.reloadAll() } catch {}
  }
  return true
}
