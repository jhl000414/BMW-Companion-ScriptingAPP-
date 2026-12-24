import {
  Button,
  HStack,
  Image,
  List,
  Navigation,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  TextField,
  VStack,
  Widget,
  useEffect,
  useState,
} from "scripting"
import {
  fetchFirstVehicleSnapshot,
  fetchVehicleList,
  loginWithSms,
  normalizedMobile,
  requestSmsCode,
  type SmsChallenge,
  type VehicleListItem,
} from "./bmw-client"
import {
  getLoginDisclosure,
  grantLoginConsent,
  loadLoginConsent,
} from "./auth-service"
import {
  loadSession,
  removeCredentials,
  removeSession,
  saveCredentials,
  saveSession,
  type LoginMethod,
} from "./session-vault"
import { isLoginRequired, withConnectedSession } from "./refresh"
import { refreshMapSnapshot } from "./map-snapshot"
import { loadSettings, loadSnapshot, saveConnectedSnapshot, saveSettings, setRuntimeMode } from "./storage"

const ACCENT = "#166DFF"

// 运行时只提供全局 Dialog 对象（prototype 上有 alert/confirm/prompt/actionSheet），
// 并不存在全局 confirm 函数（类型声明有但运行时为 undefined）。
declare const Dialog: {
  alert(options: {
    title?: string
    message: string
  }): Promise<void>
  confirm(options: {
    title?: string
    message: string
    cancelLabel?: string
    confirmLabel?: string
  }): Promise<boolean>
}

type ConnectionState = "checking" | "connected" | "expired" | "empty" | "unavailable" | "signedOut"

type Operation = "idle" | "sendingSms" | "smsLogin" | "switching"

// 本地日期 YYYY-MM-DD（用本地时区，避免 UTC 跨日误差）
function todayDateString(): string {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`
}

function errorMessage(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error)
  // 宝马返回的可读说明优先展示（如「您的账户已被锁定，请通过忘记密码功能重置密码」）
  const serverMessage = (error as { serverMessage?: unknown } | null)?.serverMessage
  if (typeof serverMessage === "string" && serverMessage) return serverMessage
  const known: Record<string, string> = {
    MOBILE_INVALID: "请输入正确的中国大陆手机号（86 + 11 位，或 11 位手机号）。",
    SMS_CODE_INVALID: "请输入收到的短信验证码。",
    SMS_REQUEST_REJECTED: "短信验证码发送失败，请稍后重试。",
    SMS_CHALLENGE_INVALID: "短信验证码挑战异常，请重新发送。",
    LOGIN_REJECTED: "登录失败，请稍后重试。",
    LOGIN_TOKEN_CONTRACT_INVALID: "BMW 登录响应异常，请稍后重试。",
    BIMMER_APPROOV_UNREACHABLE: "无法连接 Bimmer Approov 服务，请检查网络后重试。",
    BIMMER_APPROOV_RESPONSE_INVALID: "Bimmer Approov 响应异常，请稍后重试。",
    BIMMER_APPROOV_DECRYPT_FAILED: "Bimmer Approov 响应校验失败，请稍后重试。",
    BIMMER_BMW_UNREACHABLE: "无法连接 BMW 登录服务，请检查网络后重试。",
    CAPTCHA_CREATE_REJECTED: "获取滑块验证码失败，请稍后重试。",
    CAPTCHA_CONTRACT_INVALID: "滑块验证码响应异常，请稍后重试。",
    CAPTCHA_VERIFY_REJECTED: "滑块验证失败，请稍后重试。",
    CAPTCHA_IMAGE_INVALID: "滑块验证码图片解析失败，请稍后重试。",
    CAPTCHA_IMAGE_DIMENSIONS_INVALID: "滑块验证码图片尺寸异常，请稍后重试。",
    CAPTCHA_IMAGE_TOO_LARGE: "滑块验证码图片过大，请稍后重试。",
    CAPTCHA_POSITION_NOT_FOUND: "滑块验证码识别失败，请稍后重试。",
    AUTH_SERVICE_UNREACHABLE: "登录验证服务连接失败，请检查网络后重试。",
    AUTH_SERVICE_RESPONSE_TOO_LARGE: "登录验证服务返回异常，请稍后重试。",
    VEHICLE_LIST_EMPTY: "账号下没有读取到车辆。",
    VEHICLE_NOT_FOUND: "未找到所选车辆，请重新选择车辆。",
    VEHICLE_MISMATCH: "车辆数据与所选车辆不一致，请重新选择车辆。",
    VEHICLE_STATE_INVALID: "车辆状态获取失败，请稍后重试。",
    BMW_HTTP_401: "登录已过期，请重新登录。",
    BMW_HTTP_403: "BMW 拒绝了请求（403），请稍后重试或重新登录。",
  }
  if (known[code]) return known[code]
  if (code.startsWith("BMW_HTTP_")) return `BMW 请求失败（${code.replace("BMW_HTTP_", "HTTP ")}）。`
  if (code.startsWith("BIMMER_APPROOV_HTTP_")) return `Bimmer Approov 请求失败（${code.replace("BIMMER_APPROOV_HTTP_", "HTTP ")}）。`
  return `操作失败：${code.slice(0, 120)}`
}

export function ConnectionPage() {
  const dismiss = Navigation.useDismiss()
  const [phone, setPhone] = useState(loadSettings().savedPhone ?? "")
  const [smsCode, setSmsCode] = useState("")
  const [challenge, setChallenge] = useState<SmsChallenge | null>(null)
  const [operation, setOperation] = useState<Operation>("idle")
  const [connection, setConnection] = useState<ConnectionState>(() =>
    isLoginRequired() ? "expired" : loadSession() ? "checking" : "signedOut")
  const [status, setStatus] = useState("")
  const busy = operation !== "idle"
  const loggedIn = connection === "connected"
  const checking = connection === "checking"
  const retryable = connection === "unavailable" || connection === "empty"
  const stateLabel: Record<ConnectionState, string> = {
    checking: "正在验证连接…", connected: "已登录", expired: "登录已过期，请重新登录",
    empty: "暂未找到车辆", unavailable: "暂时无法验证连接", signedOut: "尚未连接",
  }

  // 记住手机号，避免重复输入（仅本机保存）
  const persistPhone = (value: string) => {
    setPhone(value)
    saveSettings({ ...loadSettings(), savedPhone: value })
  }

  const [vehicles, setVehicles] = useState<VehicleListItem[]>([])
  const [selectedVin, setSelectedVin] = useState("")
  // 能源类型手动覆盖（自动识别失败/不准时使用，跟随当前所选车辆）
  const energyKey = selectedVin || (loadSnapshot().vin ?? loadSnapshot().localVehicleId)
  const [energyType, setEnergyType] = useState<string>(loadSettings().energyTypeOverrides?.[energyKey] ?? "auto")
  useEffect(() => {
    const key = selectedVin || (loadSnapshot().vin ?? loadSnapshot().localVehicleId)
    setEnergyType(loadSettings().energyTypeOverrides?.[key] ?? "auto")
  }, [selectedVin])
  const persistEnergyType = (value: string) => {
    setEnergyType(value)
    const settings = loadSettings()
    const overrides = { ...(settings.energyTypeOverrides ?? {}) }
    if (value === "auto") {
      delete overrides[energyKey]
    } else {
      overrides[energyKey] = value as "fuel" | "hybrid" | "electric"
    }
    saveSettings({ ...settings, energyTypeOverrides: overrides })
    Widget.reloadAll()
  }

  const showLogin = (expired: boolean) => {
    setVehicles([])
    setSelectedVin("")
    setSmsCode("")
    setChallenge(null)
    setStatus("")
    setConnection(expired ? "expired" : "signedOut")
  }

  const reloadVehicles = async () => {
    if (isLoginRequired() || !loadSession()) {
      showLogin(isLoginRequired())
      return
    }
    setStatus("")
    setConnection("checking")
    try {
      // 进入连接页和手动重试时实际验证，不能用列表短缓存代表已登录。
      const list = await withConnectedSession(session => fetchVehicleList(session, true))
      setVehicles(list)
      const saved = loadSettings().selectedVin
      const chosen = list.find(item => item.vin.toUpperCase() === saved?.toUpperCase()) ?? list[0]
      setSelectedVin(chosen?.vin ?? "")
      setConnection(chosen ? "connected" : "empty")
    } catch (error) {
      if (isLoginRequired() || !loadSession() || (error instanceof Error && /^SESSION_(EXPIRED|MISSING)$/.test(error.message))) {
        showLogin(true)
      } else {
        setVehicles([])
        setSelectedVin("")
        setConnection("unavailable")
      }
    }
  }

  const switchVehicle = async (vin: string) => {
    if (busy || !vin || !loggedIn) return
    if (!loadSession() || isLoginRequired()) {
      showLogin(true)
      return
    }
    // 未开通互联驾驶的车辆无法获取车况，弹出提示
    const target = vehicles.find(item => item.vin.toUpperCase() === vin.toUpperCase())
    if (target && !target.connected) {
      await Dialog.alert({
        title: "无法连接该车辆",
        message: `${target.brand} ${target.model}${target.licensePlate ? `（${target.licensePlate}）` : ""}未开通宝马互联驾驶服务，无法获取车况数据。\n\n请先在 My BMW 官方应用中绑定该车辆后重试。`,
      })
      return
    }
    const previous = selectedVin
    setSelectedVin(vin)
    setOperation("switching")
    setStatus("正在切换车辆…")
    try {
      const snapshot = await withConnectedSession(session => fetchFirstVehicleSnapshot(session, vin))
      // 校验返回快照确实属于所选车辆，避免选 A 显示 B（尤其本地远控与当前车辆身份不一致）
      if ((snapshot.vin ?? "").toUpperCase() !== vin.toUpperCase()) throw new Error("VEHICLE_MISMATCH")
      saveSettings({ ...loadSettings(), selectedVin: vin })
      saveConnectedSnapshot(snapshot)
      setRuntimeMode("connected")
      Widget.reloadAll()
      setStatus(`已切换至 ${snapshot.identity.displayName}`)
      // 切换车辆后刷新大号组件地图，避免地图仍显示上一辆车的位置
      if (snapshot.location) {
        void refreshMapSnapshot(snapshot.location.latitude, snapshot.location.longitude, snapshot.identity.displayName, snapshot.vin)
      }
    } catch (error) {
      if (isLoginRequired() || !loadSession()) showLogin(true)
      else {
        setSelectedVin(previous)
        setStatus(errorMessage(error))
      }
    } finally {
      setOperation("idle")
    }
  }

  // 首次登录 / 更换登录服务后弹窗征得同意；取消则回退设置页
  const ensureConsent = async (): Promise<boolean> => {
    if (loadLoginConsent()) return true
    const disclosure = getLoginDisclosure()
    const accepted = await Dialog.confirm({
      title: "登录验证",
      message: `${disclosure.message}\n\n是否同意并继续登录？`,
      cancelLabel: "不同意",
      confirmLabel: "我同意",
    })
    if (accepted) {
      grantLoginConsent()
      setStatus("已同意登录验证")
      return true
    }
    setStatus("未同意登录验证")
    dismiss()
    return false
  }

  const finishLogin = async (
    session: Awaited<ReturnType<typeof loginWithSms>>,
    method: LoginMethod,
  ) => {
    // Verify read-only vehicle access before committing the new session.
    const selected = loadSettings().selectedVin
    const snapshot = await fetchFirstVehicleSnapshot(session, selected || undefined).catch(error => {
      if (selected && error instanceof Error && error.message === "VEHICLE_NOT_FOUND") {
        return fetchFirstVehicleSnapshot(session)
      }
      throw error
    })
    saveSession(session)
    if (selected && snapshot.vin && selected.toUpperCase() !== snapshot.vin.toUpperCase()) {
      saveSettings({ ...loadSettings(), selectedVin: snapshot.vin })
    }
    // 记录登录方式（仅手机号，不保存密码）
    saveCredentials(normalizedMobile(phone), method)
    saveConnectedSnapshot(snapshot)
    setRuntimeMode("connected")
    Widget.reloadAll()
    await reloadVehicles()
    // 登录成功后自动生成停车位置地图快照，供桌面大号组件使用
    if (snapshot.location) {
      void refreshMapSnapshot(snapshot.location.latitude, snapshot.location.longitude, snapshot.identity.displayName, snapshot.vin)
    }
  }

  const sendSms = async () => {
    if (busy) return
    if (!(await ensureConsent())) return
    setOperation("sendingSms")
    setStatus("正在发送短信验证码…")
    try {
      const next = await requestSmsCode(phone)
      setChallenge(next)
      setStatus("短信已发送，请输入验证码")
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setOperation("idle")
    }
  }

  const smsLogin = async () => {
    if (busy || !challenge) return
    setOperation("smsLogin")
    setStatus("正在使用短信验证码登录…")
    try {
      const session = await loginWithSms(challenge, smsCode)
      await finishLogin(session, "sms")
      setSmsCode("")
      setChallenge(null)
    } catch (error) {
      setStatus(errorMessage(error))
    } finally {
      setSmsCode("")
      setOperation("idle")
    }
  }

  // 加群提示横幅：关闭后当天不再显示，次日恢复（记录关闭日期）
  const [groupBannerHidden, setGroupBannerHidden] = useState(() => loadSettings().groupBannerDismissedDate === todayDateString())
  const dismissGroupBanner = () => {
    setGroupBannerHidden(true)
    saveSettings({ ...loadSettings(), groupBannerDismissedDate: todayDateString() })
  }

  const signOut = async () => {
    const accepted = await Dialog.confirm({
      title: "退出 BMW 会话？",
      message: "将清除本机的登录信息，已同步的车况数据会保留。",
      cancelLabel: "取消",
      confirmLabel: "退出登录",
    })
    if (!accepted) return
    try {
      removeSession()
      // 一并清除保存的账号密码（避免登出后仍能自动重登）
      removeCredentials()
      setRuntimeMode("demo")
      Widget.reloadAll()
      showLogin(false)
      setStatus("已退出，当前使用演示模式")
    } catch (error) {
      setStatus(errorMessage(error))
    }
  }

  return (
    <List
      navigationTitle="连接 BMW"
      onAppear={() => { if (!busy && !challenge) void reloadVehicles() }}
      navigationBarTitleDisplayMode="inline"
      toolbar={{
        topBarTrailing: [
          <Button title="完成" action={dismiss} foregroundStyle={ACCENT} fontWeight="semibold" />,
        ],
      }}
    >
      {!groupBannerHidden ? (
        <Section header={<Text font="headline">加群交流</Text>}>
          <HStack spacing={10}>
            <Image systemName="person.3.fill" font="title3" foregroundStyle={ACCENT} />
            <VStack alignment="leading" spacing={2} frame={{ maxWidth: Infinity, alignment: "leading" }}>
              <Text font="subheadline" fontWeight="semibold">欢迎加入交流群 🎉</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                群号见「设置 → 关于」底部。群人数达到 500 人及以上，将制作并分享远程控制功能。
              </Text>
            </VStack>
            <Button
              title=""
              systemImage="xmark.circle.fill"
              action={dismissGroupBanner}
              foregroundStyle="secondaryLabel"
              accessibilityLabel="关闭加群提示"
            />
          </HStack>
        </Section>
      ) : null}

      <Section
        header={<Text font="headline">连接状态</Text>}
        footer={<Text font="caption">登录凭证仅保存在本机系统 Keychain（不同步 iCloud、不随备份迁移），退出登录会一并清除。</Text>}
      >
        <HStack spacing={10}>
          {busy || checking ? <ProgressView /> : <Image
            systemName={loggedIn ? "checkmark.shield.fill" : retryable ? "arrow.clockwise.circle" : "car.badge.key.fill"}
            foregroundStyle={loggedIn ? "#30B560" : ACCENT} />}
          <Text>{status || stateLabel[connection]}</Text>
        </HStack>
        {retryable ? (
          <>
            <Text font="caption" foregroundStyle="secondaryLabel">
              {connection === "empty" ? "请确认官方 App 中已绑定车辆，或重新登录。" : "请检查网络后重试，原有账号已保留。"}
            </Text>
            <Button title="重新加载车辆" systemImage="arrow.clockwise" action={reloadVehicles} disabled={busy} />
            <Button title="重新登录" systemImage="person.crop.circle" action={() => showLogin(false)} disabled={busy} />
          </>
        ) : null}
        {loggedIn ? (
            <Picker
              value={selectedVin}
              onChanged={(value: string) => void switchVehicle(value)}
              pickerStyle="menu"
              title="切换车辆"
              systemImage="car.2.fill"
            >
              {vehicles.map(item => (
                <Text key={item.vin} tag={item.vin}>
                  {item.brand} {item.model}{item.licensePlate ? ` · ${item.licensePlate}` : ""}
                </Text>
              ))}
            </Picker>
        ) : null}
      </Section>

      {loggedIn && vehicles.length > 0 ? (
        <Section
          header={<Text font="headline">能源类型</Text>}
          footer={<Text font="caption">自动识别失败或不准时，可在此手动指定当前车辆的能源类型。</Text>}
        >
          <Picker
            value={energyType}
            onChanged={persistEnergyType}
            pickerStyle="menu"
            title="能源类型"
            systemImage="bolt.car.fill"
          >
            <Text tag="auto">自动识别</Text>
            <Text tag="fuel">燃油车</Text>
            <Text tag="hybrid">混动车</Text>
            <Text tag="electric">纯电车</Text>
          </Picker>
        </Section>
      ) : null}

      <Section
        header={<Text font="headline">登录验证</Text>}
        footer={<Text font="caption">登录和 token 刷新直连宝马官方，并在获取滑块验证码与发送短信时使用 Bimmer 的匿名 Approov 接口；Bimmer 不会收到手机号、短信验证码或 BMW 登录凭证。首次登录前会弹窗征得同意。</Text>}
      />

      {!loggedIn && !checking && !retryable ? (
        <>
          <Section
            header={<Text font="headline">BMW 账号</Text>}
            footer={<Text font="caption">手机号需含国家区号：86 + 11 位（如 8613800138000）。手机号会保存在本机避免重复输入，仅在提交登录时使用。</Text>}
          >
            <TextField title="手机号" prompt="86 开头，如 8613800138000" value={phone} onChanged={persistPhone} />
          </Section>

          <Section
            header={<Text font="headline">短信登录</Text>}
            footer={<Text font="caption">短信验证码不会保存；页面关闭后需重新发送。密码登录已停用，请使用短信验证码登录。</Text>}
          >
            <Button
              title={operation === "sendingSms" ? "正在发送" : "发送短信验证码"}
              systemImage="message.fill"
              disabled={busy || !phone}
              action={sendSms}
            />
            {challenge ? (
              <>
                <TextField title="短信验证码" prompt="输入验证码" value={smsCode} onChanged={value => setSmsCode(value.replace(/\D/g, "").slice(0, 8))} />
                <Button
                  title={operation === "smsLogin" ? "正在登录" : "使用短信验证码连接"}
                  systemImage="checkmark.circle.fill"
                  disabled={busy || !smsCode}
                  action={smsLogin}
                />
              </>
            ) : null}
          </Section>
        </>
      ) : null}

      {loggedIn || retryable ? (
        <Section header={<Text font="headline">会话管理</Text>}>
          <Button title={loggedIn ? "退出 BMW 会话" : "清除本机登录信息"} systemImage="rectangle.portrait.and.arrow.right" role="destructive"
            disabled={busy} action={signOut} />
        </Section>
      ) : null}
    </List>
  )
}
