// 免费版地图。缓存的是不含车标的原始底图，坐标、配色与标志在每次展示时重新计算。
// 组件扩展直接布局 UIImage，无需启动主 App、ImageRenderer 或 MapKit。
import { Circle, EnvironmentValuesReader, GeometryReader, Image, Rectangle, Text, ZStack, fetch } from "scripting"
import { scriptKeyNamespace } from "./storage"
import type { WidgetAppearance } from "./domain"

const ZOOM = 16
const WORLD = 2 ** ZOOM
const TILE_AGE = 7 * 24 * 60 * 60 * 1000
// 视口最多展示 2 × 1.35 个瓦片。跨瓦片边界时最多请求 3 × 3。
const COLUMNS = 2
const ROWS = 1.35

type Source = "amap" | "osm"
type Cell = { x: number; y: number; image: UIImage | null }
export type TileMap = {
  kind: "tiles"
  source: Source
  x: number
  y: number
  tiles: Cell[]
  dark: boolean
  forceDark: boolean
  forceLight?: boolean
  vehicleName: string
}

function tileURL(source: Source, x: number, y: number, retry: number): string {
  if (source === "osm") return `https://tile.openstreetmap.org/${ZOOM}/${x}/${y}.png`
  const host = (x + y + retry) % 4 + 1
  return `https://webrd0${host}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x=${x}&y=${y}&z=${ZOOM}`
}

function fileAge(path: string): number {
  const mtime = FileManager.statSync(path).modificationDate
  return Date.now() - (mtime < 1e11 ? mtime * 1000 : mtime)
}

// 只清理本脚本地图目录中的瓦片，限制本地占用。损坏或不可写的缓存不影响在线展示。
function pruneTiles(dir: string): void {
  try {
    const files = FileManager.readDirectorySync(dir).map(path => path.split("/").pop() ?? "")
      .filter(name => /^(amap|osm)-\d+-\d+-\d+\.png$/.test(name))
    const entries = files.map(file => ({ file, age: fileAge(`${dir}/${file}`) }))
      .sort((a, b) => a.age - b.age)
    for (const [index, { file, age }] of entries.entries()) {
      if (index >= 64 || age >= TILE_AGE) FileManager.removeSync(`${dir}/${file}`)
    }
  } catch {}
}

// App 自动刷新与地图卡片可能同时请求同一位置。只合并正在进行的相同请求。
const pending = new Map<string, Promise<UIImage | null>>()

async function fetchTile(source: Source, x: number, y: number, path: string): Promise<UIImage | null> {
  try {
    if (path && FileManager.existsSync(path)) {
      const age = fileAge(path)
      if (age >= 0 && age < TILE_AGE) {
        const image = UIImage.fromFile(path)
        if (image && image.width === 256 && image.height === 256) return image
      }
    }
  } catch {}
  // 高德单节点网络异常时换一个节点重试一次，不反复请求被限流的服务。
  for (let i = 0; i < (source === "amap" ? 2 : 1); i++) {
    try {
      const response = await fetch(tileURL(source, x, y, i), {
        headers: { "User-Agent": "BMW-MINI-Linker/1.0 (Scripting iOS widget)" },
        timeout: source === "amap" ? 2 : 4,
        debugLabel: "停车位置底图",
      })
      if (!response.ok) {
        if (response.status === 429 || response.status === 403) break
        continue
      }
      const data = await response.data()
      if (!data || !data.size || data.size > 1024 * 1024) continue
      const image = UIImage.fromData(data)
      if (!image || image.width !== 256 || image.height !== 256) continue
      if (path) {
        try { FileManager.writeAsDataSync(path, data) } catch {}
      }
      return image
    } catch {}
  }
  return null
}

function getTile(source: Source, column: number, row: number, dir: string): Promise<UIImage | null> {
  if (row < 0 || row >= WORLD) return Promise.resolve(null)
  const x = (column + WORLD) % WORLD
  const key = `${source}-${ZOOM}-${x}-${row}.png`
  const active = pending.get(key)
  if (active) return active
  const request = fetchTile(source, x, row, dir ? `${dir}/${key}` : "")
    .finally(() => { pending.delete(key) })
  pending.set(key, request)
  return request
}

export async function loadTileMap(
  latitude: number, longitude: number, vehicleName: string, appearance: WidgetAppearance | boolean = "system",
): Promise<TileMap | null> {
  // 沿用原脚本国内/境外判定。国内 BMW 和高德均使用 GCJ-02，境外直接使用 WGS-84。
  const source = longitude >= 73.66 && longitude <= 135.05 && latitude >= 3.86 && latitude <= 53.55
    ? "amap" : "osm"
  const rad = latitude * Math.PI / 180
  const x = (longitude + 180) / 360 * WORLD
  const y = (1 - Math.asinh(Math.tan(rad)) / Math.PI) * WORLD / 2
  if (!Number.isFinite(x) || !Number.isFinite(y) || y < 0 || y >= WORLD) return null
  let dir = ""
  try {
    const path = `${FileManager.appGroupDocumentsDirectory}/car-map-tiles-${scriptKeyNamespace()}`
    if (!FileManager.existsSync(path)) FileManager.createDirectorySync(path, true)
    dir = path
  } catch {}
  const tiles: Cell[] = []
  for (let row = Math.floor(y - ROWS / 2); row < y + ROWS / 2; row++) {
    for (let col = Math.floor(x - COLUMNS / 2); col < x + COLUMNS / 2; col++) {
      tiles.push({ x: col, y: row, image: null })
    }
  }
  // 先请求中心。逐块容错，单个慢节点不会让其它已下载的底图作废。
  const distance = (c: Cell) => (c.x + 0.5 - x) ** 2 + (c.y + 0.5 - y) ** 2
  tiles.sort((a, b) => distance(a) - distance(b))
  await Promise.all(tiles.map(async cell => {
    cell.image = await getTile(source, cell.x, cell.y, dir)
  }))
  if (dir) pruneTiles(dir)
  if (!tiles.some(t => t.x === Math.floor(x) && t.y === Math.floor(y) && t.image)) return null
  // 旧接口的 true 表示强制深色、false 表示跟随系统。
  const forceDark = appearance === "dark" || appearance === true
  const forceLight = appearance === "light"
  const dark = forceDark || (!forceLight && Device.colorScheme === "dark")
  return { kind: "tiles", source, x, y, tiles, dark, forceDark, forceLight, vehicleName }
}

// 免费版与 Pro 共用同一个圆形定位图标。图标中心对准车辆坐标，车名独立偏移。
export function VehicleMapMarker({ vehicleName, width }: { vehicleName: string; width: number }) {
  return (
    <ZStack frame={{ width: width * 0.70, height: 76 }}>
      <Circle fill="#FFFFFF" frame={{ width: 30, height: 30 }} />
      <Circle fill="#166DFF" frame={{ width: 26, height: 26 }} />
      <Image systemName="car.fill" font={14} foregroundStyle="#FFFFFF" />
      <Text
        font={10} fontWeight="semibold" foregroundStyle="#FFFFFF" lineLimit={1}
        padding={{ horizontal: 6, vertical: 2 }}
        background="rgba(9,25,49,0.84)" clipShape={{ type: "rect", cornerRadius: 5 }}
        offset={{ x: 0, y: 28 }}
      >{vehicleName}</Text>
    </ZStack>
  )
}

export function TileMapView({ map }: { map: TileMap }) {
  // 仅“跟随系统”允许渲染时环境改变配色，固定外观不能被系统反向覆盖。
  if (map.forceDark || map.forceLight || !EnvironmentValuesReader) return <TileLayer map={map} dark={map.dark} />
  return (
    <EnvironmentValuesReader keys={["colorScheme"]}>
      {({ colorScheme }) => (
        <TileLayer map={map} dark={colorScheme ? colorScheme === "dark" : map.dark} />
      )}
    </EnvironmentValuesReader>
  )
}

function TileLayer({ map, dark }: { map: TileMap; dark: boolean }) {
  const { tiles, x, y } = map
  return (
    <GeometryReader>
      {({ size: { width, height } }) => {
        // 在同一坐标系内等比布局、裁切，不拉伸道路。缺边时适当放大，始终让车标对准真实位置。
        const nominal = Math.max(width / COLUMNS, height / ROWS)
        let step = nominal
        for (const tile of tiles) {
          if (tile.image) continue
          const dx = Math.max(0, Math.abs(tile.x + 0.5 - x) - 0.5)
          const dy = Math.max(0, Math.abs(tile.y + 0.5 - y) - 0.5)
          step = Math.max(step, Math.min(nominal * 1.8, width / (2 * dx), height / (2 * dy)))
        }
        const partial = tiles.some(t => !t.image &&
          Math.abs(t.x + 0.5 - x) * step < (width + step) / 2 &&
          Math.abs(t.y + 0.5 - y) * step < (height + step) / 2)
        const credit = map.source === "amap" ? "© 高德地图" : "© OpenStreetMap contributors"
        return (
          <ZStack frame={{ width, height }} clipped>
            <Rectangle fill={dark ? "#101F34" : "#E5EAF1"} frame={{ width, height }} />
            {tiles.map((tile, i) => tile.image ? (
              <Image
                key={i}
                image={tile.image}
                widgetAccentedRenderingMode="fullColor"
                resizable
                scaleToFill
                frame={{ width: step + 0.35, height: step + 0.35 }}
                offset={{ x: (tile.x + 0.5 - x) * step, y: (tile.y + 0.5 - y) * step }}
                colorConvert={dark}
                saturation={dark ? 0.18 : 1}
              />
            ) : null)}
            {dark ? <Rectangle fill="rgba(40,93,196,0.17)" frame={{ width, height }} /> : null}
            <VehicleMapMarker vehicleName={map.vehicleName} width={width} />
            <ZStack frame={{ width: Math.max(1, width - 44), height: Math.max(1, height - 18), alignment: "bottomTrailing" }}>
              <Text
                font={9} foregroundStyle="#FFFFFF" lineLimit={1} minScaleFactor={0.75}
                padding={{ horizontal: 4, vertical: 1 }}
                background="rgba(9,25,49,0.75)" clipShape={{ type: "rect", cornerRadius: 3 }}
              >{partial ? `部分底图未加载 · ${credit}` : credit}</Text>
            </ZStack>
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}
