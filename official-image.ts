// 只处理图片与本地缓存。不记录网址、响应正文、标识符或原始异常。
export interface ImageCheck {
  code: string
  message: string
  image: UIImage | null
  saved: boolean
}

export function unavailable(code: string, note: string): ImageCheck {
  return { code, message: code + " · " + note, image: null, saved: false }
}

export function carImageCachePath(vin: string): string {
  const key = vin.trim().toUpperCase()
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(key)) throw new Error("VEHICLE_VIN_INVALID")
  return `${FileManager.appGroupDocumentsDirectory}/car-image-${key}.png`
}

// 拒绝解码失败或只有极少像素的占位图，后续刷新可以重新获取。
function valid(image: UIImage | null): image is UIImage {
  return !!image && Number.isFinite(image.width) && Number.isFinite(image.height) &&
    image.width >= 8 && image.height >= 8
}

function readImage(path: string): UIImage | null {
  try {
    if (!FileManager.existsSync(path)) return null
    const image = UIImage.fromFile(path)
    return valid(image) ? image : null
  } catch { return null }
}

export function cachedOfficialImage(vin?: string): UIImage | null {
  if (!vin) return null
  try { return readImage(carImageCachePath(vin)) } catch { return null }
}

// 新文件通过磁盘回读后才替换。旧文件只在新路径验证通过后清理。
function storeImage(vin: string, bytes: Data): boolean {
  const path = carImageCachePath(vin)
  const tmp = path + "." + Date.now() + "-" + Math.floor(Math.random()*1e8)
  const staged = tmp + ".png", backup = tmp + ".old"
  let moved = false, installed = false
  const drop = (file: string) => {
    try { if (FileManager.existsSync(file)) FileManager.removeSync(file) } catch {}
  }
  try {
    FileManager.writeAsDataSync(staged, bytes)
    if (!readImage(staged)) return false
    if (FileManager.existsSync(path)) {
      FileManager.renameSync(path, backup)
      moved = true
    }
    FileManager.renameSync(staged, path)
    installed = true
    if (!readImage(path)) throw new Error("READBACK")
    if (moved) drop(backup)
    return true
  } catch {
    if (installed) drop(path)
    if (moved) {
      try { if (!FileManager.existsSync(path)) FileManager.renameSync(backup, path) } catch {}
    }
    return false
  } finally { drop(staged) }
}

export function imageHTTPFailure(status: number): ImageCheck {
  const code = Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0
  const hint = code === 401 ? "车图登录校验未通过，请先刷新车况"
    : code === 403 ? "车图请求被拒绝，无法由此判断车机隐私设置"
    : code === 404 ? "该接口未找到车图"
    : code === 406 ? "车图服务未接受请求的格式"
    : code === 429 ? "请求过于频繁，请稍后再试"
    : code >= 500 ? "车图服务暂时异常，请稍后再试"
    : code >= 300 && code < 400 ? "车图地址发生跳转，未取得图片"
    : "车图请求未成功"
  return unavailable(`HTTP ${code}`, hint)
}

export function decodeOfficialImage(vin: string, bytes: Data | null, mime = ""): ImageCheck {
  if (!bytes || !bytes.size) return unavailable("I01", "服务没有返回图片内容")
  if (bytes.size > 12 * 1024 * 1024) return unavailable("I02", "文件超过 12 MB，未加载")
  // 不能只看扩展名或 Content-Type。有些服务通过二进制流返回 PNG。
  const kind = /json/i.test(mime) ? "JSON" : /html/i.test(mime) ? "HTML"
    : /^text\//i.test(mime) ? "文本" : /^image\//i.test(mime) ? "图片" : "二进制"
  const size = Math.ceil(bytes.size / 1024) + " KB"
  let image: UIImage | null = null
  try { image = UIImage.fromData(bytes) } catch {}
  if (!image) return unavailable("I03", `不能解码为车图（${kind}，${size}）`)
  if (!valid(image)) return unavailable("I04", "返回的图片尺寸异常，可能是占位图")
  const dims = Math.round(image.width) + "×" + Math.round(image.height)
  try {
    const max = Math.max(image.width, image.height)
    if (max > 1024) {
      const small = image.preparingThumbnail({
        width: Math.max(1, Math.round(image.width * 1024/max)),
        height: Math.max(1, Math.round(image.height * 1024/max)),
      })
      if (valid(small)) image = small
    }
  } catch {}
  let saved = false
  try {
    // PNG 保留车图透明背景；编码不可用时沿用已通过解码的原始数据。
    let payload = bytes
    try { payload = image.toPNGData() ?? bytes } catch {}
    saved = storeImage(vin, payload)
  } catch {}
  return {
    code: saved ? "OK" : "S01", image, saved,
    message: saved ? `OK · 已取得车图 ${dims}，共享缓存可读` : `S01 · 已取得车图 ${dims}，共享缓存写入或回读失败`,
  }
}
