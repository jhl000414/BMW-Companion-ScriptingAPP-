import { fetch } from "scripting"
import { AUTH_SERVICE_HOST } from "./compat-config"
import { scriptKeyNamespace } from "./storage"

// —— 第三方登录辅助服务（非 BMW 官方）——
// 宝马新版登录协议加了风控 / 滑块 / nonce（x-login-nonce），脚本无法直连登录；
// 该服务由第三方（与 BMWxiaozujian.js 共用）代为完成这些步骤，脚本只负责：
//   发短信（/api/auth/send-sms）→ 提交验证码（/api/auth/login-sms）→ 刷新（/api/auth/refresh）。
// 拿到 access_token 之后，车辆数据等仍然直连宝马官方服务器（myprofile.bmw.com.cn）。
// 注意：手机号、短信验证码、登录凭证会经过该服务，因此登录前单独征得用户同意。

export interface AuthServiceGrant {
  refreshToken: string
  gcid: string
}

export interface AuthServiceTokens {
  accessToken: string
  refreshToken?: string
  expiresInSeconds?: number
}

interface AuthServiceEnvelope {
  ok?: unknown
  message?: unknown
  ticket?: unknown
  refreshToken?: unknown
  refresh_token?: unknown
  gcid?: unknown
  access_token?: unknown
  accessToken?: unknown
  expires_in?: unknown
  expiresIn?: unknown
}

// —— 同意记录 ——
const NS = scriptKeyNamespace()
export const LOGIN_CONSENT_KEY = `bmw.companion.v2.${NS}.nonceConsent`
const SHARED = { shared: true }

export function getLoginDisclosure(): { providerId: string; host: string; message: string } {
  return {
    providerId: "auth-service",
    host: AUTH_SERVICE_HOST,
    message:
      "登录与令牌刷新需要连接第三方登录辅助服务（非 BMW 官方，地址 106.53.206.145）代为完成短信验证与刷新，过程中会把手机号、短信验证码和登录凭证发送到该服务，可能留下访问记录。",
  }
}

export interface LoginConsentRecord {
  schemaVersion: 1
  providerId: string
  disclosureVersion: 2
  acceptedAt: string
  acceptedHost: string
  dataClasses: ["mobile", "sms-code", "refresh-token", "ip-and-request-metadata"]
}

export function loadLoginConsent(): LoginConsentRecord | null {
  const disclosure = getLoginDisclosure()
  const value = Storage.get<LoginConsentRecord>(LOGIN_CONSENT_KEY, SHARED)
  if (!value ||
      value.schemaVersion !== 1 ||
      value.providerId !== disclosure.providerId ||
      value.disclosureVersion !== 2 ||
      value.acceptedHost !== disclosure.host) return null
  return value
}

export function grantLoginConsent(): LoginConsentRecord {
  const disclosure = getLoginDisclosure()
  const record: LoginConsentRecord = {
    schemaVersion: 1,
    providerId: disclosure.providerId,
    disclosureVersion: 2,
    acceptedAt: new Date().toISOString(),
    acceptedHost: disclosure.host,
    dataClasses: ["mobile", "sms-code", "refresh-token", "ip-and-request-metadata"],
  }
  Storage.set(LOGIN_CONSENT_KEY, record, SHARED)
  return record
}

// —— 接口调用 ——
function serviceRejection(code: string, envelope: AuthServiceEnvelope): Error {
  const error = new Error(code) as Error & { serverMessage?: string }
  if (typeof envelope.message === "string" && envelope.message.trim()) {
    error.serverMessage = envelope.message.trim().slice(0, 120)
    console.warn(`登录辅助服务拒绝（${code}）：${error.serverMessage}`)
  }
  return error
}

async function authServicePost(
  path: string,
  body: Record<string, unknown>,
  operation: string,
): Promise<AuthServiceEnvelope> {
  let response
  try {
    response = await fetch(`${AUTH_SERVICE_HOST}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(body),
      timeout: 20,
      debugLabel: `BMW auth service ${path}`,
    })
  } catch (error) {
    console.warn(`登录辅助服务连接失败：${error instanceof Error ? error.message : String(error)}`)
    throw new Error("AUTH_SERVICE_UNREACHABLE")
  }
  const text = await response.text()
  if (text.length > 200_000) throw new Error("AUTH_SERVICE_RESPONSE_TOO_LARGE")
  let value: AuthServiceEnvelope
  try {
    value = JSON.parse(text) as AuthServiceEnvelope
  } catch {
    throw new Error(`AUTH_SERVICE_NON_JSON_${response.status}`)
  }
  if (!response.ok) {
    throw serviceRejection(`${operation}_REJECTED`, value)
  }
  return value
}

// 发送短信验证码，返回服务端签发的 ticket（提交验证码时回传）
export async function sendLoginSmsCode(phone: string): Promise<string> {
  const value = await authServicePost("/api/auth/send-sms", { phone }, "SMS_REQUEST")
  if (value.ok !== true || typeof value.ticket !== "string" || !value.ticket) {
    throw serviceRejection("SMS_REQUEST_REJECTED", value)
  }
  return value.ticket
}

// 提交短信验证码，换取 refreshToken + gcid
export async function loginWithSmsCode(ticket: string, code: string): Promise<AuthServiceGrant> {
  const value = await authServicePost("/api/auth/login-sms", { ticket, code }, "LOGIN")
  const refreshToken = typeof value.refreshToken === "string"
    ? value.refreshToken
    : typeof value.refresh_token === "string" ? value.refresh_token : ""
  const gcid = typeof value.gcid === "string" ? value.gcid : ""
  if (value.ok !== true || !refreshToken || !gcid) {
    throw serviceRejection("LOGIN_REJECTED", value)
  }
  return { refreshToken, gcid }
}

// 用 refresh_token 换 access_token（nonce 由服务端计算）
export async function refreshAccessToken(refreshToken: string, gcid: string): Promise<AuthServiceTokens> {
  const value = await authServicePost("/api/auth/refresh", { refresh_token: refreshToken, gcid }, "REFRESH")
  const accessToken = typeof value.access_token === "string"
    ? value.access_token
    : typeof value.accessToken === "string" ? value.accessToken : ""
  if (value.ok !== true || !accessToken) {
    throw serviceRejection("AUTH_REFRESH_REJECTED", value)
  }
  const nextRefresh = typeof value.refresh_token === "string"
    ? value.refresh_token
    : typeof value.refreshToken === "string" ? value.refreshToken : undefined
  const rawExpires = value.expires_in ?? value.expiresIn
  const expiresInSeconds = typeof rawExpires === "number" && Number.isFinite(rawExpires) ? rawExpires : undefined
  return { accessToken, refreshToken: nextRefresh, expiresInSeconds }
}
