import type { HolidayId } from "./holiday-calendar"

// 车况刷新时重绘。每格代表约 10%，原始数字单独展示。缺少百分比时不画，避免把未知显示成空油箱。
export function meterSVG(id: HolidayId, percent: number | undefined, light = false): string {
  if (percent == null || !Number.isFinite(percent) || percent < 0 || percent > 100) return ""
  const count = percent === 0 ? 0 : percent === 100 ? 10 : Math.min(9, Math.max(1, Math.round(percent / 10)))
  const string = id === "christmas" || id === "spring"
  const cord = string ? `<path d="M0 1Q34 7 69 1Q104 7 138 1" fill="none" stroke="${light ? "#8d7047" : "#d1b77d"}" stroke-width=".7"/>` : ""
  const colors = light
    ? ["#c72934", "#006649", "#aa5900", "#b52331", "#007456", "#126794"]
    : ["#ff6857", "#ffda6d", "#73ebbb", "#ffc86d", "#ff7358", "#90effe"]
  let cells = ""
  for (let i = 0; i < 10; i++) {
    const x = 6 + i * 14
    const t = (x % 69) / 69
    const y = string ? 6.4 + t * (1 - t) * 12 : 7.5
    const on = id === "moon" ? percent / 10 > i : i < count
    // 浅色模式下未亮的图案统一用蓝灰色，保留各自轮廓和细节。
    const ink = (night: string, day: string, idle = "#566779") => !light ? night : on ? day : idle
    let art: string
    switch (id) {
      case "christmas":
        art = `<path d="M-1.3 -5.5H1.3V-2H-1.3Z" fill="${ink("#fee3a1", "#765024")}"/><ellipse rx="3.2" ry="3.6" fill="${light && !on ? "#566779" : colors[i % colors.length]}"/><circle cx="-.9" cy="-1" r="1.25" fill="${ink("#fffbcb", "#fff5cc", "#d7dfeb")}"/>`
        break
      case "spring":
        art = `<path d="M-2 -5.4H2V-3H-2ZM-2 3H2V4H-2ZM-.7 4H.7V6H-.7Z" fill="${ink("#ffdd85", "#955310")}"/><ellipse rx="5.2" ry="3.9" fill="${ink("#ff673c", "#aa1228")}"/><ellipse rx="2.8" ry="3.9" stroke="${ink("#ffdc80", "#ffbd53", "#c4ccda")}" stroke-width=".8" fill="${ink("#ffab4a", "#e7391e", "#8390a1")}"/>`
        break
      case "lantern":
        art = `<path d="M-5 -4L0 -6L5 -4L3 5H-3Z" fill="${ink("#ff8d48", "#c03816")}"/><path d="M-3 4L0 -3L3 4Z" fill="${ink("#fff9b7", "#ffcf65", "#c4ccda")}"/>`
        break
      case "moon": {
        // 每个月盘独立显示该格的精确进度，例如 48% 为四轮满月加一轮八成亮的月亮。
        const fraction = Math.max(0, Math.min(1, percent / 10 - i))
        const radius = Math.abs(5 - 10 * fraction)
        art = `<circle r="5" fill="${ink("#515978", "#bdc8d8")}"/>`
        if (fraction > 0) art += `<path d="M0 -5A5 5 0 0 1 0 5A${radius} 5 0 0 ${fraction > 0.5 ? 1 : 0} 0 -5Z" fill="${ink("#ffe6a0", "#ab5b00")}"/>`
        break
      }
      case "dragon":
        art = `<path d="M-6 0Q-3 -6 0 -2T6 -3Q3 4 0 1T-6 0M-6 4Q-3 -2 0 2T6 1Q3 8 0 5T-6 4" fill="${ink("#9cf2c6", "#006a51")}"/>`
        break
      case "halloween":
        art = `<path d="M0 0Q-2 -5 2 -6" stroke="${ink("#d2ee71", "#165638")}" stroke-width="1.8" fill="none"/><ellipse cy="1" rx="5.6" ry="4.5" fill="${ink("#ffa12f", "#d55400")}"/><path d="M-4 -1L-1 0L-3 1ZM4 -1L1 0L3 1ZM-3 2Q0 5 3 2Z" fill="${ink("#2b1938", "#2b1938", "#e2e8f1")}"/>`
        break
      case "national":
        art = `<path d="M0 -6L1.7 -2L6 -1.7L2.8 1.1L3.7 5.4L0 3L-3.7 5.4L-2.8 1.1L-6 -1.7L-1.7 -2Z" fill="${ink("#ffda6a", "#bc1829")}"/>`
        break
      case "newyear":
        art = `<path d="M-5.5 0H5.5M0 -5.5V5.5M-4 -4L4 4M-4 4L4 -4" stroke="${i % 2 ? ink("#84edff", "#085d8a") : ink("#ffc470", "#994700")}" stroke-width="1.5" stroke-linecap="round"/><circle r="1.8" fill="${ink("white", "#ffbe50", "#a5afbd")}"/>`
        break
    }
    const glow = on ? '<circle r="6.5" fill="#ffe391" opacity=".11"/><circle r="5" fill="#ffd67b" opacity=".14"/>' : ""
    cells += `<g transform="translate(${x},${y.toFixed(2)})" opacity="${on ? 1 : light ? 0.40 : 0.30}">${glow}${art}</g>`
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="414" height="48" viewBox="0 0 138 16">${cord}${cells}</svg>`
}
