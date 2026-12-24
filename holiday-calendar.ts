// 车辆组件按设备所在时区的自然日切换，不受夏令时或 UTC 日期影响。
export type HolidayId =
  | "newyear" | "spring" | "lantern" | "dragon"
  | "moon" | "national" | "halloween" | "christmas"

// 香港天文台公历与农历对照表（2024–2100）
// https://www.hko.gov.hk/en/gts/time/calendar/text/files/T2026e.txt （替换年份可核对）
// 各年的春节、元宵、端午、中秋，按公历月 × 100 + 日记录，闰月不重复。
// 离线查表，兼容没有 Intl 中国农历支持的组件环境。表外只用公历节日。
const LUNAR_DATES: Record<number, [number, number, number, number]> = {
  2024: [210, 224, 610, 917],
  2025: [129, 212, 531, 1006],
  2026: [217, 303, 619, 925],
  2027: [206, 220, 609, 915],
  2028: [126, 209, 528, 1003],
  2029: [213, 227, 616, 922],
  2030: [203, 217, 605, 912],
  2031: [123, 206, 624, 1001],
  2032: [211, 225, 612, 919],
  2033: [131, 214, 601, 908],
  2034: [219, 305, 620, 927],
  2035: [208, 222, 610, 916],
  2036: [128, 211, 530, 1004],
  2037: [215, 301, 618, 924],
  2038: [204, 218, 607, 913],
  2039: [124, 207, 527, 1002],
  2040: [212, 226, 614, 920],
  2041: [201, 215, 603, 910],
  2042: [122, 205, 622, 928],
  2043: [210, 224, 611, 917],
  2044: [130, 213, 531, 1005],
  2045: [217, 303, 619, 925],
  2046: [206, 220, 608, 915],
  2047: [126, 209, 529, 1004],
  2048: [214, 228, 615, 922],
  2049: [202, 216, 604, 911],
  2050: [123, 206, 623, 930],
  2051: [211, 225, 613, 919],
  2052: [201, 215, 601, 907],
  2053: [219, 305, 620, 926],
  2054: [208, 222, 610, 916],
  2055: [128, 211, 530, 1005],
  2056: [215, 229, 617, 924],
  2057: [204, 218, 606, 913],
  2058: [124, 207, 625, 1002],
  2059: [212, 226, 614, 921],
  2060: [202, 216, 603, 909],
  2061: [121, 204, 622, 928],
  2062: [209, 223, 611, 917],
  2063: [129, 212, 601, 1006],
  2064: [217, 302, 619, 925],
  2065: [205, 219, 608, 915],
  2066: [126, 209, 528, 1003],
  2067: [214, 228, 616, 923],
  2068: [203, 217, 604, 911],
  2069: [123, 206, 623, 929],
  2070: [211, 225, 613, 919],
  2071: [131, 214, 602, 908],
  2072: [219, 304, 620, 926],
  2073: [207, 221, 610, 916],
  2074: [127, 210, 530, 1005],
  2075: [215, 301, 617, 924],
  2076: [205, 219, 606, 912],
  2077: [124, 207, 624, 1001],
  2078: [212, 226, 614, 920],
  2079: [202, 216, 604, 910],
  2080: [122, 205, 622, 928],
  2081: [209, 223, 611, 917],
  2082: [129, 212, 601, 1006],
  2083: [217, 303, 619, 926],
  2084: [206, 220, 607, 914],
  2085: [126, 209, 527, 1003],
  2086: [214, 228, 615, 922],
  2087: [203, 217, 605, 911],
  2088: [124, 207, 623, 929],
  2089: [210, 224, 613, 918],
  2090: [130, 213, 602, 908],
  2091: [218, 304, 621, 927],
  2092: [207, 221, 609, 916],
  2093: [127, 210, 529, 1005],
  2094: [215, 301, 617, 924],
  2095: [205, 219, 606, 913],
  2096: [125, 208, 624, 930],
  2097: [212, 226, 614, 920],
  2098: [201, 215, 604, 909],
  2099: [121, 204, 623, 929],
  2100: [209, 223, 612, 918],
}

// 用日序做加减，只在输入、输出时转换到设备本地年月日，避开夏令时的 23 / 25 小时日。
const DAY = 86_400_000
export const civilDay = (year: number, month: number, day: number) =>
  Date.UTC(year, month - 1, day) / DAY
function localMidnight(day: number) {
  const utc = new Date(day * DAY)
  return new Date(utc.getUTCFullYear(), utc.getUTCMonth(), utc.getUTCDate())
}

export type BreakId = "newyear" | "spring" | "dragon" | "moon" | "national"
// 各假期首尾相对于节日本日的天数，包含最后一天。元旦可从上一年开始。
export type Breaks = Record<BreakId, [number, number]>
export type Schedules = Partial<Record<number, Breaks>>
export const builtIn: Schedules = {
  // 国务院办公厅 2026、2027 年部分节假日安排。未列的年份先用下方规则排期。
  2026: { newyear:[0,2], spring:[-2,6], dragon:[0,2], moon:[0,2], national:[0,6] },
  2027: { newyear:[0,2], spring:[-1,7], dragon:[0,0], moon:[0,0], national:[0,6] },
}

export function festivalDays(year: number): Partial<Record<HolidayId, number>> {
  const days: Partial<Record<HolidayId, number>> = {
    newyear: civilDay(year,1,1), national: civilDay(year,10,1),
    halloween: civilDay(year,10,31), christmas: civilDay(year,12,25),
  }
  const lunar = LUNAR_DATES[year]
  if (lunar) {
    const [spring, lantern, dragon, moon] = lunar.map(md => civilDay(year, Math.floor(md / 100), md % 100))
    Object.assign(days, { spring, lantern, dragon, moon })
  }
  return days
}

// 通知尚未发布时的主题排期，不用于判断工作日。周三单日，其余按临近周末连休。
function shortBreak(day: number | undefined): [number, number] {
  if (day == null) return [0,0]
  switch (new Date(day * DAY).getUTCDay()) {
    case 0: return [-1,1]
    case 1: case 2: return [-2,0]
    case 3: return [0,0]
    default: return [0,2]
  }
}

export function estimatedBreaks(year: number): Breaks {
  const { newyear, dragon, moon, national } = festivalDays(year)
  const together = moon != null && national != null && moon >= national && moon < national + 7
  return {
    newyear: shortBreak(newyear), spring: [-1,6], dragon: shortBreak(dragon),
    moon: together ? [0,0] : shortBreak(moon), national: [0,together ? 7 : 6],
  }
}

export type ThemeRun = { id: HolidayId; start: number; end: number }
const localPlans = new Map<number, ThemeRun[]>()

// 一个主题年从上年 12 月 26 日开始，包含元旦预热，结束于当年圣诞节。
export function themePlan(year: number, schedules?: Schedules): ThemeRun[] {
  const saved = schedules?.[year]
  const cached = !saved && localPlans.get(year)
  if (cached) return cached
  const holidays = festivalDays(year)
  const breaks = saved ?? builtIn[year] ?? estimatedBreaks(year)
  const active = new Map<number, { id: HolidayId; priority: number }>()
  for (const id of Object.keys(holidays) as HolidayId[]) {
    const anchor = holidays[id]!
    const [first,last] = breaks[id as BreakId] ?? [0,0]
    for (let day = anchor + first - 3; day <= anchor + last; day++) {
      // 重叠先过最近的正日，之后继续长假。同一天优先中秋。
      const priority = day <= anchor ? anchor - day : 100 + day - anchor
      const current = active.get(day)
      if (!current || priority < current.priority || (priority === current.priority && id === "moon")) {
        active.set(day, { id, priority })
      }
    }
  }
  const result: ThemeRun[] = []
  for (const day of [...active.keys()].sort((a,b) => a-b)) {
    const previous = result[result.length-1]
    const id = active.get(day)!.id
    if (previous?.id === id && previous.end === day - 1) previous.end = day
    else result.push({ id, start: day, end: day })
  }
  if (!saved && localPlans.size < 100) localPlans.set(year, result)
  return result
}

function nextWindow(date: Date, schedules?: Schedules) {
  if (!Number.isFinite(date.getTime())) return null
  const year = date.getFullYear()
  const today = civilDay(year, date.getMonth()+1, date.getDate())
  for (const y of [year, year+1]) {
    for (const run of themePlan(y, schedules)) {
      if (run.start > today) return { id: null, change: localMidnight(run.start) }
      if (run.end >= today) return { id: run.id, change: localMidnight(run.end + 1) }
    }
  }
  return null
}

export function getHoliday(date = new Date(), schedules?: Schedules): HolidayId | null {
  return nextWindow(date, schedules)?.id ?? null
}

export function nextHolidayChange(date = new Date(), schedules?: Schedules): Date | null {
  return nextWindow(date, schedules)?.change ?? null
}
