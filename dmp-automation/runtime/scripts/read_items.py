#!/Users/liuyi/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3

from __future__ import annotations

import csv
import json
import sys
from pathlib import Path

from openpyxl import load_workbook


ITEM_ID_HEADERS = {
    "item_id",
    "itemid",
    "宝贝id",
    "商品id",
    "货品id",
}
PRODUCT_NAME_HEADERS = {
    "商品名称",
    "商品名",
    "货品名称",
    "宝贝名称",
    "title",
    "product_name",
}
SHOP_ID_HEADERS = {"shop_id", "shopid", "店铺id", "店铺id", "店铺编号"}
COMPETITOR_SHOP_ID_HEADERS = {
    "competitor_shop_id",
    "competitor_shopid",
    "竞店id",
    "竞店编号",
    "target_shop_id",
}


def normalize_header(value: object) -> str:
    return str(value or "").strip()


def find_header_index(headers: list[str], candidates: set[str]) -> int:
    lowered = [h.lower() for h in headers]
    for idx, header in enumerate(lowered):
        if header in candidates:
            return idx
    return -1


def row_to_record(row: list[object], headers: list[str], item_idx: int, name_idx: int) -> dict[str, str] | None:
    if item_idx < 0 or item_idx >= len(row):
        return None
    item_id = str(row[item_idx] or "").strip()
    if not item_id:
        return None
    product_name = ""
    if 0 <= name_idx < len(row):
        product_name = str(row[name_idx] or "").strip()
    normalized_headers = [h.lower() for h in headers]
    shop_idx = find_header_index(normalized_headers, SHOP_ID_HEADERS)
    competitor_shop_idx = find_header_index(normalized_headers, COMPETITOR_SHOP_ID_HEADERS)
    shop_id = str(row[shop_idx] or "").strip() if 0 <= shop_idx < len(row) else ""
    competitor_shop_id = str(row[competitor_shop_idx] or "").strip() if 0 <= competitor_shop_idx < len(row) else ""

    return {
        "itemId": item_id,
        "productName": product_name,
        "shopId": shop_id,
        "competitorShopId": competitor_shop_id,
        "raw": {
            headers[i]: ("" if i >= len(row) or row[i] is None else str(row[i]))
            for i in range(len(headers))
        },
    }


def load_from_csv(path: Path) -> dict:
    with path.open("r", encoding="utf-8-sig", newline="") as handle:
        reader = csv.reader(handle)
        rows = list(reader)
    if not rows:
        return {"sheetName": path.name, "records": [], "headers": []}
    headers = [normalize_header(cell) for cell in rows[0]]
    item_idx = find_header_index(headers, ITEM_ID_HEADERS)
    name_idx = find_header_index(headers, {x.lower() for x in PRODUCT_NAME_HEADERS})
    records = []
    for row in rows[1:]:
        record = row_to_record(row, headers, item_idx, name_idx)
        if record:
            records.append(record)
    return {"sheetName": path.name, "records": records, "headers": headers}


def load_from_excel(path: Path, requested_sheet: str | None) -> dict:
    workbook = load_workbook(path, read_only=True, data_only=True)
    sheet_names = workbook.sheetnames
    selected = requested_sheet if requested_sheet in sheet_names else None

    if selected is None:
        for name in sheet_names:
            sheet = workbook[name]
            rows = list(sheet.iter_rows(min_row=1, max_row=3, values_only=True))
            if not rows:
                continue
            headers = [normalize_header(cell) for cell in rows[0]]
            if find_header_index(headers, ITEM_ID_HEADERS) >= 0:
                selected = name
                break

    if selected is None:
        selected = workbook.sheetnames[0]

    sheet = workbook[selected]
    rows = list(sheet.iter_rows(values_only=True))
    if not rows:
        return {"sheetName": selected, "records": [], "headers": []}
    headers = [normalize_header(cell) for cell in rows[0]]
    item_idx = find_header_index(headers, ITEM_ID_HEADERS)
    name_idx = find_header_index(headers, {x.lower() for x in PRODUCT_NAME_HEADERS})
    records = []
    for row in rows[1:]:
        record = row_to_record(list(row), headers, item_idx, name_idx)
        if record:
            records.append(record)
    return {"sheetName": selected, "records": records, "headers": headers}


def main() -> int:
    if len(sys.argv) < 2:
        raise SystemExit("Usage: read_items.py <file> [sheet_name]")
    path = Path(sys.argv[1]).expanduser().resolve()
    sheet_name = sys.argv[2] if len(sys.argv) > 2 else None
    suffix = path.suffix.lower()
    if suffix == ".csv":
        result = load_from_csv(path)
    elif suffix in {".xlsx", ".xlsm", ".xltx", ".xltm"}:
        result = load_from_excel(path, sheet_name)
    else:
        raise SystemExit(f"Unsupported file type: {suffix}")
    json.dump(result, sys.stdout, ensure_ascii=False)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
