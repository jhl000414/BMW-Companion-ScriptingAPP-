// OpenFreeMap / OpenMapTiles / OpenStreetMap。只请求 z14 整数格，不发送车名、VIN 或精确坐标。
import { fetch } from "scripting"
import { scriptKeyNamespace } from "./storage"

export type NightTiles = { x: number; y: number; tiles: { x: number; y: number; bytes: Uint8Array }[] }

const ZOOM = 14
const WORLD = 2 ** ZOOM
const CATALOG = "https://tiles.openfreemap.org/planet"
const URL_TEMPLATE = /^https:\/\/tiles\.openfreemap\.org\/planet\/[a-zA-Z0-9_-]{1,80}\/\{z\}\/\{x\}\/\{y\}\.pbf$/
const LIMIT = 1024 * 1024
const HOUR = 3600_000
const MAX_AGE = 7 * 24 * HOUR
const HEADERS = { "User-Agent": "BMW-MINI-Linker/1.0 (Scripting iOS widget)" }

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

// 沿用原脚本的国内范围。以 BMW 给出的 GCJ-02 点为目标，反复修正 WGS-84 初值。
function center(latitude: number, longitude: number) {
  let lat = latitude, lng = longitude
  if (!outOfChina(latitude, longitude)) {
    for (let i = 0; i < 5; i++) {
      const [dy, dx] = gcjDelta(lat, lng)
      lat = latitude - dy
      lng = longitude - dx
    }
  }
  const x = (lng + 180) / 360 * WORLD
  const y = (1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) * WORLD / 2
  return { x, y }
}

function fileAge(path: string) {
  const m = FileManager.statSync(path).modificationDate
  return Date.now() - (m < 1e11 ? 1000 * m : m)
}

function cacheDirectory(): string {
  try {
    const dir = `${FileManager.appGroupDocumentsDirectory}/car-map-vector-${scriptKeyNamespace()}`
    if (!FileManager.existsSync(dir)) FileManager.createDirectorySync(dir, true)
    return dir
  } catch { return "" }
}

function prune(dir: string) {
  if (!dir) return
  try {
    const entries = FileManager.readDirectorySync(dir).map(path => path.split("/").pop() ?? "")
      .filter(name => /^14-\d+-\d+\.pbf$/.test(name))
      .map(name => ({ name, age: fileAge(`${dir}/${name}`) }))
      .sort((a, b) => a.age - b.age)
    for (const [i, { name, age }] of entries.entries()) {
      if (i >= 16 || age >= MAX_AGE) FileManager.removeSync(`${dir}/${name}`)
    }
  } catch {}
}

// 版本路径来自官方 TileJSON，网络和本地缓存均需校验。拒绝跨域/重定向。
let pendingTemplate: Promise<string | null> | undefined
function template(dir: string): Promise<string | null> {
  if (pendingTemplate) return pendingTemplate
  pendingTemplate = (async () => {
    const path = `${dir}/template.txt`
    try {
      if (dir && FileManager.existsSync(path)) {
        const age = fileAge(path)
        const value = FileManager.readAsStringSync(path, "utf8")
        if (age >= 0 && age < 6 * HOUR && URL_TEMPLATE.test(value)) return value
      }
    } catch {}
    const response = await fetch(CATALOG, {
      headers: HEADERS, timeout: 1.2, handleRedirect: async () => null, debugLabel: "夜间地图图源",
    })
    if (!response.ok) return null
    const json = await response.json() as { tiles?: unknown[] }
    if (!Array.isArray(json?.tiles)) return null
    const value = json.tiles.find(t => typeof t === "string" && URL_TEMPLATE.test(t))
    if (typeof value !== "string") return null
    if (dir) try { FileManager.writeAsStringSync(path, value, "utf8") } catch {}
    return value
  })().catch(() => null).finally(() => { pendingTemplate = undefined })
  return pendingTemplate
}

// URLSession 通常已解压。若仍有 gzip 封装，去掉可选头字段及尾部再由系统解出 DEFLATE。
function unpack(data: Data): Uint8Array | null {
  if (!data || data.size < 3 || data.size > LIMIT) return null
  const bytes = data.toUint8Array()
  if (!bytes || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return bytes
  const end = bytes.length - 8
  const flags = bytes[3]
  if (end <= 10 || bytes[2] !== 8 || (flags & 0xe0)) return null
  const size = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(end + 4, true)
  if (size < 3 || size > LIMIT) return null
  let start = 10
  if (flags & 4) start += 2 + bytes[10] + 256 * bytes[11]
  for (const mask of [8, 16]) {
    if (flags & mask) while (start < end && bytes[start++] !== 0) {}
  }
  if (flags & 2) start += 2
  if (start >= end) return null
  const output = data.slice(start, end).decompressed(CompressionAlgorithm.zlib)
  return output.size === size ? output.toUint8Array() : null
}

// 只校验最外层的 MVT 图层长度，避免把截断数据或错误页面写入缓存。图层由渲染模块解析。
function valid(bytes: Uint8Array | null): bytes is Uint8Array {
  if (!bytes || bytes.length < 3 || bytes.length > LIMIT) return false
  let i = 0
  while (i < bytes.length) {
    if (bytes[i++] !== 0x1a) return false
    let length = 0
    for (let shift = 0; ; shift += 7) {
      if (shift > 14 || i >= bytes.length) return false
      const n = bytes[i++]
      length += (n & 127) << shift
      if (n < 128) break
    }
    if (!length || length > bytes.length - i) return false
    i += length
  }
  return true
}

const pending = new Map<string, Promise<Uint8Array | null>>()
function loadCell(x: number, y: number, dir: string): Promise<Uint8Array | null> {
  const col = (x + WORLD) % WORLD
  const file = `${ZOOM}-${col}-${y}.pbf`
  const path = `${dir}/${file}`
  const active = pending.get(file)
  if (active) return active
  try {
    if (dir && FileManager.existsSync(path)) {
      const age = fileAge(path)
      if (age >= 0 && age < MAX_AGE) {
        const bytes = FileManager.readAsBytesSync(path)
        if (valid(bytes)) return Promise.resolve(bytes)
      }
    }
  } catch {}
  // 每个视口至多 4 格；多次重绘只复用同格请求，避免堵塞组件刷新。
  if (pending.size >= 4) return Promise.resolve(null)
  const job = (async () => {
    const pattern = await template(dir)
    if (!pattern) return null
    const url = pattern.replace("{z}", String(ZOOM)).replace("{x}", String(col)).replace("{y}", String(y))
    const response = await fetch(url, {
      headers: HEADERS, timeout: 1.6, handleRedirect: async () => null, debugLabel: "夜间地图矢量底图",
    })
    if (!response.ok) {
      if (dir && response.status === 404) try { FileManager.removeSync(`${dir}/template.txt`) } catch {}
      return null
    }
    const bytes = unpack(await response.data())
    if (!valid(bytes)) return null
    if (dir) try { FileManager.writeAsBytesSync(path, bytes) } catch {}
    return bytes
  })().catch(() => null).finally(() => { pending.delete(file) })
  pending.set(file, job)
  return job
}

export async function loadNightTiles(latitude: number, longitude: number): Promise<NightTiles | null> {
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
      Math.abs(latitude) > 85.05113 || Math.abs(longitude) > 180) return null
  const { x, y } = center(latitude, longitude)
  if (y < 0.1875 || y + 0.1875 > WORLD) return null
  const dir = cacheDirectory()
  const jobs: Promise<{ x: number; y: number; bytes: Uint8Array | null }>[] = []
  for (let row = Math.floor(y - 0.1875); row < y + 0.1875; row++) {
    for (let col = Math.floor(x - 0.25); col < x + 0.25; col++) {
      jobs.push(loadCell(col, row, dir).then(bytes => ({ x: col, y: row, bytes })))
    }
  }
  const tiles: NightTiles["tiles"] = []
  const cells = await Promise.all(jobs)
  prune(dir)
  for (const { x, y, bytes } of cells) {
    if (!bytes) return null
    tiles.push({ x, y, bytes })
  }
  return { x, y, tiles }
}
