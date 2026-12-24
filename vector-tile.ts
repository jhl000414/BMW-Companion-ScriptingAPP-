// OpenMapTiles 仅需的属性。点为单点路径，线保留各段，面按原有方向闭合（含内环）。
type Point = [number, number]
export type Feature = {
  layer: string
  kind: number
  className: string
  name: string
  paths: Point[][]
}

const layers = new Set([
  "water", "waterway", "landcover", "landuse", "park", "building",
  "transportation", "transportation_name", "poi", "place", "water_name",
])

function invalid(): never {
  throw new Error("无效或过大的地图瓦片")
}

// 读取嵌套消息时只移动游标，不复制字节。所有读取受当前消息的末端约束。
class Reader {
  readonly data: Uint8Array
  pos: number
  readonly end: number
  constructor(data: Uint8Array, pos: number, end: number) {
    this.data = data
    this.pos = pos
    this.end = end
  }

  uint(): number {
    let value = 0
    for (let shift = 0; shift < 35; shift += 7) {
      if (this.pos >= this.end) invalid()
      const b = this.data[this.pos++]
      if (shift === 28 && b > 15) invalid()
      value |= (b & 127) << shift
      if (b < 128) return value >>> 0
    }
    return invalid()
  }

  sub(): Reader {
    const length = this.uint()
    const start = this.pos
    this.pos += length
    if (this.pos > this.end) invalid()
    return new Reader(this.data, start, this.pos)
  }

  skip(tag: number): void {
    if (tag < 8) invalid()
    switch (tag & 7) {
      case 0: // 车辆底图不使用要素 ID，仍需跳过完整的 uint64
        for (let i = 0; i < 10; i++) {
          if (this.pos >= this.end) invalid()
          const b = this.data[this.pos++]
          if (i === 9 && b > 1) invalid()
          if (b < 128) return
        }
        return invalid()
      case 1: this.pos += 8; break
      case 2: {
        const length = this.uint()
        this.pos += length
        break
      }
      case 5: this.pos += 4; break
      default: invalid()
    }
    if (this.pos > this.end) invalid()
  }

  // iOS 扩展不依赖 TextDecoder。拒绝截断、多余续字节、过长编码和无效码点。
  utf8(): string {
    const n = this.uint()
    const stop = this.pos + n
    if (n > 8192 || stop > this.end) invalid()
    let text = ""
    while (this.pos < stop) {
      const lead = this.data[this.pos++]
      if (lead < 128) { text += String.fromCharCode(lead); continue }
      if (lead < 0xc2 || lead > 0xf4) invalid()
      const extra = lead < 0xe0 ? 1 : lead < 0xf0 ? 2 : 3
      if (this.pos + extra > stop) invalid()
      let cp = lead & (63 >> extra)
      for (let j = 0; j < extra; j++) {
        const b = this.data[this.pos++]
        if ((b & 0xc0) !== 0x80) invalid()
        cp = (cp << 6) | (b & 63)
      }
      if ((extra === 2 && cp < 0x800) || (extra === 3 && cp < 0x10000) ||
          (cp >= 0xd800 && cp <= 0xdfff) || cp > 0x10ffff) invalid()
      text += String.fromCodePoint(cp)
    }
    return text
  }
}

function attribute(reader: Reader): string {
  // OpenMapTiles 的 class、name、name:zh 和 ref 均为字符串。
  let text = ""
  while (reader.pos < reader.end) {
    const tag = reader.uint()
    if (tag === 10) text = reader.utf8()
    else reader.skip(tag)
  }
  return text
}

function delta(n: number): number {
  return (n >>> 1) ^ -(n & 1)
}

type Budget = { points: number; features: number }

function geometry(r: Reader, kind: number, extent: number, budget: Budget): Point[][] {
  let x = 0, y = 0
  const paths: Point[][] = []
  let path: Point[] | null = null
  while (r.pos < r.end) {
    const header = r.uint(), command = header & 7, count = header >>> 3
    if (count === 0) invalid()
    if (command === 7) {
      if (kind !== 3 || count !== 1 || !path || path.length < 3) invalid()
      path.push(path[0])
      path = null
      continue
    }
    if (command === 1) {
      if (kind !== 1 && (count !== 1 || (path && (kind === 3 || path.length < 2)))) invalid()
    } else if (command !== 2 || !path || kind === 1) invalid()
    // 每个点至少占两个字节。先验证数量，防止损坏数据驱动大循环。
    if (count * 2 > r.end - r.pos || (budget.points -= count) < 0) invalid()
    for (let i = 0; i < count; i++) {
      x += delta(r.uint())
      y += delta(r.uint())
      if (Math.abs(x) > extent * 16 || Math.abs(y) > extent * 16) invalid()
      if (command === 1) {
        if (paths.length >= 8192) invalid()
        path = []
        paths.push(path)
      }
      path!.push([x / extent, y / extent])
    }
  }
  if (!paths.length || (kind === 2 && (!path || path.length < 2)) || (kind === 3 && path)) invalid()
  return paths
}

function feature(
  r: Reader, layer: string, extent: number, keys: string[], values: string[], budget: Budget,
): Feature {
  let kind = 0, className = "", zh = "", local = "", ref = ""
  let coords: Reader | null = null
  while (r.pos < r.end) {
    const tag = r.uint()
    if (tag === 18) {
      const tags = r.sub()
      while (tags.pos < tags.end) {
        const key = keys[tags.uint()], value = values[tags.uint()]
        if (key == null || value == null) invalid()
        if (key === "class") className = value
        else if (key === "name:zh") zh = value
        else if (key === "name") local = value
        else if (key === "ref") ref = value
      }
    } else if (tag === 24) kind = r.uint()
    else if (tag === 34 && !coords) coords = r.sub()
    else if ((tag >>> 3) >= 2 && (tag >>> 3) <= 4) invalid()
    else r.skip(tag)
  }
  if (!coords || kind < 1 || kind > 3) invalid()
  return { layer, kind, className, name: zh || local || ref, paths: geometry(coords, kind, extent, budget) }
}

function layerData(r: Reader, emit: (item: Feature) => void, budget: Budget): void {
  let layer = "", extent = 4096
  // Protobuf 不规定字段顺序。先读取字典，再逐个解码要素，不保留整层坐标。
  const keys: string[] = [], values: string[] = [], offsets: number[] = []
  while (r.pos < r.end) {
    const tag = r.uint()
    switch (tag) {
      case 10:
        layer = r.utf8()
        if (!layers.has(layer)) return
        break
      case 18:
        if (--budget.features < 0) invalid()
        offsets.push(r.pos)
        r.skip(tag)
        break
      case 26:
        if (keys.length >= 2048) invalid()
        keys.push(r.utf8())
        break
      case 34:
        if (values.length >= 65536) invalid()
        values.push(attribute(r.sub()))
        break
      case 40:
        extent = r.uint()
        if (extent < 1 || extent > 1048576) invalid()
        break
      default:
        if ((tag >>> 3) <= 5) invalid()
        r.skip(tag)
    }
  }
  if (!layer) invalid()
  for (const pos of offsets) {
    r.pos = pos
    emit(feature(r.sub(), layer, extent, keys, values, budget))
  }
}

// 输入为 HTTP 解压后的 MVT 数据。限制的是单瓦片的总工作量，逐要素交给绘图端。
export function readTile(bytes: Uint8Array, emit: (feature: Feature) => void): void {
  if (!bytes.length || bytes.length > 2 * 1024 * 1024) invalid()
  const r = new Reader(bytes, 0, bytes.length)
  const budget = { points: 250000, features: 40000 }
  let count = 0
  while (r.pos < r.end) {
    const tag = r.uint()
    if (tag === 26) {
      if (++count > 64) invalid()
      layerData(r.sub(), emit, budget)
    } else if ((tag >>> 3) === 3) invalid()
    else r.skip(tag)
  }
  if (!count) invalid()
}
