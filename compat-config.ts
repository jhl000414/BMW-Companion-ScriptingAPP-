export const BMW_CLIENT = {
  version: "5.14.0",
  build: "58417",
  userAgent: "ios(17.6.1);bmw;5.14.0(58417);cn",
  dartUserAgent: "Dart/3.2 (dart:io)",
} as const

export const BMW_HOST = "https://myprofile.bmw.com.cn"

// Bimmer 3.0.1 的匿名 Approov 接口：只用于获取 BMW 风控 token，
// 不接收手机号、短信验证码或 BMW 登录凭证。
export const BIMMER_API_HOST = "https://projectb-api.widgetc.cn"

export const BMW_HEADERS: Record<string, string> = {
  "content-type": "application/json; charset=utf-8",
  "accept": "application/json",
  "x-user-agent": BMW_CLIENT.userAgent,
  "accept-language": "zh-CN",
  "user-agent": BMW_CLIENT.dartUserAgent,
}

// 车联网接口用 x-user-agent 里的品牌标识（bmw / mini）过滤车辆数据。
// MINI 与宝马共用同一套 eadrax 接口，只是品牌标识不同（App 版本相同）。
// 版本号与 BMW_CLIENT 保持一致，避免改版本时漏改。
export function brandUserAgent(brand: "BMW" | "MINI"): string {
  return `ios(17.6.1);${brand === "MINI" ? "mini" : "bmw"};${BMW_CLIENT.version}(${BMW_CLIENT.build});cn`
}
