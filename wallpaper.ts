// 组件壁纸：图片来源（相册）与系统颜色渐变两种，统一在这里解析。
import type { CompanionSettings, WallpaperKind } from "./domain"
import { hasCustomWallpaper } from "./assets"

export const DEFAULT_GRADIENT_TOP = "#0A84FF"
export const DEFAULT_GRADIENT_BOTTOM = "#5856D6"

// 把 ColorPicker 返回的颜色统一转成 #RRGGBB 存盘。
// 兼容："#RGB" / "#RRGGBB" / "rgb(a)(...)" / 系统关键字 / RGBAColor 对象（r,g,b 为 0~1）
const COLOR_KEYWORDS: Record<string, string> = {
  black: "#000000", white: "#FFFFFF", gray: "#8E8E93", grey: "#8E8E93",
  darkgray: "#555555", lightgray: "#AAAAAA", clear: "#000000",
  red: "#FF3B30", green: "#34C759", blue: "#007AFF", yellow: "#FFCC00",
  orange: "#FF9500", purple: "#AF52DE", pink: "#FF2D55", teal: "#30B0C7",
  cyan: "#32ADE6", indigo: "#5856D6", brown: "#A2845E", mint: "#00C7BE",
  magenta: "#FF00FF",
  systemred: "#FF3B30", systemgreen: "#34C759", systemblue: "#007AFF",
  systemorange: "#FF9500", systemyellow: "#FFCC00", systempink: "#FF2D55",
  systempurple: "#AF52DE", systemteal: "#30B0C7", systemindigo: "#5856D6",
  systembrown: "#A2845E", systemmint: "#00C7BE", systemcyan: "#32ADE6",
  accentcolor: "#007AFF",
}

function clampChannel(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)))
}

function channelsToHex(r: number, g: number, b: number): string {
  return "#" + [r, g, b].map(v => clampChannel(v).toString(16).padStart(2, "0")).join("").toUpperCase()
}

export function colorToHex(value: unknown): string {
  if (typeof value === "string") {
    const raw = value.trim()
    if (!raw) return ""
    const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw)
    if (hex) {
      const body = hex[1].length === 3 ? hex[1].split("").map(c => c + c).join("") : hex[1]
      return `#${body.toUpperCase()}`
    }
    const rgb = /^rgba?\(\s*([\d.]+)\s*[,\s]+\s*([\d.]+)\s*[,\s]+\s*([\d.]+)/i.exec(raw)
    if (rgb) return channelsToHex(Number(rgb[1]), Number(rgb[2]), Number(rgb[3]))
    return COLOR_KEYWORDS[raw.toLowerCase()] ?? ""
  }
  if (value && typeof value === "object") {
    const source = ((value as any).color && typeof (value as any).color === "object" ? (value as any).color : value) as any
    const r = source.r ?? source.red
    const g = source.g ?? source.green
    const b = source.b ?? source.blue
    if ([r, g, b].every(n => typeof n === "number" && Number.isFinite(n))) {
      // RGBAColor 用 0~1 浮点，其它对象可能是 0~255
      const scale = Math.max(r, g, b) <= 1 ? 255 : 1
      return channelsToHex(r * scale, g * scale, b * scale)
    }
    if (typeof source.toHex === "function") {
      const hex = colorToHex(source.toHex())
      if (hex) return hex
    }
  }
  return ""
}

// 当前生效的壁纸类型。兼容早期只有 customWallpaperEnabled 开关的版本。
export function resolveWallpaperKind(settings: CompanionSettings): WallpaperKind {
  if (settings.wallpaperKind === "photo" || settings.wallpaperKind === "color" || settings.wallpaperKind === "none") {
    return settings.wallpaperKind
  }
  return settings.customWallpaperEnabled && hasCustomWallpaper() ? "photo" : "none"
}

// 上下渐变（顶部 → 底部），直接作为 ShapeStyle / widgetBackground 使用
export function wallpaperGradient(top?: string, bottom?: string): any {
  return {
    colors: [top || DEFAULT_GRADIENT_TOP, bottom || DEFAULT_GRADIENT_BOTTOM],
    startPoint: "top",
    endPoint: "bottom",
  }
}

function channelLuminance(value: number): number {
  const s = Math.min(255, Math.max(0, value)) / 255
  return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
}

export function colorLuminance(hex: string): number {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex.trim())
  if (!match) return 0
  const value = parseInt(match[1], 16)
  const r = channelLuminance((value >> 16) & 0xff)
  const g = channelLuminance((value >> 8) & 0xff)
  const b = channelLuminance(value & 0xff)
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

// 浅色渐变 → 用深色文字；深色渐变 → 用白色文字
export function isLightGradient(top?: string, bottom?: string): boolean {
  const a = colorLuminance(top || DEFAULT_GRADIENT_TOP)
  const b = colorLuminance(bottom || DEFAULT_GRADIENT_BOTTOM)
  return (a + b) / 2 > 0.55
}
