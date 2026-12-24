// 品牌车标：全部用形状绘制并内置在代码里。
// 之前用 Wikimedia 的远程 logo，在国内网络/组件进程里经常加载失败（超时就退回系统图标），
// 所以改成不依赖网络的内置画法：矢量、任意尺寸都清晰，离线也不会丢。
import { Circle, HStack, Rectangle, Text, VStack, ZStack } from "scripting"

const BMW_BLUE = "#0066B1"
const BADGE_BG = "#0B0B0B"

// BMW 圆形车标：黑环 + 白色间隔 + 蓝白四象限（上左白/上右蓝/下左蓝/下右白）
function BmwRoundel({ size }: { size: number }) {
  const quad = Math.max(8, Math.round(size * 0.76))
  const half = quad / 2
  const whiteRing = Math.round(size * 0.88)
  return (
    <ZStack frame={{ width: size, height: size }}>
      <Circle fill={BADGE_BG} frame={{ width: size, height: size }} />
      <Circle fill="#FFFFFF" frame={{ width: whiteRing, height: whiteRing }} />
      <ZStack frame={{ width: quad, height: quad }} clipShape="circle">
        <VStack spacing={0} frame={{ width: quad, height: quad }}>
          <HStack spacing={0} frame={{ width: quad, height: half }}>
            <Rectangle fill="#FFFFFF" frame={{ width: half, height: half }} />
            <Rectangle fill={BMW_BLUE} frame={{ width: half, height: half }} />
          </HStack>
          <HStack spacing={0} frame={{ width: quad, height: half }}>
            <Rectangle fill={BMW_BLUE} frame={{ width: half, height: half }} />
            <Rectangle fill="#FFFFFF" frame={{ width: half, height: half }} />
          </HStack>
        </VStack>
      </ZStack>
    </ZStack>
  )
}

// MINI：圆形徽标 + MINI 字标（深色背景时反白，保证看得见）
function MiniBadge({ size, onDark }: { size: number; onDark: boolean | "system" }) {
  return (
    <ZStack frame={{ width: size, height: size }}>
      <Circle fill={onDark === "system" ? { light: BADGE_BG, dark: "#FFFFFF" } : onDark ? "#FFFFFF" : BADGE_BG} frame={{ width: size, height: size }} />
      <Text
        font={Math.max(5, Math.round(size * 0.3))}
        fontWeight="heavy"
        foregroundStyle={onDark === "system" ? { light: "#FFFFFF", dark: BADGE_BG } : onDark ? BADGE_BG : "#FFFFFF"}
        lineLimit={1}
        minScaleFactor={0.5}
        frame={{ maxWidth: size * 0.82 }}
      >
        MINI
      </Text>
    </ZStack>
  )
}

export function BrandLogo({ brand, size, onDark = false }: {
  brand?: string | null
  size: number
  // 是否位于深色背景（图片壁纸 / 深色渐变 / 强制深色）上
  onDark?: boolean | "system"
}) {
  return (brand ?? "").trim().toLowerCase() === "mini"
    ? <MiniBadge size={size} onDark={onDark} />
    : <BmwRoundel size={size} />
}
