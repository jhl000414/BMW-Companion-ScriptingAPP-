import { Button, HStack, List, Picker, Section, Spacer, Text, VStack, Widget, type WidgetFamily, useState } from "scripting"
import { DEFAULT_FIXED_THEME, HOLIDAYS, HOLIDAY_IDS, holidayLabel, holidayMode } from "./holiday-themes"
import { builtIn, themePlan } from "./holiday-calendar"
import { savedSchedules } from "./holiday-sync"
import { loadSettings } from "./storage"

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
    <Section header={<Text font="headline">自动模式的显示日期</Text>}
      footer={<Text font="caption">这里的日期包含节前 3 天。圣诞和春节会分段换装，遇到节日重叠，以表里显示的主题为准。暂定日期只用于主题切换。</Text>}>
      <Picker title="年份" pickerStyle="menu" value={year}
        onChanged={(y: number) => { setYear(y); setSaved(savedSchedules(y)) }}
        onAppear={() => setSaved(savedSchedules(year))}>
        {years.map(y => <Text key={String(y)} tag={y}>{y} 年</Text>)}
      </Picker>
      <Text font="caption" foregroundStyle="secondaryLabel">{source}</Text>
      {themePlan(year, saved).map(run => (
        <HStack key={String(run.start)}>
          <VStack alignment="leading" spacing={2}>
            <Text>{HOLIDAYS[run.id].name}</Text>
            <Text font="caption" foregroundStyle="secondaryLabel">{HOLIDAYS[run.id].title}</Text>
          </VStack>
          <Spacer minLength={4} />
          <Text font="subheadline" foregroundStyle="secondaryLabel" lineLimit={1} minScaleFactor={0.72}>
            {run.start === run.end ? scheduleDate(run.start, year)
              : `${scheduleDate(run.start, year)} – ${scheduleDate(run.end, year)}`}
          </Text>
        </HStack>
      ))}
    </Section>
  )
}

export function WidgetPreviewPage({ holiday = false }: { holiday?: boolean }) {
  const [selection, setSelection] = useState<string>(() => {
    if (!holiday) return "auto"
    const current = holidayMode(loadSettings())
    return current && current !== "auto" ? current : DEFAULT_FIXED_THEME
  })
  const [tone, setTone] = useState("auto")
  const names: Record<string, string> = { auto: "跟随当前设置", normal: "日常外观" }
  for (const id of HOLIDAY_IDS) names[id] = holidayLabel(id)
  const preview = async (family: WidgetFamily) => {
    // 锁屏只预览节日图标，实际配色交给系统。
    const desktopTone = !family.startsWith("accessory") && (tone === "light" || tone === "dark") ? tone : undefined
    const options: Record<string, string> = {}
    for (const key of Object.keys(names)) {
      options[names[key]] = JSON.stringify({
        holidayPreview: key,
        appearancePreview: desktopTone,
      })
    }
    await Widget.preview({ family, parameters: { options, default: names[selection] } })
  }
  return (
    <List navigationTitle={holiday ? "节日主题预览" : "组件预览"} navigationBarTitleDisplayMode="inline">
      <Section footer={<Text font="caption">选「跟随当前设置」查看今天的效果，也可以指定节日试看。预览配色仅用于桌面，预览不会更改设置。</Text>}>
        <Picker title="预览外观" pickerStyle="menu" value={selection} onChanged={setSelection}>
          <Text tag="auto">{names.auto}</Text>
          <Text tag="normal">{names.normal}</Text>
          {HOLIDAY_IDS.map(id => (
            <Text key={id} tag={id}>{holidayLabel(id)}</Text>
          ))}
        </Picker>
        <Picker title="预览配色" pickerStyle="menu" value={tone} onChanged={setTone}>
          <Text tag="auto">跟随当前设置</Text>
          <Text tag="light">浅色</Text>
          <Text tag="dark">深色</Text>
        </Picker>
      </Section>
      <Section header={<Text font="headline">桌面组件</Text>}
        footer={<Text font="caption">节日图案每格约代表 10% 的油量或电量。</Text>}>
        <Button title="小号" systemImage="square" action={() => void preview("systemSmall")} />
        <Button title="中号" systemImage="rectangle" action={() => void preview("systemMedium")} />
        <Button title="大号" systemImage="square.fill" action={() => void preview("systemLarge")} />
      </Section>
      <Section header={<Text font="headline">锁屏组件</Text>}
        footer={<Text font="caption">单行在时间上方，圆形和矩形在下方。颜色随系统变化，有车况提醒时优先显示提醒。</Text>}>
        <Button title="锁屏圆形" systemImage="circle" action={() => void preview("accessoryCircular")} />
        <Button title="锁屏矩形" systemImage="rectangle.inset.filled" action={() => void preview("accessoryRectangular")} />
        <Button title="锁屏单行" systemImage="text.alignleft" action={() => void preview("accessoryInline")} />
      </Section>
      {holiday ? <HolidaySchedule /> : null}
    </List>
  )
}
