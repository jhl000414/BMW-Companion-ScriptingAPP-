import { Button, HStack, List, Picker, Section, Spacer, Text, Widget, useState } from "scripting"
import { HOLIDAYS, HOLIDAY_IDS } from "./holiday-themes"
import { builtIn, themePlan } from "./holiday-calendar"
import { savedSchedules } from "./holiday-sync"

function scheduleDate(day: number, year: number): string {
  const d = new Date(day * 86_400_000)
  return (d.getUTCFullYear() < year ? "上年 " : "") + (d.getUTCMonth()+1) + "月" + d.getUTCDate() + "日"
}

function HolidaySchedule() {
  const now = new Date()
  const current = now.getFullYear()
  const [year, setYear] = useState(current + (now.getMonth() === 11 ? 1 : 0))
  const years = Array.from({ length: 5 }, (_,i) => current + i)
  const [saved, setSaved] = useState(() => savedSchedules(year))
  const source = builtIn[year] ? "已按放假通知安排" : saved[year] ? "已同步放假安排" : "暂定，待同步年度安排"
  return (
    <Section header={<Text font="headline">主题显示日期</Text>}
      footer={<Text font="caption">日期含提前的 3 天。长假持续到最后一天，遇到中秋和国庆连休会分段显示。暂定日期只用于主题切换。</Text>}>
      <Picker title="年份" pickerStyle="menu" value={year}
        onChanged={(y: number) => { setYear(y); setSaved(savedSchedules(y)) }}
        onAppear={() => setSaved(savedSchedules(year))}>
        {years.map(y => <Text key={String(y)} tag={y}>{y} 年</Text>)}
      </Picker>
      <Text font="caption" foregroundStyle="secondaryLabel">{source}</Text>
      {themePlan(year, saved).map(run => (
        <HStack key={String(run.start)}>
          <Text>{HOLIDAYS[run.id].name}</Text>
          <Spacer />
          <Text font="subheadline" foregroundStyle="secondaryLabel">{scheduleDate(run.start, year)} – {scheduleDate(run.end, year)}</Text>
        </HStack>
      ))}
    </Section>
  )
}

export function WidgetPreviewPage({ holiday = false }: { holiday?: boolean }) {
  const [selection, setSelection] = useState(holiday ? "christmas" : "auto")
  const [tone, setTone] = useState("auto")
  const names: Record<string, string> = { auto: "跟随当前设置", normal: "日常外观" }
  for (const id of HOLIDAY_IDS) names[id] = HOLIDAYS[id].name
  const preview = async (family: "accessoryRectangular" | "systemSmall" | "systemMedium" | "systemLarge") => {
    if (family === "accessoryRectangular") {
      await Widget.preview({ family })
      return
    }
    const options: Record<string, string> = {}
    for (const key of Object.keys(names)) {
      options[names[key]] = JSON.stringify({
        holidayPreview: key,
        appearancePreview: tone === "light" || tone === "dark" ? tone : undefined,
      })
    }
    await Widget.preview({ family, parameters: { options, default: names[selection] } })
  }
  return (
    <List navigationTitle={holiday ? "节日主题预览" : "组件预览"} navigationBarTitleDisplayMode="inline">
      <Section footer={<Text font="caption">默认沿用桌面配色和深色开关。可单独预览任一主题和配色，不会改变桌面设置。每格约为 10% 的油量或电量。</Text>}>
        <Picker title="预览外观" pickerStyle="menu" value={selection} onChanged={setSelection}>
          <Text tag="auto">{names.auto}</Text>
          <Text tag="normal">{names.normal}</Text>
          {HOLIDAY_IDS.map(id => (
            <Text key={id} tag={id}>{HOLIDAYS[id].name} · {HOLIDAYS[id].title}</Text>
          ))}
        </Picker>
        <Picker title="预览配色" pickerStyle="menu" value={tone} onChanged={setTone}>
          <Text tag="auto">跟随当前设置</Text>
          <Text tag="light">浅色</Text>
          <Text tag="dark">深色</Text>
        </Picker>
      </Section>
      <Section header={<Text font="headline">桌面组件</Text>}>
        <Button title="小号" systemImage="square" action={() => void preview("systemSmall")} />
        <Button title="中号" systemImage="rectangle" action={() => void preview("systemMedium")} />
        <Button title="大号" systemImage="square.fill" action={() => void preview("systemLarge")} />
      </Section>
      {!holiday ? (
        <Section>
          <Button title="锁屏矩形" systemImage="rectangle.inset.filled" action={() => void preview("accessoryRectangular")} />
        </Section>
      ) : <HolidaySchedule />}
    </List>
  )
}
