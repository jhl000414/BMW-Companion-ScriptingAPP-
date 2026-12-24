// 用 OpenFreeMap 的 OpenMapTiles 地物分别画道路、水域、绿地和建筑，车标与中文文字独立叠加。
// 署名与数据说明 https://openfreemap.org/ 和 https://www.openstreetmap.org/copyright
import { GeometryReader, SVG, Text, ZStack } from "scripting"
import { VehicleMapMarker } from "./map-tiles"
import { loadNightTiles, type NightTiles } from "./vector-source"
import { readTile, type Feature } from "./vector-tile"

type Label = { x: number; y: number; text: string; priority: number }
export type NightMap = {
  kind: "night"
  svg: string
  daySvg?: string
  light?: boolean
  labels: Label[]
  vehicleName: string
}

const W = 340
const H = 255
const SCALE = 680 // 半张 z14 瓦片对应 340pt，和白天的 z16 视野一致。
export const NIGHT_CREDIT = "OpenFreeMap · © OpenMapTiles · © OpenStreetMap"
const park = /^(wood|grass|park|cemetery|garden|meadow|forest|grassland|recreation_ground|pitch|village_green)$/
const mainRoad = /^(motorway|trunk|primary)$/
const otherRoad = /^(secondary|tertiary)$/

function paintLayer(f: Feature): string {
  switch (f.layer) {
    case "landcover": case "landuse": case "park":
      if (park.test(f.className) || f.layer === "park") return "park"
      return /^(school|hospital|university|college|retail|commercial)$/.test(f.className) ? "campus" : ""
    case "water": case "waterway": case "building": return f.layer
    case "transportation":
      if (f.kind !== 2) return ""
      if (mainRoad.test(f.className)) return "artery"
      if (otherRoad.test(f.className)) return "street"
      if (/^(minor|service|residential|unclassified|living_street)$/.test(f.className)) return "local"
      if (/^(path|track|pedestrian|footway|cycleway|steps)$/.test(f.className)) return "path"
      if (f.className === "rail") return "rail"
      return ""
    default: return ""
  }
}

function labelPriority(f: Feature): number {
  if (!f.name || f.name.length > 28) return 0
  if (f.layer === "transportation_name") {
    if (mainRoad.test(f.className)) return 9
    if (otherRoad.test(f.className)) return 8
    return /^(minor|service|residential|unclassified)$/.test(f.className) ? 5 : 0
  }
  if (f.layer === "water_name" || f.layer === "park") return 7
  if (f.layer === "place") return 6
  if (f.layer !== "poi") return 0
  return /^(park|university|station|museum|stadium|hospital|town_hall|theatre|library|college|school|attraction)$/.test(f.className) ? 6 : 2
}

// 只绘制与视口相交的要素。按图层合并路径，避免给每一栋楼创建一个组件视图。
export function drawNightMap(batch: NightTiles, vehicleName: string, includeDay = false): NightMap | null {
  const labels: Label[] = []
  const paths: Record<string, string[]> = {}
  let budget = 280000
  for (const tile of batch.tiles) {
    const ox = W / 2 + (tile.x - batch.x) * SCALE
    const oy = H / 2 + (tile.y - batch.y) * SCALE
    readTile(tile.bytes, f => {
      const layer = paintLayer(f)
      const priority = labelPriority(f)
      if (!layer && !priority) return
      for (const points of f.paths) {
        if (!points.length) continue
        let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity
        for (const [x, y] of points) {
          l = Math.min(l, x); r = Math.max(r, x)
          t = Math.min(t, y); b = Math.max(b, y)
        }
        l = ox + l * SCALE; r = ox + r * SCALE
        t = oy + t * SCALE; b = oy + b * SCALE
        if (r < -6 || l > W + 6 || b < -6 || t > H + 6) continue
        if (priority && labels.length < 1200) {
          let x = (l + r) / 2
          let y = (t + b) / 2
          if (f.kind === 2) {
            // 在线段的可见部分选标注位置，避免长路的几何中心落在屏外。
            let best = Infinity
            for (let i = 1; i < points.length; i++) {
              const x1 = ox + points[i-1][0] * SCALE, y1 = oy + points[i-1][1] * SCALE
              const dx = ox + points[i][0] * SCALE - x1, dy = oy + points[i][1] * SCALE - y1
              const ratio = Math.max(0, Math.min(1, ((W/2-x1)*dx + (H/2-y1)*dy) / (dx*dx + dy*dy || 1)))
              const px = x1 + dx*ratio, py = y1 + dy*ratio
              const distance = Math.abs(Math.hypot(px-W/2, py-H/2) - 86)
              if (distance < best) { best = distance; x = px; y = py }
            }
          }
          if (x > 0 && x < W && y > 0 && y < H) labels.push({x, y, text: f.name, priority})
        }
        if (!layer || points.length < 2 || (layer === "building" && (r-l)*(b-t) < 3)) continue
        let d = "M"
        let prev = ""
        for (const [x,y] of points) {
          const xy = Math.round((ox + x*SCALE)*2) + "," + Math.round((oy + y*SCALE)*2)
          if (prev !== xy) d += xy + " "
          prev = xy
        }
        if (f.kind === 3) d += "Z"
        budget -= d.length
        if (budget < 0) throw Error("NIGHT_VIEW_TOO_DENSE")
        ;(paths[layer] ??= []).push(d)
      }
    })
  }
  if (!paths.street && !paths.artery && !paths.local && !paths.path && !paths.building) return null
  const fill = (key: string, color: string) => paths[key]
    ? `<path fill="${color}" d="${paths[key].join("")}"/>` : ""
  const stroke = (key: string, color: string, width: number) => paths[key]
    ? `<path fill="none" stroke="${color}" stroke-width="${width * 2}" d="${paths[key].join("")}"/>` : ""
  // 一次解析，按两份制图样式输出。日间瓦片缺失时，沿用这批道路和标注。
  function vectorScene(day: boolean) {
    return [
      '<svg xmlns="http://www.w3.org/2000/svg" width="1020" height="765" viewBox="0 0 680 510">',
      `<rect width="680" height="510" fill="${day ? "#EEF2F4" : "#121F33"}"/>`,
      fill("campus", day ? "#E9E5EF" : "#1A2A43"), fill("park", day ? "#C7E6CB" : "#143C40"),
      fill("water", day ? "#A5DAF5" : "#104A73"), stroke("waterway", day ? "#80C7ED" : "#16557A", 1.8),
      fill("building", day ? "#D8E0E8" : "#263852"),
      '<g stroke-linecap="round" stroke-linejoin="round">',
      stroke("path", day ? "#CFD6D8" : "#354963", .8), stroke("rail", day ? "#8598A9" : "#53637B", 1.2),
      stroke("local", day ? "#FFFFFF" : "#475F7C", 1.6), stroke("street", day ? "#BFCBD8" : "#142136", 5.2),
      stroke("street", day ? "#FFFFFF" : "#7896B9", 3), stroke("artery", day ? "#D59B51" : "#172338", 6.7),
      stroke("artery", day ? "#FFDC93" : "#D9A267", 4.1),
      '</g></svg>',
    ].join("")
  }
  labels.sort((a,b) => b.priority - a.priority)
  return { kind: "night", svg: vectorScene(false), daySvg: includeDay ? vectorScene(true) : undefined, labels, vehicleName }
}

export async function loadNightMap(latitude: number, longitude: number, vehicleName: string, includeDay = false): Promise<NightMap | null> {
  try {
    const batch = await loadNightTiles(latitude, longitude)
    return batch ? drawNightMap(batch, vehicleName, includeDay) : null
  } catch { return null }
}

// 统一处理不同长宽比下的裁切、车标与署名避让，文字由系统字体绘制。
export function nightLayout(map: NightMap, width: number, height: number) {
  const scale = Math.max(width / W, height / H)
  const labels: {x:number; y:number; text:string; half:number; major:boolean}[] = []
  for (const label of map.labels) {
    if (label.priority < 5 && labels.length >= 8) break
    const x = (label.x-W/2)*scale, y = (label.y-H/2)*scale
    const half = Math.ceil(label.text.replace(/[^\x00-\xff]/g,"xx").length * 2.5) + 3
    if (Math.abs(x)+half > width/2 - 8 || y < -height/2 + Math.min(34, height*0.19) || y > height/2 - 28) continue
    if (Math.abs(x) < 24 + half && Math.abs(y) < 24) continue
    if (Math.abs(x) < Math.min(map.vehicleName.length*5+10,width*.35)+half && Math.abs(y-28) < 18) continue
    if (labels.some(p=>p.text===label.text || (Math.abs(p.x-x)<p.half+half+8 && Math.abs(p.y-y)<21))) continue
    labels.push({x, y, text:label.text, half, major:label.priority>=5})
    if (labels.length >= 10) break
  }
  return { width: W*scale, height: H*scale, labels }
}

export function NightMapView({ map }: { map: NightMap }) {
  return (
    <GeometryReader>
      {({size: {width,height}}) => {
        const layout = nightLayout(map,width,height)
        return (
          <ZStack frame={{width,height}} background={map.light ? "#EEF2F4" : "#121F33"} clipped>
            <SVG code={map.svg} resizable renderingMode="original" widgetAccentedRenderingMode="fullColor"
              frame={{width:layout.width,height:layout.height}} />
            {layout.labels.map(l => (
              <Text key={l.text} lineLimit={1} font={l.major ? 9 : 8} fontWeight="medium"
                foregroundStyle={map.light ? (l.major ? "#233C52" : "#446078") : (l.major ? "#EDF3FC" : "#ADCADC")}
                shadow={map.light ? undefined : {color:"#071320", radius:1.6, y:1}}
                padding={{horizontal:2, vertical:1}} background={map.light ? "rgba(255,255,255,0.8)" : "rgba(12,25,42,0.60)"}
                clipShape={{type:"rect",cornerRadius:3}} offset={{x:l.x,y:l.y}}>{l.text}</Text>
            ))}
            <VehicleMapMarker vehicleName={map.vehicleName} width={width} />
            <ZStack frame={{width:Math.max(1,width-42),height:Math.max(1,height-20),alignment:"bottomTrailing"}}>
              <Text font={8} lineLimit={1} minScaleFactor={0.7} foregroundStyle="#DCE6F8"
                padding={{horizontal:4,vertical:1}} background="rgba(6,15,27,0.8)"
                clipShape={{type:"rect",cornerRadius:3}}>{NIGHT_CREDIT}</Text>
            </ZStack>
          </ZStack>
        )
      }}
    </GeometryReader>
  )
}
