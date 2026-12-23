export const BMW_CLIENT = {
  version: "5.14.0",
  build: "58417",
  userAgent: "ios(17.6.1);bmw;5.14.0(58417);cn",
  dartUserAgent: "Dart/3.2 (dart:io)",
} as const

export const BMW_HOST = "https://myprofile.bmw.com.cn"

// 第三方登录辅助服务（非 BMW 官方，与 BMWxiaozujian.js 共用）：服务端代为完成
// 官方登录协议里的风控 / 滑块 / nonce 计算；车辆数据仍直连 BMW_HOST。
export const AUTH_SERVICE_HOST = "https://106.53.206.145"

export const BMW_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "accept": "application/json",
  "x-user-agent": BMW_CLIENT.userAgent,
  "accept-language": "zh-CN",
  "user-agent": BMW_CLIENT.dartUserAgent,
  // 新版登录辅助服务要求宝马请求也携带 x-app-key（与 BMWxiaozujian.js 1.0.54 一致）
  "x-app-key": "lsp-k-65cc466642fa3d55",
}

// 车联网接口用 x-user-agent 里的品牌标识（bmw / mini）过滤车辆数据。
// MINI 与宝马共用同一套 eadrax 接口，只是品牌标识不同（App 版本相同）。
// 版本号与 BMW_CLIENT 保持一致，避免改版本时漏改。
export function brandUserAgent(brand: "BMW" | "MINI"): string {
  return `ios(17.6.1);${brand === "MINI" ? "mini" : "bmw"};${BMW_CLIENT.version}(${BMW_CLIENT.build});cn`
}
