// 只读取公开的按年放假表。请求只带年份，和车况、位置、账号完全分开。
// https://github.com/NateScarlet/holiday-cn 由国务院办公厅通知整理，非政府 API。
import { fetch } from "scripting"
import { builtIn, civilDay, festivalDays, type Breaks, type BreakId, type Schedules } from "./holiday-calendar"

const names: Record<BreakId,string> = {
  newyear: "元旦", spring: "春节", dragon: "端午", moon: "中秋", national: "国庆",
}
const ids = Object.keys(names) as BreakId[]
const DAY = 86_400_000
const shared = { shared: true }
const key = (year: number) => "bmw.mini.calendar.cn.v1." + year
const sources = [
  "https://cdn.jsdelivr.net/gh/NateScarlet/holiday-cn@master/",
  "https://raw.githubusercontent.com/NateScarlet/holiday-cn/master/",
]

function validBreaks(value: unknown): value is Breaks {
  if (!value || typeof value !== "object") return false
  return ids.every(id => {
    const span = (value as Breaks)[id]
    if (!Array.isArray(span) || span.length !== 2 || !span.every(Number.isInteger)) return false
    const [a,b] = span
    if (a > 0 || b < 0) return false
    if (id === "spring") return a >= -4 && a <= -1 && b >= 3 && b <= 10
    if (id === "national") return a >= -3 && b >= 4 && b <= 9
    return a >= -2 && b <= 3 && b - a <= 3
  })
}

export function parseBreaks(data: unknown, year: number): Breaks | null {
  const doc = data as {year?: number; papers?: unknown[]; days?: unknown[]}
  if (doc?.year !== year || !Array.isArray(doc.papers) ||
      !doc.papers.some(x => typeof x === "string" && /^https?:\/\/www\.gov\.cn\//.test(x)) ||
      !Array.isArray(doc.days) || doc.days.length < 10 || doc.days.length > 120) return null
  const anchors = festivalDays(year)
  const groups: Record<BreakId,number[]> = {newyear:[], spring:[], moon:[], dragon:[], national:[]}
  const seen = new Set<string>()
  for (const raw of doc.days) {
    const r = raw as {date: string; name: string; isOffDay: boolean}
    if (typeof r?.isOffDay !== "boolean" || typeof r.name !== "string" ||
        typeof r.date !== "string" || !/^\d{4}-\d\d-\d\d$/.test(r.date) || seen.has(r.date)) return null
    seen.add(r.date)
    const [y,m,d] = r.date.split("-").map(Number)
    const day = civilDay(y,m,d)
    if (new Date(day * DAY).toISOString().slice(0,10) !== r.date) return null
    if (!r.isOffDay) continue // 周末补班不延长假期
    for (const id of ids) if (r.name.includes(names[id])) groups[id].push(day)
  }
  // 连休表常把整个假期都标成“国庆节、中秋节”。保留中秋本日和预热，过后接回国庆。
  if (anchors.moon && groups.national.includes(anchors.moon)) groups.moon = [anchors.moon]
  const result = {} as Breaks
  for (const id of ids) {
    const days = groups[id].sort((a,b) => a-b)
    const anchor = anchors[id]
    if (!anchor || !days.includes(anchor) || days.some((d,i) => d !== days[0]+i)) return null
    result[id] = [days[0]-anchor,days[days.length-1]-anchor]
  }
  return validBreaks(result) ? result : null
}

interface Cache { checked: number; schedule?: Breaks }
function cached(year: number): Cache {
  try {
    const entry = Storage.get<Cache>(key(year), shared)
    if (entry && Number.isFinite(entry.checked)) {
      return { checked: entry.checked, schedule: validBreaks(entry.schedule) ? entry.schedule : undefined }
    }
  } catch {}
  return { checked: 0 }
}

export function savedSchedules(year: number): Schedules {
  const schedules: Schedules = {}
  for (const y of [year,year+1]) {
    if (builtIn[y]) continue
    const value = cached(y).schedule
    if (value) schedules[y] = value
  }
  return schedules
}

async function checkYear(year: number, time: number, widget: boolean): Promise<boolean> {
  // 已内置的通知离线生效，未公布的年份不频繁联网。
  if (builtIn[year] || year < 2028 || year > 2100) return false
  const prev = cached(year)
  const age = time - prev.checked
  if (age >= 0 && age < (prev.schedule ? 30 : 1) * DAY) return false
  try {
    // 在 App 和桌面组件间共享上次检查时间，同一时间只发一轮。
    Storage.set(key(year), { ...prev, checked: time }, shared)
  } catch { return false }
  for (const base of sources) {
    try {
      const response = await fetch(base + year + ".json", {
        timeout: widget ? 1 : 3, handleRedirect: async () => null, debugLabel: "节日主题放假日期",
      })
      if (!response.ok) continue
      const body = await response.text()
      if (body.length > 64_000) continue
      const schedule = parseBreaks(JSON.parse(body), year)
      if (!schedule) continue
      Storage.set(key(year), { checked: time, schedule }, shared)
      return JSON.stringify(prev.schedule) !== JSON.stringify(schedule)
    } catch {}
  }
  // 断网、数据为空或不完整时保留可用的日历，隔日再试。
  if (prev.schedule) {
    try { Storage.set(key(year), { checked: time - 29 * DAY, schedule: prev.schedule }, shared) } catch {}
  }
  return false
}

// 每年 10 月开始预取下一年，覆盖跨年元旦主题。
export async function syncSchedules(now: Date, widget = false): Promise<boolean> {
  const year = now.getFullYear()
  const years = now.getMonth() >= 9 ? [year, year+1] : [year]
  const updated = await Promise.all(years.map(y => checkYear(y, now.getTime(), widget)))
  return updated.some(Boolean)
}
