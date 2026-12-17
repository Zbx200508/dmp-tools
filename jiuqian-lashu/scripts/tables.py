import json
import re
import sys
from collections import Counter
from datetime import date
from pathlib import Path

from openpyxl import load_workbook


BASE_FIELDS = (
    "年", "半年", "季度", "月", "平台", "一级品类", "二级品类",
    "三级品类", "四级品类", "品牌",
)
METRICS = ("销售额(元)", "销量(件)", "均价(元)")
TABLES = {
    "brand": ("行业-品牌排行", "品牌竞争格局", BASE_FIELDS + METRICS),
    "product": ("行业-商品排行", "TOP商品", BASE_FIELDS + ("店铺", "商品名", "商品ID", "URL") + METRICS),
}
EXPECTED_PLATFORM = {"jd": "京东", "douyin": "抖音"}


def month_key(value):
    if isinstance(value, date):
        return value.strftime("%Y%m")
    result = str(value or "").strip().replace("-", "")
    if len(result) == 8 and result.endswith("01"):
        result = result[:6]
    if not re.fullmatch(r"20\d{2}(0[1-9]|1[0-2])", result):
        raise ValueError(f"无效月份：{value}")
    return result


def row_months(begin, end):
    year, month = int(begin[:4]), int(begin[4:])
    while (key := f"{year:04d}{month:02d}") <= end:
        yield key
        year, month = (year + 1, 1) if month == 12 else (year, month + 1)


def normalize_path(value):
    return tuple(part.strip() for part in str(value).split(">"))


def output_json(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    intermediate = path.with_suffix(".partial")
    intermediate.write_text(json.dumps(data, ensure_ascii=False, default=str), encoding="utf-8")
    intermediate.replace(path)


def verify(manifest):
    wanted = tuple(manifest["path"])
    depth = 3 if wanted[2] else 2
    platform = manifest["platform"]
    if platform not in EXPECTED_PLATFORM.values():
        raise ValueError(f"未配置的平台：{platform}")
    data = {name: [] for name in TABLES}
    for item in manifest["books"]:
        book = load_workbook(item["path"], read_only=True, data_only=True)
        try:
            notes = dict(list(book["来源说明"].values)[1:])
            requested = tuple(segment for segment in wanted if segment)
            if (notes.get("平台") != platform or notes.get("类目口径") != "平台原始类目（org）"
                    or normalize_path(notes.get("类目", "")) != requested):
                raise ValueError("来源说明中的平台、类目口径或完整路径不匹配")
            records = list(book["来源记录"].values)[1:]
            for key, (tab, _, fields) in TABLES.items():
                source_counts = Counter()
                for record in records:
                    if record[0] == tab:
                        source_counts[month_key(record[2])] += int(record[5])
                source_counts = +source_counts
                observed = Counter()
                if tab in book.sheetnames:
                    rows = book[tab].values
                    header = [str(cell or "").strip() for cell in next(rows)]
                    if any(header.count(col) != 1 for col in fields):
                        raise ValueError(f"列缺失或重名：{tab}")
                    indexes = [header.index(col) for col in fields]
                    for row in rows:
                        if not any(value is not None for value in row):
                            continue
                        values = [row[index] for index in indexes]
                        month = month_key(values[3])
                        scope = tuple(str(col or "").strip() for col in values[5:8])
                        if scope[:depth] != wanted[:depth] or values[4] != platform or not item["start"] <= month <= item["end"]:
                            raise ValueError(f"数据行超出请求范围：{tab} {month} {scope}")
                        if key == "product" and values[13] is not None:
                            values[13] = str(values[13])
                        observed[month] += 1
                        data[key].append(values)
                if observed != source_counts:
                    raise ValueError(f"实际行数与来源记录不一致：{tab} {observed} {source_counts}")
        finally:
            book.close()
    counts = {key: Counter(month_key(row[3]) for row in rows) for key, rows in data.items()}
    output_json(Path(manifest["dest"]), data)
    item = manifest["books"][0]
    return {
        "rows": len(data["product"]), "brand_rows": len(data["brand"]),
        "brand_months": counts["brand"], "windows": [{
            "start": item["start"], "end": item["end"], "month_counts": counts["product"],
        }],
    }


def for_output(root):
    progress = json.loads((root / "progress.json").read_text(encoding="utf-8"))
    if progress["status"] != "complete":
        raise ValueError("取数队列尚未全部完成")
    jobs = [record for record in progress["jobs"].values() if record["phase"] == "complete"]
    if len(jobs) != progress["total"]:
        raise ValueError("完成任务数与队列总数不一致")
    rows = {key: [] for key in TABLES}
    coverage = []
    for job in jobs:
        group = {key: [] for key in TABLES}
        if job["file"]:
            path = Path(job["file"]).resolve()
            if path.parent != (root / ".validated").resolve():
                raise ValueError("核验文件不在任务目录内")
            group = json.loads(path.read_text(encoding="utf-8"))
        if len(group["brand"]) != job["brandRows"] or len(group["product"]) != job["rows"]:
            raise ValueError("核验明细行数与任务进度文件不一致")
        allowed_months = set(row_months(*job["window"]))
        result = {"path": job["category"], "window": job["window"]}
        for key, values in group.items():
            if any(len(row) != len(TABLES[key][2]) for row in values):
                raise ValueError(f"核验明细列数不一致：{key}")
            rows[key].extend(values)
            months = Counter(month_key(row[3]) for row in values)
            result[key] = {"rows": len(values), "months": dict(sorted(months.items())), "missing": sorted(allowed_months - months.keys())}
        coverage.append(result)
    return rows, coverage


def merge(root):
    import xlsxwriter

    data, coverage = for_output(root)
    destination = root / "品牌竞争格局与TOP商品.xlsx"
    temp = destination.with_suffix(".partial.xlsx")
    with xlsxwriter.Workbook(str(temp), {
        "constant_memory": True, "strings_to_formulas": False,
        "strings_to_numbers": False, "strings_to_urls": False,
    }) as book:
        headers = book.add_format({"bold": True, "bg_color": "#F2F2F2"})
        text_id = book.add_format({"num_format": "@"})
        for key, (_, title, fields) in TABLES.items():
            sheet = book.add_worksheet(title)
            sheet.freeze_panes(1, 0)
            values = data[key]
            if len(values) >= 1048576:
                raise ValueError(f"{title} 超出单张 Excel 工作表行数")
            sheet.autofilter(0, 0, len(values), len(fields) - 1)
            id_index = fields.index("商品ID") if "商品ID" in fields else None
            for index, field in enumerate(fields):
                width = 45 if field in ("商品名", "URL") else 24 if ("品类" in field or field in ("品牌", "店铺", "商品ID")) else 14
                sheet.set_column(index, index, width, text_id if index == id_index else None)
            sheet.write_row(0, 0, fields, headers)
            values.sort(key=lambda row: (tuple(str(v or "") for v in row[5:9]), month_key(row[3]), -float(row[-3] or 0)))
            for line, row in enumerate(values, 1):
                for column, value in enumerate(row):
                    if value in (None, ""):
                        continue
                    status = sheet.write_string(line, column, value, text_id) if column == id_index else sheet.write(line, column, value)
                    if status != 0:
                        raise ValueError(f"写入失败：{title} 第 {line + 1} 行")
    book = load_workbook(temp, read_only=True)
    try:
        for key, (_, title, fields) in TABLES.items():
            sheet = book[title]
            if tuple(next(sheet.values)) != fields or sheet.max_row != len(data[key]) + 1 or sheet.max_column != len(fields):
                raise ValueError(f"合并后检查失败：{title}")
    finally:
        book.close()
    temp.replace(destination)
    output_json(root / "coverage.json", coverage)
    return {"file": str(destination), "rows": {key: len(values) for key, values in data.items()}}


if __name__ == "__main__":
    if len(sys.argv) != 3 or sys.argv[1] not in {"verify", "merge"}:
        raise SystemExit("Usage: tables.py verify <manifest-json> | merge <job-directory>")
    result = verify(json.loads(sys.argv[2])) if sys.argv[1] == "verify" else merge(Path(sys.argv[2]).resolve())
    print(json.dumps(result, ensure_ascii=True))
