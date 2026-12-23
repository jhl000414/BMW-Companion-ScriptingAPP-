import { Image, Rectangle, Text, HStack, VStack, ZStack, ImageRenderer, Script, Widget } from "scripting"
import type { VehicleSnapshot } from "./domain"
import { loadSettings, saveSettings, scriptKeyNamespace } from "./storage"

// 桌面大号组件使用的地图快照路径（App Group 共享目录，组件可读）；
// 文件名带脚本命名空间 + 车辆 VIN，多脚本/多车各自使用自己的地图文件。
export function mapSnapshotPath(vin?: string): string {
  const suffix = vin && vin.trim() ? `-${vin.trim().toUpperCase()}` : ""
  return `${FileManager.appGroupDocumentsDirectory}/car-location-map-${scriptKeyNamespace()}${suffix}.png`
}

const MAP_MAX_AGE_MS = 24 * 60 * 60 * 1000
const MAP_POSITION_EPSILON = 0.0004
// 地图缓存版本：瓦片源/绘制方式变更时递增，旧缓存自动失效重建（当前 v8 = 高德瓦片 + 夜间方案 E 配色）
export const MAP_RENDER_VERSION = 8

// 组件读地图：只有当前车辆 VIN / 位置与上次生成记录一致、且未超过有效期的地图才能用
export function loadMapImageForSnapshot(snapshot: VehicleSnapshot): UIImage | null {
  try {
    const settings = loadSettings()
    const location = snapshot.location
    const vin = snapshot.vin?.trim().toUpperCase()
    if (!location || !vin) return null
    if ((settings.lastMapVin ?? "").toUpperCase() !== vin) return null
    if (settings.lastMapLocationLat == null || settings.lastMapLocationLng == null) return null
    if (Math.abs(settings.lastMapLocationLat - location.latitude) > MAP_POSITION_EPSILON) return null
    if (Math.abs(settings.lastMapLocationLng - location.longitude) > MAP_POSITION_EPSILON) return null
    const generated = settings.lastMapGeneratedAt ? Date.parse(settings.lastMapGeneratedAt) : NaN
    if (!Number.isFinite(generated) || Date.now() - generated > MAP_MAX_AGE_MS) return null
    if (settings.lastMapVersion !== MAP_RENDER_VERSION) return null
    return UIImage.fromFile(mapSnapshotPath(vin))
  } catch {
    return null
  }
}

// 重新读取最新设置再只更新地图字段，避免用异步前的旧设置覆盖用户刚改过的其他配置
function persistMapMeta(vin: string, latitude: number, longitude: number, dark: boolean): void {
  const fresh = loadSettings()
  saveSettings({
    ...fresh,
    lastMapLocationLat: latitude,
    lastMapLocationLng: longitude,
    lastMapVin: vin,
    lastMapGeneratedAt: new Date().toISOString(),
    lastMapDark: dark,
    lastMapVersion: MAP_RENDER_VERSION,
  })
}

// —— 坐标系转换 ——
// 宝马后台返回的坐标在国内为 GCJ-02（与高德/Apple 地图一致），而 OpenStreetMap 瓦片为 WGS-84，
// 直接绘制会偏移几百米（车标落在水里/隔壁小区），所以免费地图渲染前需 GCJ-02 → WGS-84。
const GCJ_A = 6378245.0
const GCJ_EE = 0.00669342162296594323

function outOfChina(lat: number, lng: number): boolean {
  return lng < 73.66 || lng > 135.05 || lat < 3.86 || lat > 53.55
}

function gcjTransformLat(x: number, y: number): number {
  let ret = -100.0 + 2.0 * x + 3.0 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x))
  ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0
  ret += (20.0 * Math.sin(y * Math.PI) + 40.0 * Math.sin(y / 3.0 * Math.PI)) * 2.0 / 3.0
  ret += (160.0 * Math.sin(y / 12.0 * Math.PI) + 320 * Math.sin(y * Math.PI / 30.0)) * 2.0 / 3.0
  return ret
}

function gcjTransformLng(x: number, y: number): number {
  let ret = 300.0 + x + 2.0 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x))
  ret += (20.0 * Math.sin(6.0 * x * Math.PI) + 20.0 * Math.sin(2.0 * x * Math.PI)) * 2.0 / 3.0
  ret += (20.0 * Math.sin(x * Math.PI) + 40.0 * Math.sin(x / 3.0 * Math.PI)) * 2.0 / 3.0
  ret += (150.0 * Math.sin(x / 12.0 * Math.PI) + 300.0 * Math.sin(x / 30.0 * Math.PI)) * 2.0 / 3.0
  return ret
}

function gcjDelta(lat: number, lng: number): [number, number] {
  let dLat = gcjTransformLat(lng - 105.0, lat - 35.0)
  let dLng = gcjTransformLng(lng - 105.0, lat - 35.0)
  const radLat = lat / 180.0 * Math.PI
  let magic = Math.sin(radLat)
  magic = 1 - GCJ_EE * magic * magic
  const sqrtMagic = Math.sqrt(magic)
  dLat = (dLat * 180.0) / ((GCJ_A * (1 - GCJ_EE)) / (magic * sqrtMagic) * Math.PI)
  dLng = (dLng * 180.0) / (GCJ_A / sqrtMagic * Math.cos(radLat) * Math.PI)
  return [dLat, dLng]
}

function gcj02ToWgs84(lat: number, lng: number): { latitude: number; longitude: number } {
  if (outOfChina(lat, lng)) return { latitude: lat, longitude: lng }
  const [dLat, dLng] = gcjDelta(lat, lng)
  return { latitude: lat - dLat, longitude: lng - dLng }
}

// WGS84 经纬度 → Web 墨卡托瓦片坐标（连续值）
function lonToX(lon: number, z: number): number {
  return (lon + 180) / 360 * Math.pow(2, z)
}
function latToY(lat: number, z: number): number {
  const rad = lat * Math.PI / 180
  return (1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * Math.pow(2, z)
}

// 免费用户：把地图瓦片拼成地图（国内高德 / 境外 OSM），叠加蓝色车标，用 ImageRenderer 渲染成一张图。
// 仅在 App(index) 环境执行 —— 组件扩展无 UI 上下文，ImageRenderer 无法渲染。
export async function renderOpenSourceMap(
  latitude: number,
  longitude: number,
  width: number,
  height: number,
  dark: boolean,
  vehicleName = "车辆位置",
): Promise<UIImage | null> {
  const z = 16
  // 国内：高德瓦片（中文标注、配色符合国内习惯，无需 API Key；高德与宝马返回的坐标系同为 GCJ-02，无需纠偏）
  // 境外：回退 OpenStreetMap（WGS-84，需要 GCJ-02 → WGS-84 纠偏）
  const inChina = !outOfChina(latitude, longitude)
  const center = inChina ? { latitude, longitude } : gcj02ToWgs84(latitude, longitude)
  const amapSub = ["1", "2", "3", "4"]
  const tile = inChina
    ? (x: number, y: number) =>
      `https://webrd0${amapSub[Math.abs(x + y) % amapSub.length]}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${z}`
    : (x: number, y: number) =>
      `https://${["a", "b", "c"][Math.abs(x + y) % 3]}.tile.openstreetmap.org/${z}/${x}/${y}.png`
  const fx = lonToX(center.longitude, z)
  const fy = latToY(center.latitude, z)
  const x0 = Math.floor(fx) - 2
  const y0 = Math.floor(fy) - 1
  const cols = 5
  const rows = 3
  // 失败瓦片用灰色占位图，保证网格完整（全部成功时用真实瓦片）
  const blank = await ImageRenderer.toUIImage(
    <ZStack frame={{ width: 256, height: 256 }} background={{ light: "#E5E5E5", dark: "#2C2C2E" } as any} />,
    { scale: 1 },
  )
  const tiles: UIImage[] = []
  for (let dy = 0; dy < rows; dy++) {
    for (let dx = 0; dx < cols; dx++) {
      tiles.push((await UIImage.fromURL(tile(x0 + dx, y0 + dy))) ?? blank)
    }
  }
  const cell = (img: UIImage, key: number) => (
    <Image key={key} image={img} resizable scaleToFill frame={{ width: 256, height: 256 }} />
  )
  const grid = await ImageRenderer.toUIImage(
    <VStack spacing={0}>
      {[0, 1, 2].map(r => (
        <HStack key={r} spacing={0}>
          {[0, 1, 2, 3].map(c => cell(tiles[r * cols + c], r * cols + c))}
        </HStack>
      ))}
    </VStack>,
    { scale: 1 },
  )
  // 车辆在网格中的像素位置；裁切 width×height 让车辆居中
  const px = (fx - x0) * 256
  const py = (fy - y0) * 256
  const cropX = Math.max(0, Math.min(grid.width - width, px - width / 2))
  const cropY = Math.max(0, Math.min(grid.height - height, py - height / 2))
  const cropped = grid.croppedTo({ x: cropX, y: cropY, width, height })
  if (!cropped) return null
  // 昼夜：白天用高德正常配色；夜间把高德浅色瓦片重上色为深蓝夜间配色（方案 E：反色 → color 混合深蓝 + 降饱和）
  const nameColor = dark ? "#FFFFFF" : "#111827"
  let mapImage: UIImage | null = cropped
  if (dark) {
    // 第一步：反色得到深色底图
    const inverted = await ImageRenderer.toUIImage(
      <ZStack frame={{ width, height }} compositingGroup>
        <Image image={cropped} resizable scaleToFill frame={{ width, height }} />
        <Rectangle fill="#FFFFFF" frame={{ width, height }} blendMode="difference" />
      </ZStack>,
      { scale: 1 },
    )
    if (!inverted) return null
    // 第二步：color 混合深蓝（保留亮度，只换色相）+ 降饱和，得到高德夜景风格的深蓝地图
    mapImage = await ImageRenderer.toUIImage(
      <ZStack frame={{ width, height }} compositingGroup saturation={0.6}>
        <Image image={inverted} resizable scaleToFill frame={{ width, height }} />
        <Rectangle fill="#2A477E" frame={{ width, height }} blendMode="color" />
      </ZStack>,
      { scale: 1 },
    )
    if (!mapImage) return null
  }
  return await ImageRenderer.toUIImage(
    <ZStack frame={{ width, height }}>
      <Image image={mapImage} resizable scaleToFill frame={{ width, height }} />
      <VStack alignment="center" spacing={2} frame={{ width, height }}>
        <ZStack frame={{ width: 46, height: 46 }}>
          <Image systemName="circle.fill" font={46} foregroundStyle="#166DFF" />
          <Image systemName="car.fill" font={22} foregroundStyle="#FFFFFF" />
        </ZStack>
        <Image systemName="arrowtriangle.down.fill" font={15} foregroundStyle="#166DFF" />
        <Text fontWeight="bold" foregroundStyle={nameColor}>{vehicleName}</Text>
      </VStack>
    </ZStack>,
    { scale: 1 },
  )
}

// 刷新车况后自动生成大号组件底部的地图（保存 PNG）。
// Pro 用户用 Apple MapKit 离屏快照（更精细，支持深浅色）；免费用户用高德（国内）/ OpenStreetMap（境外）瓦片拼图 + 车标。
// 尺寸与地理范围保持 620×440 + 0.0008 正方形（组件显示宽高不变）。
export async function refreshMapSnapshot(
  latitude: number,
  longitude: number,
  vehicleName = "车辆位置",
  vin?: string,
  size = { width: 620, height: 440 },
): Promise<boolean> {
  const settings = loadSettings()
  const dark = settings.alwaysDarkBackground === true || Device.colorScheme === "dark"
  const vinKey = (vin ?? "").trim().toUpperCase()
  // 位置未明显变动（≈44米）、车辆身份一致且地图配置一致时直接复用上次快照，省流量省电
  const sameVehicle = (settings.lastMapVin ?? "").toUpperCase() === vinKey
  const latDiff = Math.abs(latitude - (settings.lastMapLocationLat ?? latitude))
  const lngDiff = Math.abs(longitude - (settings.lastMapLocationLng ?? longitude))
  const moved = latDiff > 0.0004 || lngDiff > 0.0004
  if (sameVehicle && !moved && settings.lastMapLocationLat != null && settings.lastMapLocationLng != null &&
      (settings.lastMapDark == null || settings.lastMapDark === dark) &&
      settings.lastMapVersion === MAP_RENDER_VERSION) {
    const existing = UIImage.fromFile(mapSnapshotPath(vinKey))
    if (existing) {
      Widget.reloadAll()
      return true
    }
  }
  // 免费用户：不调用 PRO 的 MapSnapshotter，改走开源底图拼图，避免「解锁 Scripting PRO」弹窗
  if (!Script.hasFullAccess()) {
    try {
      if (Script.env !== "index") return false // 组件/其他扩展无 UI 上下文
      const img = await renderOpenSourceMap(latitude, longitude, size.width, size.height, dark, vehicleName)
      if (!img) return false
      const png = img.toPNGData()
      if (!png) return false
      FileManager.writeAsDataSync(mapSnapshotPath(vinKey), png)
      persistMapMeta(vinKey, latitude, longitude, dark)
      Widget.reloadAll()
      return true
    } catch (error) {
      console.warn("open-source map fallback failed:", error instanceof Error ? error.message : String(error))
      return false
    }
  }
  // Pro 用户：原生 Apple MapKit 离屏快照
  try {
    const snap = await MapSnapshotter.take({
      region: {
        center: { latitude, longitude },
        span: { latitudeDelta: 0.0008, longitudeDelta: 0.0008 },
      },
      size,
      mapStyle: { style: "standard", showsTraffic: false },
      appearance: dark ? "dark" : "light",
      annotations: [
        {
          coordinate: { latitude, longitude },
          tintColor: "#166DFF",
          glyph: "car.fill",
          title: vehicleName,
        },
      ],
    })
    const png = snap.image.toPNGData()
    if (!png) return false
    FileManager.writeAsDataSync(mapSnapshotPath(vinKey), png)
    persistMapMeta(vinKey, latitude, longitude, dark)
    Widget.reloadAll()
    return true
  } catch (error) {
    console.warn("map snapshot failed:", error instanceof Error ? error.message : String(error))
    return false
  }
}
