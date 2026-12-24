// 自定义外观：车辆名称、车辆图片、组件背景（图片 / 系统颜色渐变）
// 从「设置」进入，和「连接与会话管理」同级。
import {
  Button,
  ColorPicker,
  HStack,
  Image,
  List,
  NavigationLink,
  Picker,
  Rectangle,
  Section,
  Spacer,
  Text,
  TextField,
  Toggle,
  VStack,
  Widget,
  useMemo,
  useState,
} from "scripting"
import {
  downloadCustomCarImage,
  hasWallpaperSource,
  loadCustomCarImage,
  loadCustomWallpaper,
  loadWallpaperSource,
  pickCarImageFromLibrary,
  pickWallpaperSource,
  removeCustomWallpaper,
} from "./assets"
import {
  DEFAULT_GRADIENT_BOTTOM,
  DEFAULT_GRADIENT_TOP,
  colorToHex,
  resolveWallpaperKind,
  wallpaperGradient,
} from "./wallpaper"
import { customCarImageConfig, customDisplayNameFor, loadSettings, loadSnapshot, saveSettings } from "./storage"
import { formatSyncTime } from "./formatters"
import { WidgetPreviewPage } from "./widget-preview-page"
import { WallpaperCropSheet } from "./wallpaper-crop-sheet"
import type { CompanionSettings, WallpaperKind } from "./domain"
import { getHoliday } from "./holiday-calendar"
import { savedSchedules } from "./holiday-sync"
import { DEFAULT_FIXED_THEME, HOLIDAYS, HOLIDAY_IDS, holidayLabel, holidayMode, isHolidayId } from "./holiday-themes"

const ACCENT = "#166DFF"

type CarSource = "official" | "library" | "url"

function savedCarSource(image: UIImage | null, url: string): CarSource {
  return !image ? "official" : url ? "url" : "library"
}

type AppearanceSettings = Pick<CompanionSettings,
  "alwaysDarkBackground" | "holidayThemesEnabled" | "holidayThemesAutomatic" | "fixedHolidayTheme">

// 首页调色盘和设置指向同一页。只写入本次改动，返回时重新读取共享设置。
function useWidgetAppearanceSettings(initial: AppearanceSettings) {
  const [appearance, setAppearance] = useState<AppearanceSettings>(initial)
  const syncAppearance = () => setAppearance(loadSettings())
  const persist = (patch: Partial<AppearanceSettings>) => {
    setAppearance(saveSettings({ ...loadSettings(), ...patch }))
    Widget.reloadAll()
  }
  const setAutomatic = (value: boolean) => {
    const patch: Partial<AppearanceSettings> = { holidayThemesAutomatic: value }
    // 只在首次进入手动模式时选定一套主题，之后切换模式都沿用上次的选择。
    if (!value && !isHolidayId(loadSettings().fixedHolidayTheme)) {
      const now = new Date()
      patch.fixedHolidayTheme = getHoliday(now, savedSchedules(now.getFullYear())) ?? DEFAULT_FIXED_THEME
    }
    persist(patch)
  }
  return { appearance, persist, setAutomatic, syncAppearance }
}

export function CustomizePage() {
  const settings0 = loadSettings()
  const previewDestination = useMemo(() => <WidgetPreviewPage />, [])

  const { appearance, persist, setAutomatic, syncAppearance } = useWidgetAppearanceSettings(settings0)
  const theme = holidayMode(appearance)
  const themeHint = theme === null
    ? "当前使用日常外观。开启后可按日期自动切换，也可以固定一套主题。"
    : theme === "auto"
      ? `假期前 3 天开始换装，平安夜、圣诞节、除夕和初一分别换新画面。关闭自动后，可从 ${HOLIDAY_IDS.length} 款中任选一款。`
      : `全年使用「${HOLIDAYS[theme].title}」，仅在${theme === "firstday" ? "初一至春节假期结束" : HOLIDAYS[theme].name + "期间"}显示祝福语。`

  // ---------- 无胎压占位文案 ----------
  const [noTiresLine1, setNoTiresLine1] = useState(settings0.noTiresLine1 ?? "")
  const [noTiresLine2, setNoTiresLine2] = useState(settings0.noTiresLine2 ?? "")
  const persistNoTiresLine1 = (value: string) => {
    setNoTiresLine1(value)
    saveSettings({ ...loadSettings(), noTiresLine1: value })
    Widget.reloadAll()
  }
  const persistNoTiresLine2 = (value: string) => {
    setNoTiresLine2(value)
    saveSettings({ ...loadSettings(), noTiresLine2: value })
    Widget.reloadAll()
  }

  // ---------- 当前车辆（按 VIN 分别保存自定义名称/车辆图）----------
  const currentVin = (loadSnapshot().vin ?? "").trim()
  const vinKey = currentVin.toUpperCase()

  // ---------- 车辆名称 ----------
  const [displayName, setDisplayName] = useState(() => customDisplayNameFor(currentVin || undefined))
  const persistDisplayName = (value: string) => {
    setDisplayName(value)
    const s = loadSettings()
    if (vinKey) saveSettings({ ...s, customDisplayNames: { ...(s.customDisplayNames ?? {}), [vinKey]: value } })
    else saveSettings({ ...s, customDisplayName: value })
  }
  // 是否显示车牌（默认开启）
  const [showPlate, setShowPlate] = useState(settings0.showPlate !== false)
  const persistShowPlate = (value: boolean) => {
    setShowPlate(value)
    saveSettings({ ...loadSettings(), showPlate: value })
    Widget.reloadAll()
  }

  // ---------- 车辆图片 ----------
  const carCfg0 = customCarImageConfig(currentVin || undefined)
  const [carUrl, setCarUrl] = useState(carCfg0.url)
  const [carPreview, setCarPreview] = useState<UIImage | null>(() => loadCustomCarImage(currentVin || undefined))
  const [carSource, setCarSource] = useState<CarSource>(() => savedCarSource(carPreview, carCfg0.url))
  const [carBusy, setCarBusy] = useState(false)
  const [carMessage, setCarMessage] = useState("")
  // 首页调色盘和设置会复用各自的页面。重新进入时，按当前车辆重读已生效的图片。
  const syncCarSource = () => {
    if (carBusy) return
    const vin = loadSnapshot().vin
    const config = customCarImageConfig(vin)
    const image = loadCustomCarImage(vin)
    setCarPreview(image)
    setCarUrl(config.url)
    setCarSource(savedCarSource(image, config.url))
    setCarMessage("")
  }
  // 保存自定义车辆图配置（按 VIN 优先，演示模式写全局默认字段）
  const persistCarConfig = (patch: { url?: string; enabled?: boolean; updatedAt?: string }) => {
    const s = loadSettings()
    if (vinKey) {
      saveSettings({
        ...s,
        customCarImageUrlByVin: { ...(s.customCarImageUrlByVin ?? {}), [vinKey]: patch.url ?? s.customCarImageUrlByVin?.[vinKey] ?? "" },
        customCarImageEnabledByVin: { ...(s.customCarImageEnabledByVin ?? {}), [vinKey]: patch.enabled ?? s.customCarImageEnabledByVin?.[vinKey] ?? true },
        customCarImageUpdatedAtByVin: { ...(s.customCarImageUpdatedAtByVin ?? {}), [vinKey]: patch.updatedAt ?? s.customCarImageUpdatedAtByVin?.[vinKey] ?? "" },
      })
    } else {
      saveSettings({
        ...s,
        customCarImageUrl: patch.url ?? s.customCarImageUrl ?? "",
        customCarImageEnabled: patch.enabled ?? s.customCarImageEnabled ?? true,
        customCarImageUpdatedAt: patch.updatedAt ?? s.customCarImageUpdatedAt ?? "",
      })
    }
  }
  const applyCarUrl = async () => {
    if (carBusy) return
    const url = carUrl.trim()
    if (!url) {
      setCarMessage("请先填写图片链接（需以 http:// 或 https:// 开头）")
      return
    }
    setCarBusy(true)
    setCarMessage("正在下载图片…")
    try {
      const image = await downloadCustomCarImage(url, currentVin || undefined)
      persistCarConfig({ url, enabled: true, updatedAt: new Date().toISOString() })
      setCarPreview(image)
      setCarSource("url")
      setCarMessage("已下载并保存到本机，组件与车况页将使用这张图")
      Widget.reloadAll()
    } catch (error) {
      const code = error instanceof Error ? error.message : String(error)
      setCarMessage(
        code === "URL_INVALID"
          ? "链接格式不正确，需以 http:// 或 https:// 开头"
          : code === "IMAGE_ENCODE_FAILED"
            ? "图片已下载但保存失败，请重试"
            : "下载失败，请确认链接是可直接打开的图片（PNG/JPG）",
      )
    } finally {
      setCarBusy(false)
    }
  }
  const changeCarSource = (value: string) => {
    if (carBusy || (value !== "official" && value !== "library" && value !== "url")) return
    setCarMessage("")
    // 相册和网络图在保存成功后才启用。切回官方立即生效，不依赖自定义图文件是否还在。
    if (value === "official") {
      persistCarConfig({ enabled: false, url: "", updatedAt: new Date().toISOString() })
      setCarPreview(null)
      setCarUrl("")
      setCarMessage("已切回官方车图。")
      Widget.reloadAll()
    }
    setCarSource(value)
  }
  // 从系统相册选车辆图（和图库壁纸一样只读用户选中那张）
  const chooseCarFromLibrary = async () => {
    if (carBusy) return
    setCarBusy(true)
    setCarMessage("")
    try {
      const image = await pickCarImageFromLibrary(currentVin || undefined)
      if (!image) return
      persistCarConfig({ url: "", enabled: true, updatedAt: new Date().toISOString() })
      setCarPreview(image)
      setCarUrl("")
      setCarSource("library")
      setCarMessage("已从相册保存到本机，组件与车况页将使用这张图")
      Widget.reloadAll()
    } catch {
      setCarMessage("无法读取相册，请检查是否允许访问照片")
    } finally {
      setCarBusy(false)
    }
  }

  // ---------- 背景 ----------
  const [wallpaperKind, setWallpaperKind] = useState<WallpaperKind>(() => resolveWallpaperKind(settings0))
  const [wallpaperPreview, setWallpaperPreview] = useState<UIImage | null>(() => loadCustomWallpaper("wide"))
  const [hasSource, setHasSource] = useState(() => hasWallpaperSource())
  const [wallpaperDim, setWallpaperDim] = useState(settings0.wallpaperDim ?? 0.35)
  const [gradientTop, setGradientTop] = useState(settings0.wallpaperColorTop ?? DEFAULT_GRADIENT_TOP)
  const [gradientBottom, setGradientBottom] = useState(settings0.wallpaperColorBottom ?? DEFAULT_GRADIENT_BOTTOM)
  const [wallpaperMessage, setWallpaperMessage] = useState("")
  // 裁切 sheet：选完图后先裁切小号 + 中/大号两份背景
  const [cropSource, setCropSource] = useState<UIImage | null>(null)
  const [showCrop, setShowCrop] = useState(false)
  const [cropToken, setCropToken] = useState(0)
  const openCropSheet = (image: UIImage) => {
    setCropSource(image)
    setCropToken(token => token + 1)
    setShowCrop(true)
  }
  const persistWallpaperKind = (value: WallpaperKind) => {
    setWallpaperKind(value)
    saveSettings({ ...loadSettings(), wallpaperKind: value })
    Widget.reloadAll()
  }
  const chooseWallpaper = async () => {
    try {
      const image = await pickWallpaperSource()
      if (!image) return
      openCropSheet(image)
    } catch {
      setWallpaperMessage("无法读取相册，请检查是否允许访问照片")
    }
  }
  const recropWallpaper = () => {
    const image = loadWallpaperSource()
    if (!image) {
      setWallpaperMessage("没有可用的原图，请重新从相册选择")
      return
    }
    openCropSheet(image)
  }
  const persistWallpaperDim = (value: number) => {
    setWallpaperDim(value)
    saveSettings({ ...loadSettings(), wallpaperDim: value })
    Widget.reloadAll()
  }
  const persistGradient = (top: string, bottom: string) => {
    setGradientTop(top)
    setGradientBottom(bottom)
    saveSettings({
      ...loadSettings(),
      wallpaperKind: "color",
      wallpaperColorTop: top,
      wallpaperColorBottom: bottom,
    })
    Widget.reloadAll()
  }
  const clearWallpaper = () => {
    removeCustomWallpaper()
    setWallpaperPreview(null)
    setHasSource(false)
    setWallpaperKind("none")
    saveSettings({ ...loadSettings(), wallpaperKind: "none" })
    setWallpaperMessage("已恢复默认背景")
    Widget.reloadAll()
  }

  return (
    <List
      navigationTitle="自定义外观"
      onAppear={() => { syncAppearance(); syncCarSource() }}
      navigationBarTitleDisplayMode="inline"
      // 名称是即时输入的，离开页面时统一刷新一次组件
      onDisappear={() => Widget.reloadAll()}
      sheet={cropSource ? {
        isPresented: showCrop,
        onChanged: setShowCrop,
        content: (
          <WallpaperCropSheet
            key={cropToken}
            source={cropSource}
            onCancel={() => setShowCrop(false)}
            onSaved={() => {
              setShowCrop(false)
              setHasSource(true)
              setWallpaperPreview(loadCustomWallpaper("wide"))
              setWallpaperKind("photo")
              saveSettings({ ...loadSettings(), wallpaperKind: "photo" })
              setWallpaperMessage("壁纸已保存：小号与中/大号各一份裁切")
              Widget.reloadAll()
            }}
          />
        ),
      } : undefined}
    >
      <Section
        header={<Text font="headline">组件外观</Text>}
        footer={<Text font="caption">{themeHint}深色开关只影响组件和组件地图，App 地图随页面配色。</Text>}
      >
        <Toggle title="启用节假日主题" value={theme !== null}
          onChanged={(value: boolean) => persist({ holidayThemesEnabled: value })} />
        {theme !== null ? (
          <Toggle title="自动启用主题" value={theme === "auto"} onChanged={setAutomatic} />
        ) : null}
        {theme !== null && theme !== "auto" ? (
          <Picker title="选择主题" pickerStyle="menu" value={theme}
            onChanged={(value: string) => { if (isHolidayId(value)) persist({ fixedHolidayTheme: value }) }}>
            {HOLIDAY_IDS.map(id => (
              <Text key={id} tag={id}>{holidayLabel(id)}</Text>
            ))}
          </Picker>
        ) : null}
        <Toggle title="浅色模式下也显示深色背景" value={appearance.alwaysDarkBackground === true}
          onChanged={(value: boolean) => persist({ alwaysDarkBackground: value })} />
      </Section>

      <Section
        header={<Text font="headline">车辆名称</Text>}
        footer={<Text font="caption">显示在车况页和所有小组件标题上（只改显示，不影响宝马账号里的车辆信息）。留空则显示官方名称；车牌可在下方开关控制是否显示。</Text>}
      >
        <TextField
          title="显示名称"
          prompt={loadSettings().customDisplayName ? "留空恢复官方名称" : "如：小黑 / 家里那台"}
          value={displayName}
          onChanged={persistDisplayName}
        />
        <Toggle title="显示车牌" value={showPlate} onChanged={persistShowPlate} />
      </Section>

      <Section
        header={<Text font="headline">车辆图片</Text>}
        footer={
          <Text font="caption">
            选择「官方车图（默认）」即可恢复原图。相册或网络图片保存后生效，只用于当前车辆。
          </Text>
        }
      >
        <Picker
          value={carSource}
          onChanged={changeCarSource}
          disabled={carBusy}
          pickerStyle="menu"
          title="图片来源"
          systemImage="photo.fill"
        >
          <Text tag="official">官方车图（默认）</Text>
          <Text tag="library">相册</Text>
          <Text tag="url">网络链接</Text>
        </Picker>
        {carPreview ? (
          <HStack spacing={10}>
            <Image image={carPreview} resizable scaleToFit frame={{ width: 86, height: 54 }} />
            <VStack alignment="leading" spacing={2}>
              <Text font="subheadline">当前使用自定义车辆图</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">
                {carCfg0.updatedAt
                  ? `已保存到本机 · ${formatSyncTime(carCfg0.updatedAt)}`
                  : "已保存到本机"}
              </Text>
            </VStack>
          </HStack>
        ) : null}
        {carSource === "library" ? (
          <Button
            title="从相册选择"
            systemImage="photo.on.rectangle"
            action={() => { void chooseCarFromLibrary() }}
            disabled={carBusy}
            foregroundStyle={ACCENT}
          />
        ) : null}
        {carSource === "url" ? (
          <TextField title="图片链接" prompt="https://…（PNG / JPG）" value={carUrl} onChanged={setCarUrl} />
        ) : null}
        {carSource === "url" ? (
          <Button
            title={carBusy ? "正在下载…" : "下载并应用"}
            systemImage="arrow.down.circle"
            action={() => { void applyCarUrl() }}
            disabled={carBusy}
            foregroundStyle={ACCENT}
          />
        ) : null}
        {carMessage ? <Text font="caption" foregroundStyle="secondaryLabel">{carMessage}</Text> : null}
      </Section>

      <Section
        header={<Text font="headline">组件背景</Text>}
        footer={
          <Text font="caption">
            可选相册图片或系统颜色。颜色背景支持两种颜色、上下渐变，文字颜色会根据深浅自动切换。锁屏矩形组件不受影响。
          </Text>
        }
      >
        <Picker
          value={wallpaperKind}
          onChanged={(value: string) => persistWallpaperKind(value as WallpaperKind)}
          pickerStyle="menu"
          title="背景类型"
          systemImage="paintpalette.fill"
        >
          <Text tag="none">无（默认背景）</Text>
          <Text tag="photo">相册图片</Text>
          <Text tag="color">系统颜色（上下渐变）</Text>
        </Picker>
        {wallpaperKind === "photo" && wallpaperPreview ? (
          <HStack spacing={10}>
            <Image image={wallpaperPreview} resizable scaleToFit frame={{ width: 86, height: 54 }} clipShape={{ type: "rect", cornerRadius: 8 }} />
            <VStack alignment="leading" spacing={2}>
              <Text font="subheadline">当前图片背景</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">已按小号 / 中大号尺寸分别裁切</Text>
            </VStack>
          </HStack>
        ) : null}
        {wallpaperKind === "photo" ? (
          <Button
            title={wallpaperPreview ? "重新选择图片" : "从相册选择"}
            systemImage="photo.on.rectangle"
            action={() => { void chooseWallpaper() }}
            foregroundStyle={ACCENT}
          />
        ) : null}
        {wallpaperKind === "photo" && hasSource ? (
          <Button
            title="重新裁切当前图片"
            systemImage="crop"
            action={recropWallpaper}
            foregroundStyle={ACCENT}
          />
        ) : null}
        {wallpaperKind === "photo" ? (
          <Picker
            value={String(wallpaperDim)}
            onChanged={(value: string) => persistWallpaperDim(Number(value))}
            pickerStyle="menu"
            title="图片压暗"
            systemImage="circle.lefthalf.filled"
          >
            <Text tag="0">不压暗</Text>
            <Text tag="0.2">轻微</Text>
            <Text tag="0.35">标准</Text>
            <Text tag="0.55">较重</Text>
            <Text tag="0.75">很重</Text>
          </Picker>
        ) : null}
        {wallpaperKind === "color" ? (
          <HStack spacing={10}>
            <Rectangle
              fill={wallpaperGradient(gradientTop, gradientBottom)}
              frame={{ width: 86, height: 54 }}
              clipShape={{ type: "rect", cornerRadius: 8 }}
            />
            <VStack alignment="leading" spacing={2}>
              <Text font="subheadline">渐变预览</Text>
              <Text font="caption" foregroundStyle="secondaryLabel">从上到下</Text>
            </VStack>
          </HStack>
        ) : null}
        {wallpaperMessage ? <Text font="caption" foregroundStyle="secondaryLabel">{wallpaperMessage}</Text> : null}
      </Section>

      {wallpaperKind === "color" ? (
        <Section
          header={<Text font="headline">渐变颜色</Text>}
          footer={<Text font="caption">点右侧色块打开系统调色盘，任意颜色都可以选；上面一行是顶部颜色，下面是底部颜色，选完立即生效。</Text>}
        >
          <ColorPicker
            title="顶部颜色"
            value={gradientTop as any}
            supportsOpacity={false}
            onChanged={(value) => {
              const hex = colorToHex(value)
              const next = hex || (typeof value === "string" ? value : "")
              if (next) persistGradient(next, gradientBottom)
            }}
          />
          <ColorPicker
            title="底部颜色"
            value={gradientBottom as any}
            supportsOpacity={false}
            onChanged={(value) => {
              const hex = colorToHex(value)
              const next = hex || (typeof value === "string" ? value : "")
              if (next) persistGradient(gradientTop, next)
            }}
          />
        </Section>
      ) : null}

      {wallpaperKind !== "none" ? (
        <Section>
          <Button
            title="恢复默认背景"
            systemImage="trash"
            action={clearWallpaper}
            foregroundStyle="#FF453A"
          />
        </Section>
      ) : null}

      <Section
        header={<Text font="headline">无胎压数据时显示</Text>}
        footer={<Text font="caption">部分车辆（如无胎压传感器的车型）不会返回四轮胎压数据，组件会空出两行。在此填入自定义文案，分别显示在组件胎压区域的两行占位处；留空则不显示占位。</Text>}
      >
        <TextField title="第一行" prompt="如：暂无胎压数据" value={noTiresLine1} onChanged={persistNoTiresLine1} />
        <TextField title="第二行" prompt="如：请检查车辆配置" value={noTiresLine2} onChanged={persistNoTiresLine2} />
      </Section>

      <Section
        header={<Text font="headline">预览</Text>}
        footer={<Text font="caption">按尺寸预览当前车况，可切换日常外观和各个节日主题。</Text>}
      >
        <NavigationLink destination={previewDestination}>
          <HStack>
            <Image systemName="square.grid.2x2.fill" foregroundStyle="#AF52DE" />
            <Text>组件预览</Text>
            <Spacer />
            <Text font="caption" foregroundStyle="secondaryLabel">锁屏 / 小 / 中 / 大</Text>
          </HStack>
        </NavigationLink>
      </Section>
    </List>
  )
}
