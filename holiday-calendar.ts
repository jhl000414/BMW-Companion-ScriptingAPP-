// 车辆组件按设备所在时区的自然日切换，不受夏令时或 UTC 日期影响。
export type HolidayId =
  | "newyear" | "spring" | "lantern" | "dragon"
  | "moon" | "national" | "halloween" | "christmas"
  | "eve" | "xmas" | "reunion" | "firstday" | "qixi" | "valentine"

// 香港天文台公历与农历对照表（2024–2100）
// https://www.hko.gov.hk/en/gts/time/calendar/text/files/T2026e.txt （替换年份可核对）
// 各年的春节、元宵、端午、七夕、中秋，按公历月 × 100 + 日记录，闰月不重复。
// 离线查表，兼容没有 Intl 中国农历支持的组件环境。表外只用公历节日。
const LUNAR_DATES: Record<number, [number, number, number, number, number]> = {
  2024: [210, 224, 610, 810, 917],
  2025: [129, 212, 531, 829, 1006],
  2026: [217, 303, 619, 819, 925],
  2027: [206, 220, 609, 808, 915],
  2028: [126, 209, 528, 826, 1003],
  2029: [213, 227, 616, 816, 922],
  2030: [203, 217, 605, 805, 912],
  2031: [123, 206, 624, 824, 1001],
  2032: [211, 225, 612, 812, 919],
  2033: [131, 214, 601, 801, 908],
  2034: [219, 305, 620, 820, 927],
  2035: [208, 222, 610, 810, 916],
  2036: [128, 211, 530, 828, 1004],
  2037: [215, 301, 618, 817, 924],
  2038: [204, 218, 607, 807, 913],
  2039: [124, 207, 527, 826, 1002],
  2040: [212, 226, 614, 814, 920],
  2041: [201, 215, 603, 803, 910],
  2042: [122, 205, 622, 822, 928],
  2043: [210, 224, 611, 811, 917],
  2044: [130, 213, 531, 731, 1005],
  2045: [217, 303, 619, 819, 925],
  2046: [206, 220, 608, 808, 915],
  2047: [126, 209, 529, 827, 1004],
  2048: [214, 228, 615, 816, 922],
  2049: [202, 216, 604, 805, 911],
  2050: [123, 206, 623, 823, 930],
  2051: [211, 225, 613, 812, 919],
  2052: [201, 215, 601, 801, 907],
  2053: [219, 305, 620, 820, 926],
  2054: [208, 222, 610, 810, 916],
  2055: [128, 211, 530, 829, 1005],
  2056: [215, 229, 617, 817, 924],
  2057: [204, 218, 606, 806, 913],
  2058: [124, 207, 625, 825, 1002],
  2059: [212, 226, 614, 814, 921],
  2060: [202, 216, 603, 802, 909],
  2061: [121, 204, 622, 821, 928],
  2062: [209, 223, 611, 811, 917],
  2063: [129, 212, 601, 801, 1006],
  2064: [217, 302, 619, 819, 925],
  2065: [205, 219, 608, 808, 915],
  2066: [126, 209, 528, 827, 1003],
  2067: [214, 228, 616, 816, 923],
  2068: [203, 217, 604, 804, 911],
  2069: [123, 206, 623, 823, 929],
  2070: [211, 225, 613, 812, 919],
  2071: [131, 214, 602, 802, 908],
  2072: [219, 304, 620, 820, 926],
  2073: [207, 221, 610, 810, 916],
  2074: [127, 210, 530, 828, 1005],
  2075: [215, 301, 617, 818, 924],
  2076: [205, 219, 606, 806, 912],
  2077: [124, 207, 624, 824, 1001],
  2078: [212, 226, 614, 814, 920],
  2079: [202, 216, 604, 803, 910],
  2080: [122, 205, 622, 821, 928],
  2081: [209, 223, 611, 811, 917],
  2082: [129, 212, 601, 731, 1006],
  2083: [217, 303, 619, 819, 926],
  2084: [206, 220, 607, 808, 914],
  2085: [126, 209, 527, 826, 1003],
  2086: [214, 228, 615, 815, 922],
  2087: [203, 217, 605, 805, 911],
  2088: [124, 207, 623, 823, 929],
  2089: [210, 224, 613, 812, 918],
  2090: [130, 213, 602, 802, 908],
  2091: [218, 304, 621, 821, 927],
  2092: [207, 221, 609, 809, 916],
  2093: [127, 210, 529, 828, 1005],
  2094: [215, 301, 617, 817, 924],
  2095: [205, 219, 606, 806, 913],
  2096: [125, 208, 624, 824, 930],
  2097: [212, 226, 614, 813, 920],
  2098: [201, 215, 604, 803, 909],
  2099: [121, 204, 623, 822, 929],
  2100: [209, 223, 612, 812, 918],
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
  const christmas = civilDay(year,12,25)
  const days: Partial<Record<HolidayId, number>> = {
    newyear: civilDay(year,1,1), national: civilDay(year,10,1),
    halloween: civilDay(year,10,31), valentine: civilDay(year,2,14),
    christmas, eve: christmas - 1, xmas: christmas,
  }
  const lunar = LUNAR_DATES[year]
  if (lunar) {
    const [spring, lantern, dragon, qixi, moon] = lunar.map(md => civilDay(year, Math.floor(md / 100), md % 100))
    Object.assign(days, { spring, reunion: spring - 1, firstday: spring, lantern, dragon, qixi, moon })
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

// 同一份假期表供自动换装和手动主题使用。这里的首尾日期不包含提前换装的 3 天。
function holidayPeriods(year: number, schedules?: Schedules) {
  const holidays = festivalDays(year)
  const breaks = schedules?.[year] ?? builtIn[year] ?? estimatedBreaks(year)
  return (Object.keys(holidays) as HolidayId[]).map(id => {
    const anchor = holidays[id]!
    // 经典春节主题沿用整段假期。「开门迎福」从初一开始，跟随同步后的假期末日。
    const [first, last] = id === "firstday" ? [0, breaks.spring[1]] : breaks[id as BreakId] ?? [0, 0]
    return { id, anchor, start: anchor + first, end: anchor + last }
  })
}

// 固定主题只关注自己的假期。连休时不受自动换装的优先顺序影响，年底还要检查下个元旦。
export function fixedGreeting(id: HolidayId, date: Date, schedules?: Schedules) {
  const year = date.getFullYear()
  const today = civilDay(year, date.getMonth() + 1, date.getDate())
  if (Number.isFinite(today)) {
    for (const y of [year, year + 1]) {
      const period = holidayPeriods(y, schedules).find(p => p.id === id)
      if (!period || today > period.end) continue
      const visible = today >= period.start
      return { visible, change: localMidnight(visible ? period.end + 1 : period.start) }
    }
  }
  return { visible: false, change: null }
}

// 一个主题年从上年 12 月 26 日开始，包含元旦预热，结束于当年圣诞节。
export function themePlan(year: number, schedules?: Schedules): ThemeRun[] {
  const saved = schedules?.[year]
  const cached = !saved && localPlans.get(year)
  if (cached) return cached
  const active = new Map<number, { id: HolidayId; priority: number }>()
  for (const {id, anchor, start, end} of holidayPeriods(year, schedules)) {
    // 圣诞与春节沿用原来的三天预热。只在前夜和正日切换场景，避免重复提前三天。
    const isScene = id === "eve" || id === "xmas" || id === "reunion" || id === "firstday"
    const from = isScene ? start : start - 3
    const through = id === "christmas" || id === "spring" ? anchor - 2 : end
    for (let day = from; day <= through; day++) {
      // 情人节预热不抢春节、元宵。2 月 14 日遇除夕、初一或元宵正日时优先农历节日。
      // 中秋与国庆仍先过最近的正日，之后继续长假，同日优先中秋。
      const priority = id === "valentine" ? (day === anchor ? 0 : 200)
        : day === anchor ? -1 : day < anchor ? anchor - day : 100 + day - anchor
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
