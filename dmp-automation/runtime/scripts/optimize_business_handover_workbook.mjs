import path from "node:path";
import { mkdir } from "node:fs/promises";
import XLSX from "xlsx";

const sourcePath = "/Users/liuyi/Downloads/DMP标签类型与业务补充对照表-新.xlsx";
const outputDir = path.resolve("exports/business-handover");
const outputPath = path.join(outputDir, "DMP标签类型与业务补充对照表-业务填写优化版.xlsx");

function setCell(rows, rowIndex, colIndex, value) {
  if (!rows[rowIndex]) rows[rowIndex] = [];
  rows[rowIndex][colIndex] = value;
}

await mkdir(outputDir, { recursive: true });

const workbook = XLSX.readFile(sourcePath);

const guideRows = XLSX.utils.sheet_to_json(workbook.Sheets["填写说明"], { header: 1, defval: "" });
guideRows.push([
  "动态标签填写重点",
  "凡是需要“输入文字 -> 选择候选结果”的标签，优先填写可搜索对象的样式，例如店铺名、店铺ID、pageId、活动名、活动ID，不要只填写行为枚举。",
]);
guideRows.push([
  "真实案例建议",
  "建议写成“对象 + 行为 + 周期”的完整表达，方便直接转成自动化规则。",
]);
workbook.Sheets["填写说明"] = XLSX.utils.aoa_to_sheet(guideRows);

const templateRows = XLSX.utils.sheet_to_json(workbook.Sheets["业务补充模板"], { header: 1, defval: "" });
setCell(templateRows, 0, 4, "标准值/标准对象（动态标签重点填搜索对象）");
setCell(templateRows, 0, 7, "业务规则/填写提示");

setCell(templateRows, 1, 4, "店铺名 / 店铺ID / 店铺链接（至少提供一种）");
setCell(templateRows, 1, 7, "不要只填浏览/搜索等行为；优先补充页面里实际可搜索并选中的竞店对象");
setCell(templateRows, 1, 8, "Swisse旗舰店 + 搜索 + 90天");
setCell(templateRows, 1, 11, "如能提供搜索结果截图或店铺卡片样式更好");

setCell(templateRows, 2, 4, "页面名 / pageId / 会场名 / 页面链接（至少提供一种）");
setCell(templateRows, 2, 7, "不要只填曝光/点击等行为；优先补充淘积木页面对象如何被搜索和选中");
setCell(templateRows, 2, 8, "618会场首页 + 点击 + 30天");
setCell(templateRows, 2, 11, "如同名页面较多，请补唯一标识方式");

setCell(templateRows, 3, 4, "活动名 / 活动ID / 活动链接（至少提供一种）");
setCell(templateRows, 3, 7, "优先说明活动对象如何搜索、如何确认选中，以及是否还要补时间条件");
setCell(templateRows, 3, 8, "618加购活动A + 最近30天");
setCell(templateRows, 3, 11, "如果业务里常用活动简称，请一并补充");

setCell(templateRows, 4, 7, "请把业务口语和后台标准值对应清楚，可多对一");
setCell(templateRows, 4, 8, "拉新=访问新客/兴趣新客；老客=首购老客/复购老客");

setCell(templateRows, 5, 7, "除行为外，请补常用叶子类目、二级类目以及低覆盖时的升降级规则");
setCell(templateRows, 5, 8, "鱼油叶子类目量小 -> 升保健食品二级类目");

setCell(templateRows, 6, 7, "请列出哪些字段允许批量替换、哪些字段默认锁定");
setCell(templateRows, 6, 8, "用户年龄=可替换；店铺已购排除=锁定");

workbook.Sheets["业务补充模板"] = XLSX.utils.aoa_to_sheet(templateRows);

const faqRows = XLSX.utils.sheet_to_json(workbook.Sheets["FAQ"], { header: 1, defval: "" });
faqRows.push([
  "为什么动态标签不能只填行为？",
  "因为行为只是附加条件，自动化真正需要先定位“对象”本身，例如哪家店、哪个页面、哪个活动。",
]);
workbook.Sheets["FAQ"] = XLSX.utils.aoa_to_sheet(faqRows);

XLSX.writeFile(workbook, outputPath);
console.log(outputPath);
