// 组件预览：在 App 内按尺寸预览桌面组件（使用本地演示快照）
import { Button, List, Section, Text, Widget } from "scripting"

export function WidgetPreviewPage() {
  const options = {
    "默认布局": JSON.stringify({ vehicleId: "demo-bmw-i4", theme: "overview" }),
  }
  const preview = async (family: "accessoryRectangular" | "systemSmall" | "systemMedium" | "systemLarge") => {
    await Widget.preview({ family, parameters: { options, default: "默认布局" } })
  }
  return (
    <List navigationTitle="组件预览" navigationBarTitleDisplayMode="inline">
      <Section
        header={<Text font="headline">组件尺寸</Text>}
        footer={<Text font="caption">预览使用本地演示快照，会套用当前的名称、车图、背景设置。桌面最终效果仍需真机验收。</Text>}
      >
        <Button title="锁屏矩形" systemImage="rectangle.inset.filled" action={() => void preview("accessoryRectangular")} />
        <Button title="小号" systemImage="square" action={() => void preview("systemSmall")} />
        <Button title="中号" systemImage="rectangle" action={() => void preview("systemMedium")} />
        <Button title="大号" systemImage="square.fill" action={() => void preview("systemLarge")} />
      </Section>
    </List>
  )
}
