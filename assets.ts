// 自定义素材（车辆图 / 组件壁纸）
// 统一存放在 App Group 目录：主 App 与桌面组件都能读取，退出登录/清理缓存不会丢。
// 命名带脚本命名空间，同一设备安装多个本脚本时互不覆盖。
import { loadSettings, scriptKeyNamespace } from "./storage"

// 车辆图最长边（组件里最大也就 ~200pt，1600px 足够清晰且体积可控）
const CAR_MAX_EDGE = 1600
// 壁纸源图最长边（裁切前保留一份，方便之后重新裁切）
const WALLPAPER_MAX_EDGE = 2000
// 壁纸保存的 JPEG 质量
const WALLPAPER_QUALITY = 0.85
// 裁切后的输出尺寸：小号是正方形，中/大号是宽幅（两者显示区域一致）
const WALLPAPER_SMALL_SIZE = { width: 640, height: 640 }
const WALLPAPER_WIDE_SIZE = { width: 1280, height: 620 }

export type WallpaperVariant = "small" | "wide"

export function customCarImagePath(vin?: string): string {
  const suffix = vin && vin.trim() ? `-${vin.trim().toUpperCase()}` : ""
  return `${FileManager.appGroupDocumentsDirectory}/custom-car-${scriptKeyNamespace()}${suffix}.png`
}

export function customWallpaperPath(): string {
  return `${FileManager.appGroupDocumentsDirectory}/custom-wallpaper-${scriptKeyNamespace()}.jpg`
}

// 裁切源图（保留原图，方便重新裁切）
export function wallpaperSourcePath(): string {
  return `${FileManager.appGroupDocumentsDirectory}/custom-wallpaper-source-${scriptKeyNamespace()}.jpg`
}

// 裁切后的成品：small（小号组件）/ wide（中号 + 大号组件）
export function wallpaperVariantPath(variant: WallpaperVariant): string {
  return `${FileManager.appGroupDocumentsDirectory}/custom-wallpaper-${variant === "small" ? "s" : "l"}-${scriptKeyNamespace()}.jpg`
}

// 等比缩放到最长边不超过 maxEdge，并把方向归一化（相册照片可能带 EXIF 旋转）
function normalized(image: UIImage, maxEdge: number): UIImage {
  const longest = Math.max(image.width, image.height)
  if (!Number.isFinite(longest) || longest <= 0) return image
  const ratio = longest > maxEdge ? maxEdge / longest : 1
  const width = Math.max(1, Math.round(image.width * ratio))
  const height = Math.max(1, Math.round(image.height * ratio))
  return image.preparingThumbnail({ width, height }) ?? image
}

function writeImage(image: UIImage, path: string, jpeg: boolean): void {
  const data = jpeg ? image.toJPEGData(WALLPAPER_QUALITY) : image.toPNGData()
  if (!data) throw new Error("IMAGE_ENCODE_FAILED")
  // 先写临时文件再改名，避免写到一半中断留下损坏的图片
  const temp = `${path}.tmp`
  FileManager.writeAsDataSync(temp, data)
  if (FileManager.existsSync(path)) FileManager.removeSync(path)
  FileManager.renameSync(temp, path)
}

// ---------- 自定义车辆图 ----------

function activeCarPath(vin?: string): string | null {
  try {
    const key = vin?.trim().toUpperCase()
    const settings = loadSettings()
    if (key) {
      if (settings.customCarImageEnabledByVin?.[key] === false) return null
      const path = customCarImagePath(key)
      if (FileManager.existsSync(path)) return path
    }
    // 旧版仅有本地文件，无更新时间。明确恢复默认后，演示模式也要忽略旧图。
    if (settings.customCarImageEnabled === false && settings.customCarImageUpdatedAt) return null
    const legacy = customCarImagePath()
    if (FileManager.existsSync(legacy)) return legacy
  } catch {}
  return null
}

export function hasCustomCarImage(vin?: string): boolean {
  return !!activeCarPath(vin)
}

export function loadCustomCarImage(vin?: string): UIImage | null {
  try {
    const path = activeCarPath(vin)
    return path ? UIImage.fromFile(path) : null
  } catch {
    return null
  }
}

// 从网络链接下载车辆图并保存到本地。链接必须是 http/https。
export async function downloadCustomCarImage(url: string, vin?: string): Promise<UIImage> {
  const trimmed = url.trim()
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("URL_INVALID")
  let image: UIImage | null = null
  try {
    image = await Promise.race([
      UIImage.fromURL(trimmed),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 15000)),
    ])
  } catch {
    image = null
  }
  if (!image) throw new Error("IMAGE_DOWNLOAD_FAILED")
  const scaled = normalized(image, CAR_MAX_EDGE)
  writeImage(scaled, customCarImagePath(vin), false)
  return scaled
}

// 从视频里选图不适合车辆展示，这里只处理相册图片：归一化后覆盖本地车辆图
const CAR_LIBRARY_MAX_EDGE = 1200

export async function pickCarImageFromLibrary(vin?: string): Promise<UIImage | null> {
  const picked = await Photos.pickPhotos(1)
  const source = picked && picked.length > 0 ? picked[0] : null
  if (!source) return null
  const scaled = normalized(source, CAR_LIBRARY_MAX_EDGE)
  writeImage(scaled, customCarImagePath(vin), false)
  return scaled
}

export function removeCustomCarImage(vin?: string): void {
  try {
    if (FileManager.existsSync(customCarImagePath(vin))) FileManager.removeSync(customCarImagePath(vin))
  } catch {}
}

// ---------- 组件壁纸 ----------

function exists(path: string): boolean {
  try {
    return FileManager.existsSync(path)
  } catch {
    return false
  }
}

export function hasCustomWallpaper(): boolean {
  return exists(wallpaperVariantPath("small")) || exists(wallpaperVariantPath("wide")) || exists(customWallpaperPath())
}

// 读取指定尺寸的壁纸；没裁切过的尺寸会用另一份或旧版整图兑底
export function loadCustomWallpaper(variant: WallpaperVariant = "wide"): UIImage | null {
  const candidates = variant === "small"
    ? [wallpaperVariantPath("small"), wallpaperVariantPath("wide"), customWallpaperPath()]
    : [wallpaperVariantPath("wide"), customWallpaperPath(), wallpaperVariantPath("small")]
  for (const path of candidates) {
    if (!exists(path)) continue
    const image = UIImage.fromFile(path)
    if (image) return image
  }
  return null
}

// 上次选的那张原图（用于「重新裁切」）
export function hasWallpaperSource(): boolean {
  return exists(wallpaperSourcePath())
}

export function loadWallpaperSource(): UIImage | null {
  if (!exists(wallpaperSourcePath())) return null
  try {
    return UIImage.fromFile(wallpaperSourcePath())
  } catch {
    return null
  }
}

// 从系统相册选一张图片（只读取用户主动选择的那张，不需要整库权限），归一化后返回（不落盘）
export async function pickWallpaperSource(): Promise<UIImage | null> {
  const picked = await Photos.pickPhotos(1)
  const source = picked && picked.length > 0 ? picked[0] : null
  if (!source) return null
  return normalized(source, WALLPAPER_MAX_EDGE)
}

// 保存裁切源图 + 两个尺寸的成品
export function saveWallpaperCrops(source: UIImage, small: UIImage, wide: UIImage): void {
  writeImage(normalized(source, WALLPAPER_MAX_EDGE), wallpaperSourcePath(), true)
  writeImage(small.preparingThumbnail(WALLPAPER_SMALL_SIZE) ?? small, wallpaperVariantPath("small"), true)
  writeImage(wide.preparingThumbnail(WALLPAPER_WIDE_SIZE) ?? wide, wallpaperVariantPath("wide"), true)
}

export function removeCustomWallpaper(): void {
  for (const path of [wallpaperSourcePath(), wallpaperVariantPath("small"), wallpaperVariantPath("wide"), customWallpaperPath()]) {
    try {
      if (exists(path)) FileManager.removeSync(path)
    } catch {}
  }
}
