---
title: DMP Tag Catalog Capture Design
---

# DMP Tag Catalog Capture Design

## Goal

Build a tag-catalog layer that supports:

- natural-language audience logic
- tag-name to tag-id resolution
- tag-value resolution
- validation of supported operators and periods
- future request compilation for complex crowd logic

This module does not create crowds yet. It focuses on discovering and structuring the available tag system.

## What “Capture All Tags” Means

For this project, “all tags” means:

- all tags accessible to the current logged-in account from the DMP tag-market and related create page context

It may still be bounded by:

- account permissions
- category trees
- pagination
- lazy loading
- search-only result sets

## Capture Modes

### 1. Visible DOM Snapshot

Use when:

- validating page structure
- quickly extracting currently rendered tags

Pros:

- fast to debug
- simple

Cons:

- incomplete
- only captures loaded content

### 2. Network Catalog Capture

Use when:

- building the long-term tag directory
- discovering search, pagination, category, and value APIs

Pros:

- much closer to the true accessible tag universe
- better for later pseudo-request compilation

Cons:

- requires request analysis
- may involve multiple request families

## Recommended First Capture Method

Use Chrome DevTools Protocol capture against a legitimately logged-in Chrome instance.

Expected flow:

1. launch or reuse Chrome with a remote debugging port
2. keep the user logged in to 达摩盘
3. run the project capture command
4. manually browse the tag market during the capture window
5. persist matching requests and responses into the session directory

Current CLI entrypoint:

```bash
node ./src/cli.mjs capture-tags \
  --output-dir catalog/tags/latest \
  --cdp-url http://127.0.0.1:9222 \
  --duration-ms 60000
```

The first implementation target is network recording, not yet automatic tag normalization from live traffic.

## Required Tag Fields

Each tag record should eventually normalize to:

```json
{
  "tagId": "string",
  "tagName": "同行宝贝行为人群",
  "tagDescription": "string",
  "categoryPath": ["标签市场", "人群", "同行"],
  "sourcePage": "crowds-new/create",
  "valueResolver": {
    "type": "enum|search|range|text|item_bound|unknown",
    "searchApi": "string",
    "queryParam": "keyword",
    "resultLabelField": "title",
    "resultValueField": "id"
  },
  "operatorSupport": {
    "and": true,
    "or": true,
    "not": true
  },
  "valueType": "enum|text|range|item-bound|unknown",
  "valueOptions": [
    {
      "label": "搜索",
      "value": "5"
    }
  ],
  "periodOptions": [
    {
      "label": "最近90天",
      "value": "90"
    }
  ],
  "supportsMultipleValues": true,
  "raw": {}
}
```

## Capture Outputs

Recommended output files:

```text
catalog/
  tags/
    latest/
      capture-session.json
      requests.ndjson
      responses.ndjson
      tag-records.ndjson
      normalized-tags.json
      unresolved-fields.json
```

## Session Manifest

Each capture session should track:

- session id
- timestamp
- source URL
- capture mode
- account hint if available
- page titles visited
- request families discovered
- normalization warnings

## Request Families To Discover

During tag-market exploration, identify at least these request classes:

1. bootstrap requests
2. tag-search requests
3. category-tree requests
4. tag-detail requests
5. tag-value option requests
6. pagination requests

## Normalization Rules

When raw tags are captured, normalize:

- tag name whitespace
- repeated category labels
- duplicate visible tags from repeated renders
- period labels and codes
- behavior labels and codes

Do not discard raw payloads. Keep raw payloads alongside normalized records.

## Duplicate Handling

Duplicates should be grouped, not blindly removed.

Possible duplicate reasons:

- same tag rendered in multiple categories
- same tag visible in both search results and detail panels
- same tag returned by multiple APIs

Use a duplicate key strategy:

1. `tagId` if stable
2. otherwise `tagName + categoryPath`
3. otherwise `tagName` with explicit ambiguity marking

## Why This Matters For Natural Language

The natural-language layer will depend on this catalog to answer:

- which tag did the user mean
- which values are legal
- whether a tag supports multiple values
- whether a tag supports a period field
- how the tag compiles into the request body

It also needs to answer:

- whether a user keyword should map to a dynamic search tag
- whether the user should confirm among multiple candidate tags
- how to fetch candidate options for a chosen dynamic tag

## Preferred Tag Pool

To improve recommendation accuracy over time, the catalog layer should support a maintainable preferred-tag pool.

Recommended behavior:

- rank tags inside the preferred pool first
- if the preferred pool does not cover the query well enough, append broader catalog fallback candidates
- keep both lists visible so the user can still inspect alternatives during the early cold-start phase

Current project support:

- `suggest-tags --preferred-tags-file examples/dmp/preferred-tags.example.json`
- `resolve-query --preferred-tags-file examples/dmp/preferred-tags.example.json`
- `suggest-tags --scenario-key competitor_item --history-reports-dir reports`
- `resolve-query --scenario-key keyword_category --history-reports-dir reports`

Suggested pool fields:

```json
{
  "tagIds": ["283736", "289122"],
  "tagNames": ["同行宝贝行为人群", "关键词行为人群"],
  "aliases": ["同行", "保健品品类"],
  "weightsByTagId": {
    "283736": 15,
    "289122": 12
  }
}
```

Recommended long-term structure:

```json
{
  "global": {
    "tagIds": ["283736", "289122"]
  },
  "scenarios": {
    "competitor_item": {
      "tagIds": ["283736"]
    },
    "keyword_category": {
      "tagIds": ["289122"]
    },
    "retargeting_shop": {
      "tagIds": ["152329", "213740"]
    }
  }
}
```

## History Weighting

To reduce cold-start noise while still learning from real usage:

- keep the preferred pool explicit and editable
- layer report-derived history weights on top
- boost tags that were used repeatedly in the same `scenarioKey`
- still return fallback candidates outside the preferred/history range

Current project support:

- read history directly from `reports/` JSON snapshots
- optionally read a separate tag-stats snapshot file
- return `reasonSummary`, `historyCount`, and `scenarioHistoryCount` per candidate

## Natural-Language Resolution Flow

For keyword-driven tag resolution, use this flow:

1. extract the user phrase, for example `保健品品类`
2. retrieve likely tag candidates from the catalog
3. classify each candidate:
   - fixed enum tag
   - dynamic search tag
   - ambiguous or unsupported
4. present top candidates for confirmation
5. after confirmation:
   - if enum tag, map directly to known values
   - if search tag, call the tag’s `valueResolver.searchApi`
   - let the user confirm a returned option if needed
6. compile the selected value into the logic tree and later into the request payload

This means the tag catalog is not only metadata storage. It is the retrieval layer for natural-language-to-tag matching.

Without this layer, natural-language parsing would be too ambiguous and brittle.

## First Practical Milestone

The first milestone for this module is:

- create a reproducible capture session structure
- define the normalized tag schema
- record the request families that need to be intercepted
- provide a CLI entrypoint for future live capture
