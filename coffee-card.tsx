import { Button, HStack, Image, ScrollView, Spacer, Text, VStack, useState } from "scripting"
import { AuthorPanel, loadCoffeeImage } from "./coffee-image"

const WECHAT = "PikachuYuu"
type Card = { data: Data; image: UIImage }

// 只在点击时解码，显示和保存同一份 PNG。
function readCard(png: string): Card | null {
  try {
    if (!png) return null
    const data = Data.fromBase64String(png)
    if (!data) return null
    const image = UIImage.fromData(data)
    return image ? { data, image } : null
  } catch {
    return null
  }
}

function CoffeeSheet({ close }: { close: () => void }) {
  const [card, setCard] = useState(() => readCard(loadCoffeeImage()))
  const [state, setState] = useState<"ready" | "saving" | "saved" | "failed">("ready")
  const [copied, setCopied] = useState<"idle" | "done" | "failed">("idle")
  const save = async () => {
    if (!card || state === "saving" || state === "saved") return
    setState("saving")
    try {
      const saved = await Photos.savePhoto(card.data, {fileName:"coffee.png"})
      setState(saved ? "saved" : "failed")
    } catch { setState("failed") }
  }
  const copy = async () => {
    try { await Pasteboard.setString(WECHAT); setCopied("done") }
    catch { setCopied("failed") }
  }
  return (
    <VStack spacing={12} padding={{ top: 22, horizontal: 20 }}
      frame={{ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }}
      presentationDetents={[566, "large"]} presentationDragIndicator="visible">
      <HStack>
        <Text font="title3" fontWeight="semibold">谢谢你的支持</Text>
        <Spacer />
        <Button title="完成" action={close} />
      </HStack>
      <ScrollView>
        <VStack spacing={12} padding={{ bottom: 20 }} frame={{ maxWidth: Infinity }}>
          {card ? (
            <>
              <Image image={card.image} renderingMode="original" resizable scaleToFit
                frame={{ width: 244, height: 244 }} background="#FFFFFF"
                clipShape={{ type: "rect", cornerRadius: 14, style: "continuous" }}
                accessibilityLabel="作者的微信赞赏码" />
              <Button
                title={state === "saved" ? "已保存到相册" : state === "saving" ? "正在保存…" : "保存到相册"}
                systemImage={state === "saved" ? "checkmark" : "square.and.arrow.down"}
                buttonStyle="bordered" disabled={state === "saving" || state === "saved"}
                action={() => void save()} />
              <Text font="footnote" foregroundStyle="secondaryLabel" multilineTextAlignment="center">
                {state === "failed" ? "未能保存，可截图后在微信「扫一扫」里选择图片。" : "保存后，打开微信「扫一扫」，从相册选取。"}
              </Text>
            </>
          ) : null}
          <VStack spacing={6} alignment="leading" padding={14} frame={{maxWidth: Infinity, alignment:"leading"}}
            background="secondarySystemBackground" clipShape={{type:"rect",cornerRadius:16}}>
            <Text font="subheadline">生活中遇到纠纷，需要付费法律咨询的话，可以加我微信聊聊。</Text>
            <HStack spacing={6} frame={{ minHeight: 40 }}>
              <Text font="subheadline" foregroundStyle="secondaryLabel">微信</Text>
              <Text font="subheadline" fontWeight="medium">{WECHAT}</Text>
              <Spacer minLength={4} />
              <Button title={copied === "done" ? "已复制" : "复制"} font="subheadline"
                systemImage={copied === "done" ? "checkmark" : "doc.on.doc"}
                accessibilityLabel="复制微信号" action={() => void copy()} />
            </HStack>
            {copied === "failed" ? <Text font="caption" foregroundStyle="secondaryLabel">复制失败，可直接在微信里搜索上面的微信号。</Text> : null}
          </VStack>
          <AuthorPanel preview={(png: string) => { setCard(readCard(png)); setState("ready") }} />
        </VStack>
      </ScrollView>
    </VStack>
  )
}

export function CoffeeFooter() {
  const [open, setOpen] = useState(false)
  return (
    <HStack frame={{ maxWidth: Infinity, alignment: "center" }}
      sheet={open ? {
        isPresented: true,
        onChanged: setOpen,
        content: <CoffeeSheet close={() => setOpen(false)} />,
      } : undefined}>
      <Button buttonStyle="plain" action={() => setOpen(true)} accessibilityLabel="请作者喝杯咖啡">
        <HStack spacing={6} frame={{ minHeight: 44 }} contentShape="rect" foregroundStyle="secondaryLabel">
          <Image systemName="cup.and.saucer" font={15} />
          <Text font="subheadline">请作者喝杯咖啡</Text>
          <Image systemName="chevron.right" font={10} foregroundStyle="tertiaryLabel" />
        </HStack>
      </Button>
    </HStack>
  )
}
