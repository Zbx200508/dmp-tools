#!/usr/bin/env python3

import json
import sys
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font


MAX_CATEGORY_LEVELS = 6


def compute_request_status(tag):
    resolver_meta = tag.get("resolverMeta") or {}
    return to_text(resolver_meta.get("requestStatus"))


def compute_resolver_id(tag):
    resolver = tag.get("valueResolver") or {}
    return to_text(resolver.get("resolverId"))


def compute_nl_status(tag):
    resolver = tag.get("valueResolver") or {}
    resolver_type = to_text(resolver.get("type"))
    request_status = compute_request_status(tag)
    value_option_count = len(tag.get("valueOptions") or [])

    if request_status == "resolver_pending":
        return "object_pending"
    if request_status == "request_template_ready":
        return "request_ready"
    if request_status == "capture_needed":
        return "capture_needed"
    if resolver_type == "enum" and value_option_count > 0:
        return "ready_static_enum"
    if resolver_type == "search" and value_option_count > 0:
        return "ready_search_with_values"
    if resolver_type == "item_bound" and compute_resolver_id(tag):
        return "item_bound_ready"
    if resolver_type == "text":
        return "text_input_manual"
    if resolver_type in {"search", "enum", "item_bound"}:
        return "recognizable"
    return "unknown"


def is_nl_ready(tag):
    return compute_nl_status(tag) in {
        "object_pending",
        "request_ready",
        "ready_static_enum",
        "ready_search_with_values",
        "item_bound_ready",
        "recognizable",
    }


def to_text(value):
    if value is None:
        return ""
    if isinstance(value, (list, dict)):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def normalize_row(tag):
    category_path = tag.get("categoryPath") or []
    resolver = tag.get("valueResolver") or {}
    resolver_meta = tag.get("resolverMeta") or {}
    period_options = tag.get("periodOptions") or []
    behavior_options = tag.get("behaviorOptions") or []
    value_options = tag.get("valueOptions") or []

    row = {
        "tagId": to_text(tag.get("tagId")),
        "tagName": to_text(tag.get("tagName")),
        "tagDescription": to_text(tag.get("tagDescription")),
        "sourcePage": to_text(tag.get("sourcePage")),
        "categoryPath": " / ".join(category_path),
        "resolverType": to_text(resolver.get("type")),
        "resolverId": to_text(resolver.get("resolverId")),
        "requestStatus": compute_request_status(tag),
        "nlStatus": compute_nl_status(tag),
        "supportsMultipleValues": to_text(tag.get("supportsMultipleValues")),
        "valueType": to_text(tag.get("valueType")),
        "periodOptionCount": len(period_options),
        "behaviorOptionCount": len(behavior_options),
        "valueOptionCount": len(value_options),
        "aliases": " | ".join(tag.get("aliases") or []),
        "operatorAND": to_text((tag.get("operatorSupport") or {}).get("and")),
        "operatorOR": to_text((tag.get("operatorSupport") or {}).get("or")),
        "operatorNOT": to_text((tag.get("operatorSupport") or {}).get("not")),
        "periodOptions": " | ".join(
            f"{to_text(item.get('label'))}:{to_text(item.get('value'))}"
            for item in period_options
        ),
        "behaviorOptions": " | ".join(
            f"{to_text(item.get('label'))}:{to_text(item.get('value'))}"
            for item in behavior_options
        ),
        "valueOptionsPreview": " | ".join(
            f"{to_text(item.get('label'))}:{to_text(item.get('value'))}"
            for item in value_options[:20]
        ),
        "resolverMeta": to_text(resolver_meta),
    }

    for index in range(MAX_CATEGORY_LEVELS):
        row[f"categoryLevel{index + 1}"] = to_text(category_path[index] if index < len(category_path) else "")

    return row


def autosize(worksheet):
    for column_cells in worksheet.columns:
        max_length = 0
        column_letter = column_cells[0].column_letter
        for cell in column_cells:
            value = "" if cell.value is None else str(cell.value)
            if len(value) > max_length:
                max_length = len(value)
        worksheet.column_dimensions[column_letter].width = min(max(12, max_length + 2), 48)


def main():
    if len(sys.argv) != 3:
        raise SystemExit("Usage: export_tag_catalog_excel.py <normalized-tags.json> <output.xlsx>")

    input_path = Path(sys.argv[1]).expanduser().resolve()
    output_path = Path(sys.argv[2]).expanduser().resolve()
    tags = json.loads(input_path.read_text(encoding="utf-8"))
    rows = [normalize_row(tag) for tag in tags]
    nl_ready_rows = [normalize_row(tag) for tag in tags if is_nl_ready(tag)]
    pending_rows = [
        normalize_row(tag)
        for tag in tags
        if compute_request_status(tag) in {"resolver_pending", "capture_needed"}
    ]

    workbook = Workbook()
    summary = workbook.active
    summary.title = "summary"
    summary_rows = [
        ("generated_from", str(input_path)),
        ("tag_count", len(tags)),
        ("nl_ready_tag_count", len(nl_ready_rows)),
        ("pending_resolver_count", len(pending_rows)),
        ("source_pages", len({row["sourcePage"] for row in rows if row["sourcePage"]})),
        ("resolver_types", len({row["resolverType"] for row in rows if row["resolverType"]})),
        ("category_level_1_count", len({row["categoryLevel1"] for row in rows if row["categoryLevel1"]})),
    ]
    summary.append(["metric", "value"])
    for cell in summary[1]:
        cell.font = Font(bold=True)
    for row in summary_rows:
        summary.append(list(row))
    autosize(summary)

    sheet = workbook.create_sheet("tags")
    headers = [
        "tagId",
        "tagName",
        "tagDescription",
        "sourcePage",
        "categoryLevel1",
        "categoryLevel2",
        "categoryLevel3",
        "categoryLevel4",
        "categoryLevel5",
        "categoryLevel6",
        "categoryPath",
        "resolverType",
        "resolverId",
        "requestStatus",
        "nlStatus",
        "supportsMultipleValues",
        "valueType",
        "operatorAND",
        "operatorOR",
        "operatorNOT",
        "periodOptionCount",
        "behaviorOptionCount",
        "valueOptionCount",
        "periodOptions",
        "behaviorOptions",
        "valueOptionsPreview",
        "aliases",
        "resolverMeta",
    ]
    sheet.append(headers)
    for cell in sheet[1]:
        cell.font = Font(bold=True)
    for row in rows:
        sheet.append([row.get(header, "") for header in headers])
    autosize(sheet)
    sheet.freeze_panes = "A2"

    nl_ready_sheet = workbook.create_sheet("nl_ready_tags")
    nl_ready_sheet.append(headers)
    for cell in nl_ready_sheet[1]:
        cell.font = Font(bold=True)
    for row in nl_ready_rows:
        nl_ready_sheet.append([row.get(header, "") for header in headers])
    autosize(nl_ready_sheet)
    nl_ready_sheet.freeze_panes = "A2"

    pending_sheet = workbook.create_sheet("pending_resolvers")
    pending_sheet.append(headers)
    for cell in pending_sheet[1]:
        cell.font = Font(bold=True)
    for row in pending_rows:
        pending_sheet.append([row.get(header, "") for header in headers])
    autosize(pending_sheet)
    pending_sheet.freeze_panes = "A2"

    output_path.parent.mkdir(parents=True, exist_ok=True)
    workbook.save(output_path)
    print(output_path)


if __name__ == "__main__":
    main()
