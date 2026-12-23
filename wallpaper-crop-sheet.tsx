// 壁纸裁切：同一张原图分别裁成「小号（正方形）」和「中/大号（宽幅）」两份背景。
// 中号与大号组件的背景显示区域一致，所以共用一份宽幅裁切。
import {
  Button,
  HStack,
  Image,
  Picker,
  Spacer,
  Text,
  VStack,
  useState,
} from "scripting"
import { saveWallpaperCrops, type WallpaperVariant } from "./assets"

const ACCENT = "#166DFF"
// 预览框宽度（pt）
const PREVIEW_WIDTH = 300
// 小号组件 ≈ 1:1；中/大号组件的背景区域 ≈ 2.06:1（1280x620）
const SMALL_RATIO = 1
const WIDE_RATIO = 2.06
// 拖动增量记录（同一时间只会有一处拖动）
let dragLastX = 0
let dragLastY = 0

interface Offset {
  x: number
  y: number
}

function frameHeight(variant: WallpaperVariant): number {
  return Math.round(PREVIEW_WIDTH / (variant === "small" ? SMALL_RATIO : WIDE_RATIO))
}

// 图片按 cover 方式填满预览框后的显示尺寸（略微放大，避免裁切边缘出现细缝）
const OVERSCAN = 1.04
function coverSize(image: UIImage, width: number, height: number): { scale: number; width: number; height: number } {
  const base = Math.max(width / image.width, height / image.height)
  const scale = base * OVERSCAN
  return { scale, width: image.width * scale, height: image.height * scale }
}

function clampOffset(value: Offset, shown: { width: number; height: number }, width: number, height: number): Offset {
  const maxX = Math.max(0, (shown.width - width) / 2)
  const maxY = Math.max(0, (shown.height - height) / 2)
  return {
    x: Math.min(maxX, Math.max(-maxX, value.x)),
    y: Math.min(maxY, Math.max(-maxY, value.y)),
  }
}

// 根据预览框与偏移量反推出原图上的裁切矩形
function cropRect(image: UIImage, width: number, height: number, offset: Offset) {
  const shown = coverSize(image, width, height)
  const visibleWidth = width / shown.scale
  const visibleHeight = height / shown.scale
  const centerX = image.width / 2 - offset.x / shown.scale
  const centerY = image.height / 2 - offset.y / shown.scale
  const x = Math.min(Math.max(0, centerX - visibleWidth / 2), Math.max(0, image.width - visibleWidth))
  const y = Math.min(Math.max(0, centerY - visibleHeight / 2), Math.max(0, image.height - visibleHeight))
  return { x, y, width: visibleWidth, height: visibleHeight }
}

export function WallpaperCropSheet({ source, onCancel, onSaved }: {
  source: UIImage
  onCancel: () => void
  onSaved: () => void
}) {
  const [target, setTarget] = useState<WallpaperVariant>("small")
  const [smallOffset, setSmallOffset] = useState<Offset>({ x: 0, y: 0 })
  const [wideOffset, setWideOffset] = useState<Offset>({ x: 0, y: 0 })
  const [error, setError] = useState("")

  const height = frameHeight(target)
  const offset = target === "small" ? smallOffset : wideOffset
  const setOffset = target === "small" ? setSmallOffset : setWideOffset
  const shown = coverSize(source, PREVIEW_WIDTH, height)

  const onDrag = (translation: { width: number; height: number }) => {
    const dx = translation.width - dragLastX
    const dy = translation.height - dragLastY
    dragLastX = translation.width
    dragLastY = translation.height
    setOffset(prev => clampOffset({ x: prev.x + dx, y: prev.y + dy }, shown, PREVIEW_WIDTH, height))
  }

  const save = () => {
    const small = source.croppedTo(cropRect(source, PREVIEW_WIDTH, frameHeight("small"), smallOffset))
    const wide = source.croppedTo(cropRect(source, PREVIEW_WIDTH, frameHeight("wide"), wideOffset))
    if (!small || !wide) {
      setError("裁切失败，请重试")
      return
    }
    try {
      saveWallpaperCrops(source, small, wide)
      onSaved()
    } catch {
      setError("保存失败，请重试")
    }
  }

  return (
    <VStack
      spacing={16}
      padding={20}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "topLeading" }}
      presentationDetents={["large"]}
      presentationDragIndicator="visible"
    >
      <HStack>
        <Text font="title3" fontWeight="bold">裁切壁纸</Text>
        <Spacer />
        <Button title="取消" action={onCancel} foregroundStyle="secondaryLabel" />
      </HStack>

      <Picker
        value={target}
        onChanged={(value: string) => {
          dragLastX = 0
          dragLastY = 0
          setTarget(value === "wide" ? "wide" : "small")
        }}
        pickerStyle="segmented"
        label={<Text>裁切尺寸</Text>}
        labelsHidden
      >
        <Text tag="small">小号组件</Text>
        <Text tag="wide">中 / 大号组件</Text>
      </Picker>

      <HStack frame={{ maxWidth: Infinity, alignment: "center" }}>
        <VStack
          frame={{ width: PREVIEW_WIDTH, height }}
          clipShape={{ type: "rect", cornerRadius: 16, style: "continuous" }}
          clipped
          background="#000000"
          contentShape="rect"
          onDragGesture={{
            onChanged: details => onDrag(details.translation),
            onEnded: () => {
              dragLastX = 0
              dragLastY = 0
            },
          }}
        >
          <Image
            image={source}
            resizable
            scaleToFill
            frame={{ width: shown.width, height: shown.height }}
            offset={{ x: offset.x, y: offset.y }}
            allowsHitTesting={false}
          />
        </VStack>
      </HStack>

      <Text font="caption" foregroundStyle="secondaryLabel">
        {target === "small"
          ? "拖动图片调整位置，框内就是小号组件的背景。"
          : "拖动图片调整位置，框内就是中号和大号组件共用的背景。"}
      </Text>

      {error ? <Text font="caption" foregroundStyle="#FF453A">{error}</Text> : null}

      <Spacer minLength={0} />

      <VStack spacing={10} frame={{ maxWidth: Infinity }}>
        <Button
          title="保存并应用"
          systemImage="checkmark.circle.fill"
          action={save}
          foregroundStyle={ACCENT}
          frame={{ maxWidth: Infinity }}
        />
        <Text font="caption" foregroundStyle="tertiaryLabel">
          会同时保存两个尺寸：小号用正方形裁切，中号和大号共用宽幅裁切。
        </Text>
      </VStack>
    </VStack>
  )
}
