import { fetch } from "scripting"
import { BIMMER_API_HOST, BMW_HOST } from "./compat-config"
import { scriptKeyNamespace } from "./storage"

// —— 登录：Bimmer 3.0.1 Approov + 直连 BMW 官方 ——
// 登录、发送短信、刷新 token 都直接请求 myprofile.bmw.com.cn；
// 只有获取匿名 Approov 风控 token 时才连接 projectb-api.widgetc.cn，
// 该请求不包含手机号、短信验证码或 BMW 登录凭证。
// 旧版第三方服务（106.53.206.145）不再参与登录。

const BIMMER_APP_VERSION = "3.0.1"
const BIMMER_APP_VERSION_CODE = "3000101"
const BIMMER_BOOT_PATH = `/v1/app/boot?platform=android&version=${BIMMER_APP_VERSION}&versionCode=${BIMMER_APP_VERSION_CODE}`
const BIMMER_APPROOV_PATH = "/v1/mybmw/approov"
const BIMMER_HTTP_USER_AGENT = "okhttp/4.12.0"
const BIMMER_OAUTH_USER_AGENT = "android(29);bmw;6.11.1(56327);cn"
// 从 Bimmer 3.0.1 的本地字节数组还原；仅用于计算 Approov 请求签名和响应解密。
const BIMMER_READ_KEY = "pb-approov-read-QmkXdr23EUybw3yjKp0Gv8ICup8"
// boot 接口不可用时的最后兜底 x/correlation 对。
const BIMMER_FALLBACK_X = "2cbf8bfb3e1dcbb5951d2d0421476879de1695df0d1a26e560e494ff04e12f5c;292255a6-e6e7-4d3a-a22e-c0a47b7b144f"

export interface AuthServiceGrant {
  refreshToken: string
  gcid: string
  accessToken?: string
  expiresInSeconds?: number
}

export interface AuthServiceTokens {
  accessToken: string
  refreshToken?: string
  expiresInSeconds?: number
}

interface RawTokenData {
  access_token?: unknown
  refresh_token?: unknown
  gcid?: unknown
  expires_in?: unknown
}

interface BimmerXPair {
  x: string
  correlation: string
}

interface CaptchaChallenge {
  verifyId: string
  mobile: string
}

// —— 同意记录 ——
const NS = scriptKeyNamespace()
export const LOGIN_CONSENT_KEY = `bmw.companion.v2.${NS}.nonceConsent`
const SHARED = { shared: true }

export function getLoginDisclosure(): { providerId: string; host: string; message: string } {
  return {
    providerId: "bimmer-approov",
    host: BIMMER_API_HOST,
    message:
      "登录与刷新 token 需要向 Bimmer（projectb-api.widgetc.cn，非 BMW 官方）请求匿名 Approov 风控 token；该请求不会发送手机号、短信验证码或 BMW 登录凭证。手机号、短信验证码、登录与刷新请求仍直接发送给宝马官方。Bimmer 接口仍能看到 IP 与请求元数据。",
  }
}

export interface LoginConsentRecord {
  schemaVersion: 1
  providerId: string
  disclosureVersion: 2
  acceptedAt: string
  acceptedHost: string
  dataClasses: ["ip-and-request-metadata"]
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
    dataClasses: ["ip-and-request-metadata"],
  }
  Storage.set(LOGIN_CONSENT_KEY, record, SHARED)
  return record
}

function dataFromString(value: string): Data {
  const data = Data.fromString(value)
  if (!data) throw new Error("DATA_ENCODING_FAILED")
  return data
}

function randomHex(byteCount: number): string {
  return Crypto.generateSymmetricKey(byteCount * 8).toHexString().slice(0, byteCount * 2)
}

function hmacSHA256Hex(key: string, message: string): string {
  return Crypto.hmacSHA256(dataFromString(message), dataFromString(key)).toHexString()
}

function requireSuccessData<T>(value: unknown, operation: string): T {
  const result = value as { code?: unknown; data?: unknown; description?: unknown }
  if (result?.code !== 200 || result.data == null) {
    throw new Error(`${operation}_REJECTED`)
  }
  return result.data as T
}

function bmwHTTPError(status: number, value: unknown, path: string): Error {
  const description = (value as { description?: unknown } | null)?.description
  const error = new Error(`BMW_HTTP_${status}`) as Error & { serverMessage?: string }
  if (typeof description === "string" && description.trim()) {
    error.serverMessage = description.trim().slice(0, 200)
    console.warn(`BMW HTTP ${status} @ ${path}:`, error.serverMessage)
  }
  return error
}

async function fetchText(url: string, init: {
  method?: string
  headers?: Record<string, string>
  body?: string
  timeout?: number
  debugLabel?: string
}) {
  const response = await fetch(url, {
    method: init.method ?? "GET",
    headers: init.headers,
    body: init.body,
    timeout: init.timeout ?? 20,
    debugLabel: init.debugLabel,
  })
  const text = await response.text()
  if (text.length > 2_000_000) throw new Error("BMW_RESPONSE_TOO_LARGE")
  let value: unknown = null
  try {
    value = JSON.parse(text)
  } catch {
    // 留给调用方按 HTTP 状态给出可读错误。
  }
  return { response, text, value }
}

// —— Bimmer boot x/correlation ——
let bimmerXCache: { pair: BimmerXPair; expiresAt: number } | null = null

function fallbackBimmerXPair(): BimmerXPair {
  const [x, correlation] = BIMMER_FALLBACK_X.split(";")
  return { x, correlation }
}

async function getBimmerXPair(): Promise<BimmerXPair> {
  const now = Date.now()
  if (bimmerXCache && now < bimmerXCache.expiresAt) return bimmerXCache.pair
  try {
    const { response, value } = await fetchText(`${BIMMER_API_HOST}${BIMMER_BOOT_PATH}`, {
      headers: {
        "x-app-version": BIMMER_APP_VERSION,
        "user-agent": BIMMER_HTTP_USER_AGENT,
      },
      timeout: 15,
      debugLabel: "Bimmer boot",
    })
    if (response.ok && value && typeof value === "object") {
      const list = (value as { xList?: unknown }).xList
      if (Array.isArray(list) && typeof list[0] === "string" && list[0].includes(";")) {
        const [x, correlation] = list[0].split(";")
        const pair = { x, correlation }
        bimmerXCache = { pair, expiresAt: now + 30 * 60_000 }
        return pair
      }
    }
  } catch (error) {
    console.warn("Bimmer boot 获取失败，使用备用风控头：", error instanceof Error ? error.message : String(error))
  }
  const pair = fallbackBimmerXPair()
  bimmerXCache = { pair, expiresAt: now + 5 * 60_000 }
  return pair
}

// —— Bimmer 匿名 Approov token（约 60 秒有效） ——
let approovCache: { token: string; expiresAt: number } | null = null

async function getBimmerApproovToken(): Promise<string> {
  const now = Date.now()
  if (approovCache && now < approovCache.expiresAt - 5_000) return approovCache.token

  const timestamp = String(now)
  const random = randomHex(16)
  const signature = hmacSHA256Hex(
    BIMMER_READ_KEY,
    `GET\n/mybmw/approov\n${timestamp}\n${random}`,
  )
  let result: Awaited<ReturnType<typeof fetchText>>
  try {
    result = await fetchText(`${BIMMER_API_HOST}${BIMMER_APPROOV_PATH}`, {
      headers: {
        "x-pb-ts": timestamp,
        "x-pb-rnd": random,
        "x-pb-sign": signature,
        "user-agent": BIMMER_HTTP_USER_AGENT,
        "accept": "application/json",
      },
      timeout: 15,
      debugLabel: "Bimmer Approov",
    })
  } catch {
    throw new Error("BIMMER_APPROOV_UNREACHABLE")
  }
  if (!result.response.ok) throw new Error(`BIMMER_APPROOV_HTTP_${result.response.status}`)
  const payload = result.value as { data?: unknown; expiresAt?: unknown } | null
  if (!payload || typeof payload.data !== "string" || !payload.data) {
    throw new Error("BIMMER_APPROOV_RESPONSE_INVALID")
  }

  const blob = Data.fromBase64String(payload.data)
  if (!blob) throw new Error("BIMMER_APPROOV_DECRYPT_FAILED")
  const responseKey = Crypto.hmacSHA256(
    dataFromString(`resp\n${timestamp}\n${random}`),
    dataFromString(BIMMER_READ_KEY),
  )
  const plain = Crypto.decryptAESGCM(blob, responseKey)
  if (!plain) throw new Error("BIMMER_APPROOV_DECRYPT_FAILED")
  const token = plain.toDecodedString("utf8")
  if (!token) throw new Error("BIMMER_APPROOV_DECRYPT_FAILED")

  const expiresAt = Number(payload.expiresAt)
  approovCache = {
    token,
    expiresAt: Number.isFinite(expiresAt) && expiresAt > now ? expiresAt : now + 50_000,
  }
  return token
}

async function getBimmerHeaders(extra?: Record<string, string>): Promise<Record<string, string>> {
  const [approov, pair] = await Promise.all([getBimmerApproovToken(), getBimmerXPair()])
  return {
    "content-type": "application/json",
    "accept": "application/json",
    "x-user-agent": BIMMER_OAUTH_USER_AGENT,
    "approov-token": approov,
    "x": pair.x,
    "x-correlation-id": pair.correlation,
    "bmw-correlation-id": pair.correlation,
    "accept-language": "zh-CN",
    "x-raw-locale": "zh-CN",
    "user-agent": BIMMER_HTTP_USER_AGENT,
    ...extra,
  }
}

async function bmwRequest(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: string },
): Promise<unknown> {
  const headers = await getBimmerHeaders(init.headers)
  let result: Awaited<ReturnType<typeof fetchText>>
  try {
    result = await fetchText(`${BMW_HOST}${path}`, {
      method: init.method ?? "GET",
      headers,
      body: init.body,
      timeout: 25,
      debugLabel: `BMW ${path}`,
    })
  } catch {
    throw new Error("BIMMER_BMW_UNREACHABLE")
  }
  const { response, text, value } = result
  if (!response.ok) throw bmwHTTPError(response.status, value, path)
  if (value == null) throw new Error(`BMW_NON_JSON_${response.status}`)
  return value
}

// —— 滑块验证码（Bimmer 3.0.1 与旧版直连登录共用） ——
function randomCaptchaX(): string {
  return (0.05 + Math.random() * 0.8).toFixed(2)
}

function findCaptchaPosition(base64: string): string {
  if (base64.length > 2_000_000) throw new Error("CAPTCHA_IMAGE_TOO_LARGE")
  const image = UIImage.fromBase64String(base64)
  if (!image) throw new Error("CAPTCHA_IMAGE_INVALID")
  try {
    if (typeof (image as any).getPixelData === "function") {
      return findCaptchaPositionFromPixels(image)
    }
    if (typeof (image as any).pixelColor === "function") {
      return findCaptchaPositionBySampling(image)
    }
  } catch (error) {
    console.warn("验证码像素识别失败，使用随机位置兜底：", error instanceof Error ? error.message : String(error))
  }
  return randomCaptchaX()
}

const CAPTCHA_BLOCK_WIDTH = 15
const CAPTCHA_BLOCK_HEIGHT = 75
const CAPTCHA_TARGET = [220, 230, 221]
const CAPTCHA_TOLERANCE = 15

function captchaColorMatches(r: number, g: number, b: number): boolean {
  return Math.abs(r - CAPTCHA_TARGET[0]) <= CAPTCHA_TOLERANCE &&
    Math.abs(g - CAPTCHA_TARGET[1]) <= CAPTCHA_TOLERANCE &&
    Math.abs(b - CAPTCHA_TARGET[2]) <= CAPTCHA_TOLERANCE
}

function findCaptchaPositionFromPixels(image: UIImage): string {
  const pixelData = image.getPixelData()
  if (!pixelData) throw new Error("CAPTCHA_IMAGE_INVALID")
  const bytes = pixelData.data.toUint8Array()
  if (!bytes) throw new Error("CAPTCHA_IMAGE_INVALID")

  const { width, height } = pixelData
  if (width < 50 || height < 75 || width > 2_000 || height > 2_000 || bytes.length !== width * height * 4) {
    throw new Error("CAPTCHA_IMAGE_DIMENSIONS_INVALID")
  }
  const matchesTarget = (x: number, y: number): boolean => {
    const offset = (y * width + x) * 4
    return captchaColorMatches(bytes[offset], bytes[offset + 1], bytes[offset + 2])
  }

  for (let y = 0; y < height - CAPTCHA_BLOCK_HEIGHT; y += 1) {
    for (let x = 0; x < width - CAPTCHA_BLOCK_WIDTH; x += 1) {
      if (!matchesTarget(x, y) ||
          !matchesTarget(x + CAPTCHA_BLOCK_WIDTH - 1, y) ||
          !matchesTarget(x, y + CAPTCHA_BLOCK_HEIGHT - 1) ||
          !matchesTarget(x + CAPTCHA_BLOCK_WIDTH - 1, y + CAPTCHA_BLOCK_HEIGHT - 1) ||
          !matchesTarget(x + Math.floor(CAPTCHA_BLOCK_WIDTH / 2), y + Math.floor(CAPTCHA_BLOCK_HEIGHT / 2))) {
        continue
      }
      let found = true
      for (let dy = 0; dy < CAPTCHA_BLOCK_HEIGHT && found; dy += 1) {
        for (let dx = 0; dx < CAPTCHA_BLOCK_WIDTH; dx += 1) {
          if (!matchesTarget(x + dx, y + dy)) {
            found = false
            break
          }
        }
      }
      if (found) return ((x - 26) / width).toFixed(2)
    }
  }
  throw new Error("CAPTCHA_POSITION_NOT_FOUND")
}

function findCaptchaPositionBySampling(image: UIImage): string {
  const width = image.width
  const height = image.height
  if (width < 50 || height < 75 || width > 2_000 || height > 2_000) {
    throw new Error("CAPTCHA_IMAGE_DIMENSIONS_INVALID")
  }
  const matches = (x: number, y: number): boolean => {
    const c = image.pixelColor(x, y)
    if (!c) return false
    return captchaColorMatches(
      Math.round((c as any).r * 255),
      Math.round((c as any).g * 255),
      Math.round((c as any).b * 255),
    )
  }
  for (let y = 0; y <= height - CAPTCHA_BLOCK_HEIGHT; y += 4) {
    for (let x = 0; x <= width - CAPTCHA_BLOCK_WIDTH; x += 4) {
      if (!matches(x, y)) continue
      let ox = x
      while (ox > 0 && ox > x - 20 && matches(ox - 1, y)) ox--
      let oy = y
      while (oy > 0 && oy > y - 80 && matches(ox, oy - 1)) oy--
      if (!matches(ox + CAPTCHA_BLOCK_WIDTH - 1, oy) ||
          !matches(ox, oy + CAPTCHA_BLOCK_HEIGHT - 1) ||
          !matches(ox + CAPTCHA_BLOCK_WIDTH - 1, oy + CAPTCHA_BLOCK_HEIGHT - 1) ||
          !matches(ox + Math.floor(CAPTCHA_BLOCK_WIDTH / 2), oy + Math.floor(CAPTCHA_BLOCK_HEIGHT / 2))) {
        continue
      }
      let full = true
      for (let dy = 0; dy < CAPTCHA_BLOCK_HEIGHT && full; dy += 1) {
        for (let dx = 0; dx < CAPTCHA_BLOCK_WIDTH; dx += 1) {
          if (!matches(ox + dx, oy + dy)) {
            full = false
            break
          }
        }
      }
      if (full) return ((ox - 26) / width).toFixed(2)
    }
  }
  throw new Error("CAPTCHA_POSITION_NOT_FOUND")
}

async function createAndVerifyCaptcha(mobile: string): Promise<CaptchaChallenge> {
  const deadline = Date.now() + 30_000
  let lastError: unknown
  while (Date.now() < deadline) {
    try {
      const created = await bmwRequest("/eadrax-coas/v2/cop/create-captcha", {
        method: "POST",
        body: JSON.stringify({ mobile, brand: "BMW" }),
      })
      const result = requireSuccessData<{ verifyId?: unknown; backGroundImg?: unknown }>(created, "CAPTCHA_CREATE")
      if (typeof result.verifyId !== "string" || typeof result.backGroundImg !== "string") {
        throw new Error("CAPTCHA_CONTRACT_INVALID")
      }
      const position = findCaptchaPosition(result.backGroundImg)
      const verified = await bmwRequest("/eadrax-coas/v2/cop/verify-captcha", {
        method: "POST",
        body: JSON.stringify({ position, verifyId: result.verifyId, mobile }),
      })
      if ((verified as { code?: unknown }).code !== 200) throw new Error("CAPTCHA_VERIFY_REJECTED")
      return { verifyId: result.verifyId, mobile }
    } catch (error) {
      lastError = error
      console.warn("验证码尝试失败：", error instanceof Error ? error.message : String(error))
    }
  }
  throw lastError ?? new Error("CAPTCHA_VERIFY_REJECTED")
}

export async function sendLoginSmsCode(phone: string): Promise<string> {
  if (!/^86\d{11}$/.test(phone)) throw new Error("MOBILE_INVALID")
  const captcha = await createAndVerifyCaptcha(phone)
  const deviceId = Crypto.md5(dataFromString(phone)).toHexString()
  const value = await bmwRequest("/eadrax-coas/v1/cop/message", {
    method: "POST",
    body: JSON.stringify({ mobile: phone, deviceId, verifyId: captcha.verifyId }),
  })
  const data = requireSuccessData<{ otpID?: unknown }>(value, "SMS_REQUEST")
  if (typeof data.otpID !== "string" || !data.otpID) throw new Error("SMS_CHALLENGE_INVALID")
  return data.otpID
}

export async function loginWithSmsCode(
  mobile: string,
  ticket: string,
  code: string,
): Promise<AuthServiceGrant> {
  const value = await bmwRequest("/eadrax-coas/v3/login/sms", {
    method: "POST",
    body: JSON.stringify({ mobile, otpId: ticket, otpMsg: code }),
  })
  const data = requireSuccessData<RawTokenData>(value, "LOGIN")
  if (typeof data.access_token !== "string" ||
      typeof data.refresh_token !== "string" ||
      typeof data.gcid !== "string") {
    throw new Error("LOGIN_TOKEN_CONTRACT_INVALID")
  }
  const rawExpires = data.expires_in
  const expiresInSeconds = typeof rawExpires === "number" && Number.isFinite(rawExpires)
    ? rawExpires
    : 3000
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    gcid: data.gcid,
    expiresInSeconds,
  }
}

export async function refreshAccessToken(
  refreshToken: string,
  gcid: string,
  accessToken?: string,
): Promise<AuthServiceTokens> {
  const extra: Record<string, string> = {
    "content-type": "application/x-www-form-urlencoded",
  }
  if (accessToken) extra["authorization"] = `Bearer ${accessToken}`
  const value = await bmwRequest("/eadrax-coas/v3/oauth/token", {
    method: "POST",
    headers: extra,
    body: `grant_type=refresh_token&refresh_token=${encodeURIComponent(refreshToken)}`,
  })
  const root = value as RawTokenData & { data?: RawTokenData }
  const data = root.data && typeof root.data === "object" ? root.data : root
  if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
    throw new Error("AUTH_REFRESH_REJECTED")
  }
  const rawExpires = data.expires_in
  const expiresInSeconds = typeof rawExpires === "number" && Number.isFinite(rawExpires)
    ? rawExpires
    : 3000
  return {
    accessToken: data.access_token,
    refreshToken: data.refresh_token,
    expiresInSeconds,
  }
}
