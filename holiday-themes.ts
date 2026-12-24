import type { HolidayId } from "./holiday-calendar"
import type { CompanionSettings } from "./domain"

export const HOLIDAYS = {
  christmas: { name: "圣诞节", title: "松林初雪", greeting: "圣诞快乐", accent: "#ffdb92", base: "#062131", glow: "#358486", dayAccent: "#09644e", dayBase: "#f1faff", dayGlow: "#fff5da" },
  eve: { name: "平安夜", title: "平安钟声", greeting: "平安夜快乐", accent: "#ffdb86", base: "#092235", glow: "#315e85", dayAccent: "#095690", dayBase: "#e6f5ff", dayGlow: "#ffefcc" },
  xmas: { name: "圣诞节", title: "树下的礼物", greeting: "圣诞快乐", accent: "#ffdd90", base: "#390e1b", glow: "#962e31", dayAccent: "#9d1623", dayBase: "#fff3e3", dayGlow: "#ffd3b1" },
  spring: { name: "春节", title: "金灯迎春", greeting: "新春大吉", accent: "#ffdd8e", base: "#410d1c", glow: "#be2b21", dayAccent: "#a82323", dayBase: "#fff5e9", dayGlow: "#ffedb0" },
  reunion: { name: "除夕", title: "守岁团圆", greeting: "除夕安康", accent: "#ffd480", base: "#49131b", glow: "#a0331c", dayAccent: "#a53422", dayBase: "#fdf0df", dayGlow: "#ffce93" },
  firstday: { name: "春节", title: "开门迎福", greeting: "新春大吉", accent: "#ffe383", base: "#890619", glow: "#bf2813", dayAccent: "#b11f0b", dayBase: "#fff1ce", dayGlow: "#ffc87d" },
  lantern: { name: "元宵节", title: "上元灯海", greeting: "元宵喜乐", accent: "#ffcb89", base: "#290f29", glow: "#903254", dayAccent: "#a0204b", dayBase: "#fff3f7", dayGlow: "#fff0bd" },
  dragon: { name: "端午节", title: "碧水竞渡", greeting: "端午安康", accent: "#bbedad", base: "#042d2d", glow: "#008b81", dayAccent: "#006355", dayBase: "#e9fbf3", dayGlow: "#fff3c9" },
  moon: { name: "中秋节", title: "海上明月", greeting: "中秋团圆", accent: "#ffdd98", base: "#111631", glow: "#465da4", dayAccent: "#344e91", dayBase: "#f1f4ff", dayGlow: "#ffe9c8" },
  national: { name: "国庆节", title: "华灯璀璨", greeting: "欢度国庆", accent: "#ffdb83", base: "#500e1a", glow: "#ad1c2a", dayAccent: "#a6171b", dayBase: "#fff5e3", dayGlow: "#ffe9cb" },
  halloween: { name: "万圣节", title: "南瓜之夜", greeting: "万圣奇夜", accent: "#ffbd69", base: "#201433", glow: "#693c9b", dayAccent: "#673696", dayBase: "#f7f2ff", dayGlow: "#ffcf97" },
  newyear: { name: "元旦", title: "零点烟火", greeting: "新年快乐", accent: "#b5e6ff", base: "#081b3a", glow: "#235699", dayAccent: "#145c96", dayBase: "#eef8ff", dayGlow: "#fce1d6" },
  qixi: { name: "七夕", title: "鹊桥相会", greeting: "七夕快乐", accent: "#ffd9ae", base: "#171637", glow: "#594190", dayAccent: "#55459f", dayBase: "#f3f0ff", dayGlow: "#f4dcea" },
  valentine: { name: "情人节", title: "玫瑰情书", greeting: "情人节快乐", accent: "#ffcbaf", base: "#330f21", glow: "#8c2144", dayAccent: "#a21c3f", dayBase: "#fff3ef", dayGlow: "#ffc8d5" },
} as const satisfies Record<HolidayId, { name: string; title: string; greeting: string; accent: string; base: string; glow: string; dayAccent: string; dayBase: string; dayGlow: string }>

export const HOLIDAY_IDS = Object.keys(HOLIDAYS) as HolidayId[]
export type HolidayStyle = typeof HOLIDAYS[HolidayId]

// 同一节日可以有多套画面。Widget.preview 以显示文字为键，必须带上具体主题名。
export function holidayLabel(id: HolidayId): string {
  const { name, title } = HOLIDAYS[id]
  return `${name} · ${title}`
}

export const DEFAULT_FIXED_THEME: HolidayId = "christmas"

export function isHolidayId(value: unknown): value is HolidayId {
  return typeof value === "string" && HOLIDAY_IDS.includes(value as HolidayId)
}

// 预览中的「跟随当前设置」沿用桌面选择。仅自动模式主动同步假期表。
export function holidayMode(
  settings: Pick<CompanionSettings, "holidayThemesEnabled" | "holidayThemesAutomatic" | "fixedHolidayTheme">,
  preview?: string,
): HolidayId | "auto" | null {
  if (preview === "normal") return null
  if (isHolidayId(preview)) return preview
  if (settings.holidayThemesEnabled === false) return null
  if (settings.holidayThemesAutomatic !== false) return "auto"
  return isHolidayId(settings.fixedHolidayTheme) ? settings.fixedHolidayTheme : DEFAULT_FIXED_THEME
}
