import type { HolidayId } from "./holiday-calendar"

// 设计坐标，对应原有 24 pt 粗体的两行字面和行距。最终宽高由原生 Text 决定。
// 车图仍在文字前面。这里所有装饰都落在两行文字的留白或笔画内。
const ALL =
  "M.7 23 6.8 5.7H12L18 23H13.6L12.5 19.2H6.1L4.9 23ZM7.1 16H11.5L9.3 9Z" +
  "M19.4 5.7H23.6V19.5H31.1V23H19.4ZM33.1 5.7H37.3V19.5H45V23H33.1Z"
const G =
  "M16.9 42.4H9.2V45.5H12.9C12.8 47.5 11.2 48.8 9.1 48.8C6.3 48.8 4.9 46.5 4.9 43.2S6.4 37.6 9.1 37.6Q12 37.6 12.7 40.1H16.8C16.2 36.5 13.1 34.1 9.1 34.1C3.9 34.1 .8 37.6 .8 43.2S3.9 52.3 9.1 52.3Q17.1 52.3 16.9 43.8Z"
const O =
  "M0 43.2C0 37.6 3.2 34.1 8.45 34.1S16.9 37.6 16.9 43.2 13.7 52.3 8.45 52.3 0 48.8 0 43.2Z" +
  "M4.25 43.2Q4.25 48.8 8.45 48.8T12.65 43.2 8.45 37.6 4.25 43.2Z"
const D =
  "M55.7 34.5H62.5Q71.2 34.5 71.2 43.2T62.5 51.9H55.7ZM59.9 38V48.4H62.3Q66.9 48.4 66.9 43.2T62.3 38Z"

function path(d: string, fill = "", dx = 0) {
  return '<path fill-rule="evenodd"' + (fill ? ' fill="' + fill + '"' : '') +
    (dx ? ' transform="translate(' + dx + ' 0)"' : '') + ' d="' + d + '"/>'
}
const glyphs = path(ALL) + path(G) + path(O, "", 18.3) + path(O, "", 37) + path(D)

// 同一组节日场景共享字形。情人节保留独立的玫瑰色和心形细节。
function letterStyle(id: HolidayId) {
  switch (id) {
    case "eve":
    case "xmas": return "christmas"
    case "reunion": return "lantern"
    case "firstday": return "spring"
    case "qixi": return "moon"
    default: return id
  }
}
type LetterStyle = ReturnType<typeof letterStyle>
type Paint = [string, string, string]
// 字色、笔画底面、反光。浅色模式加深笔画，雪与高光仍保留亮色。
const inks: Record<LetterStyle, [Paint, Paint]> = {
  christmas: [["#155573","#092740","#83dafa"], ["#a0e3fc","#104362","#f4ffff"]],
  spring:    [["#a52b0e","#66110c","#ffb335"], ["#ffd56b","#8a260c","#fff5c1"]],
  moon:      [["#30346a","#171b49","#7568a9"], ["#fff0bc","#413164","#ffbc49"]],
  dragon:    [["#006453","#033e4a","#30c691"], ["#a3ffce","#063b39","#25bfab"]],
  lantern:   [["#9d1a37","#631130","#fff0a7"], ["#ffe6a1","#782032","#ff9758"]],
  valentine: [["#9b1848","#631130","#fff0a7"], ["#ffc6d6","#782032","#f3597a"]],
  halloween: [["#5b236f","#381844","#e37926"], ["#ffb04a","#441341","#fff396"]],
  newyear:   [["#135184","#132747","#59b7cb"], ["#c8f2ff","#143664","#fff8c0"]],
  national:  [["#b01f21","#6e080c","#ffd067"], ["#ffdf87","#7b0c19","#fff5ae"]],
}

function glint(x: number, y: number, r: number, color: string) {
  return '<g transform="translate(' + x + ' ' + y + ') scale(' + r + ')">' +
    path("M0-1Q.06-.09.87 0Q.1.1 0 1Q-.1.1-.87 0Q-.1-.1 0-1", color) + '</g>'
}

// 不规则积雪沿 A 顶、L 的竖画和横脚、GOOD 的圆弧分段堆起。蓝色雪檐压在字面上。
function snow(light: boolean) {
  const cap =
    "M4.7 8.4Q4 6.8 5.7 5.6Q5.8 3.8 8.1 4Q10.6 1.8 12.4 4.6Q14.6 4.4 14.6 7.1Q15.5 8.6 14 9.3Q12.8 9.5 12.4 7.8Q11 8.8 10 7.3Q8.7 8.8 7 8.1Q5.5 10 4.7 8.4Z" +
    "M18.4 7.5Q17.8 5.7 19.3 4.9Q19.9 2.9 22.4 3.6Q25.1 3.7 24.7 6.7Q25 8.3 23.7 8.3L22.9 10.3Q22.4 10.8 22 7.6Q21.1 8.5 20.2 7.5Q19.2 8.5 18.4 7.5Z" +
    "M32.1 7.4Q31.7 4.3 34.5 4.3Q37.4 2.8 38 5.2Q39.7 7.9 37.4 8.3Q36 7 35.1 7.8Q33 9 32.1 7.4Z" +
    "M23.4 19.5Q23.9 17.8 25.3 18.1Q27.1 16.4 28.8 18Q31.5 17.1 31.5 20Q30.5 21.6 29.4 20Q28.3 21.1 27.2 19.9Q24.3 20.8 23.4 19.5Z" +
    "M37.2 19.7Q38.8 17.5 40 18.4Q42 16 43.2 18Q46.2 17.1 45.6 20.3Q44.6 21.5 43.2 20Q42.1 20.5 41.1 19.9Q38.6 21 37.2 19.7Z" +
    "M1.7 38Q1.7 35 4.1 34.4Q4.7 32 7.6 32.6Q9.7 30.5 12 32.7Q16.8 32.4 16.3 37Q15.6 39.2 12.9 36.9Q11.8 38.2 10.2 36.5Q8 37.4 6.7 36.9Q5.2 39.2 4.1 38.1Q2.5 40 1.7 38Z" +
    "M19.3 37.5Q19 35.6 21.7 34.6Q23.5 31.6 26 33Q28.9 30 31.5 33.9Q34.7 33.9 34.3 38.2Q33.6 39.5 32.7 38L32 40.3Q31.3 40.7 31 37.6Q30.1 38.1 29.1 36.8Q27.8 37.8 26.4 36.8Q25 38 23.6 37.5Q21.1 39.2 19.3 37.5Z" +
    "M37.6 38Q37.3 35.4 40 34.8Q41.6 32.4 43.8 33Q47 31.2 48.3 33.5Q51.9 32.7 52.6 37.1Q51.9 38.9 49.8 37.5Q48.8 38 47 36.9Q45 38 43.5 36.7Q41.5 38.9 40 37.8Q38.7 39.6 37.6 38Z" +
    "M55 37Q53.9 34.6 56.3 33.6Q57.7 31.4 60.2 32.8Q62.8 30.5 65.3 33Q69.3 32.9 69.5 37.6Q68 39 66 37.8Q65 38.6 64.2 37.1Q61.6 37.7 59.7 36.9Q58.4 38.7 57 37.3Q55.6 38 55 37Z"
  return '<g transform="translate(0 .8)" stroke="#20516b" stroke-width=".75">' + path(cap, "#69bddf") + '</g>' +
    '<g stroke="' + (light ? "#5989aa" : "#d7f5ff") + '" stroke-width=".4">' + path(cap,"#ffffff") + '</g>' +
    glint(16.8,2.2,1.45,light?"#5086b2":"#fff") + glint(40.6,11.4,2.2,light?"#75a4c8":"#fff")
}

function trim(id: LetterStyle, light: boolean, highlight: string) {
  const gold = light ? "#c36516" : "#ffda75"
  switch (id) {
    case "christmas": return snow(light)
    case "spring":
      return path("M1.5 22.4 7.25 6.3H11L7.9 7.2ZM20 6.3H23L20.9 7.2 20 22ZM33.7 6.3H36.5L34.6 7.2 33.7 22ZM24.4 20H30.5L25.2 21ZM38 20H44.3L39 21ZM1.8 43Q2.6 34.2 11.5 35Q4.6 35.4 1.8 43ZM56.4 35H63L57.6 36.2L56.4 51Z",highlight) +
        [18.3,37].map(x=>path("M1 43Q1 34.6 10.4 34.9Q3.4 35.7 1 43ZM6 51.3Q14.9 51.3 16 43Q13.8 50 6 51.3Z",highlight,x)).join("") +
        glint(35,6.8,3.4,highlight)+glint(65,36.2,2.5,highlight)
    case "moon":
      return path("M46.8 34.3C37.4 37 39 50.6 48.6 50.3Q50 50.2 51.3 49.5C48.7 53.2 41.4 53.1 38.5 48.7C34.5 42 38.3 33.7 46.8 34.3Z",gold) +
        glint(47.3,42.6,2.4,gold)+glint(39.8,10,2.7,gold)+glint(43,7,1.25,gold)
    case "dragon":
      return path("M1.8 20Q3.8 18 6 19.8L5.5 21Q3.2 20 1.2 22ZM19.5 20Q22 18.4 25 20Q28 21 31 19.6V21.6Q28 23 25 21.5Q22 20.2 19.5 21.8ZM33 21Q36 22 39 20Q42 18.6 45 20V21.7Q42 20.3 39 21.8Q36 23.4 33 22Z",highlight) +
        [0,18.3,37].map(x=>path("M1 47Q3 45.7 5.4 47Q8.1 50.8 12 47.5Q14 45.8 16 47L15 49.2Q14 48.2 11.8 50Q8.6 51.8 5.6 49Q3.1 47.3 2 49Z",highlight,x)).join("") +
        path("M56 47Q58 46 60 47.6T66.4 47.5Q68.7 46.3 70.3 47.7L69.5 49.2Q68 48 66 49.4T60 49.3Q58 47.5 56 49Z",highlight)
    case "valentine":
    case "lantern":
      return [18.3,37].map(x=>path("M5.3 34.6H11.5V36H5.3ZM5.3 50.4H11.5V51.9H5.3ZM8 52H9V54L10.1 56.8H6.9L8 54Z",gold,x) +
        path("M2 42Q2 36 7.8 35.7Q3.3 37 2 42ZM15 44Q15 50 9.5 50.8Q14 49 15 44Z",highlight,x)).join("") +
        path("M35.2 11L37 14L35.2 17L33.5 14Z",highlight) +
        (id === "valentine" ? '<path fill="#f45b84" d="M26.7 46Q20.1 39 25.2 39.8L26.7 41Q29 38.5 30 41Q30 43.4 26.7 46Z"/>' : "")
    case "halloween":
      return path("M12.7 21H16L15 25Q13 29 13.2 24ZM19.5 22H31L29 23L28 26Q27 28 26.3 24L24.2 23L22.6 28Q21.1 28.7 21.4 25ZM33.1 22.6H45L42.2 26L40.4 23.3L36.4 23.2L35.3 25Z",light?"#5b236f":"#ffb04a") +
        path("M21.2 8L22.1 7.1L21.4 14ZM58 36L59 38L57.2 45ZM20.9 45Q19.6 38 26 35.3Q21.4 38 20.9 45Z",highlight)
    case "newyear":
      return path("M2 19L6.4 14.7L5.8 17L1 22ZM19.5 15.6L23.4 11.7V14L19.5 18ZM33.2 15.6L37 11.8V14.2L33.2 18ZM56 46L59.5 42.3V45L56 48.6Z",highlight) +
        glint(22.8,6.5,4,gold)+glint(41.9,35.5,3.8,gold)+glint(46.2,32.9,1.55,gold)
    case "national":
      return path("M3.2 16L7.5 11.8L6.9 14L2.2 19ZM19.5 15L23.5 11V13L19.5 17ZM33 15L37 11V13L33 17ZM56 46L59.8 42V44L56 48Z",highlight) +
        path("M26.7 39.4L27.9 41.9L30.7 42.4L28.6 44.3L29.1 47L26.7 45.7L24.2 47L24.7 44.3L22.6 42.4L25.5 41.9Z",gold)
  }
}

export function letteringSVG(id: HolidayId, light: boolean): string {
  const style = letterStyle(id)
  const [ink, depth, highlight] = inks[style][light ? 0 : 1]
  const outline = light ? "#fffaf1" : depth
  return '<svg xmlns="http://www.w3.org/2000/svg" width="288" height="232" viewBox="0 0 72 58" preserveAspectRatio="none" stroke-linejoin="round">' +
    '<g transform="translate(0 .8)" fill="' + depth + '" stroke="' + depth + '" stroke-width=".8">' + glyphs + '</g>' +
    '<g fill="' + ink + '" stroke="' + outline + '" stroke-width="' + (light ? .5 : .68) + '">' + glyphs + '</g>' +
    '<g fill="' + ink + '">' + glyphs + '</g>' + trim(style, light, highlight) + '</svg>'
}
