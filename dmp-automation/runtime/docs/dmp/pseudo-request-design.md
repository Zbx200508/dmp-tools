---
title: DMP Pseudo-Request Automation Design
---

# DMP Pseudo-Request Automation Design

## Goal

Build a batch automation tool for 达摩盘 custom crowd creation that prefers request replay over DOM clicking.

The tool should:

- read item records from Excel or CSV
- derive a stable crowd name from long product titles
- create 3 crowd packages per item by default:
  - `搜索`
  - `收藏加购`
  - `购买`
- support future complex audience logic such as nested `交集 / 并集 / 差集`
- verify the final result on the crowd list page for `missing` and `duplicate` names

## Non-goals

- no fake login
- no forged platform signature
- no bypass of CAPTCHA, SMS, or risk controls
- no assumption that a public DMP API exists

The design assumes a legitimate logged-in Chrome session owned by the user.

## Core Strategy

Use a logged-in browser context to discover and replay the real request chain behind crowd creation.

This is not a pure HTTP script detached from the browser. It is a browser-backed request automation model:

1. use Chrome login state legally
2. capture real network requests while one manual crowd creation is performed
3. classify the request chain
4. extract stable request templates and dynamic parameters
5. batch replay the creation flow with structured inputs
6. verify results from the list page

## Why This Over DOM-Only Automation

Compared with DOM-driven automation, pseudo-request execution is better when:

- batch size is large
- logic becomes deeply nested
- input variants grow
- repeatability matters more than visual debugging

Compared with pure raw HTTP replay, a browser-backed request model is safer because:

- cookies come from the real session
- CSRF or page token values can be read from the active page
- some runtime state can be refreshed before replay
- DOM can still be used as a fallback when a request path changes

## System Overview

```mermaid
flowchart LR
  A["Excel / CSV"] --> B["Input Parser"]
  B --> C["Job Builder"]
  C --> D["Request Executor"]
  D --> E["Result Store"]
  D --> F["Crowd List Verifier"]
  G["Chrome Logged-in Session"] --> H["Token / Cookie Provider"]
  H --> D
  I["Captured Request Catalog"] --> D
  J["Optional DOM Fallback"] --> D
```

## Runtime Model

### 1. Capture Phase

Perform one or more manual creations while collecting network events from the logged-in page.

Outputs:

- request sequence catalog
- request and response samples
- dynamic field inventory
- stable field inventory
- dependency map between requests

Capture targets:

- create-page bootstrap requests
- tag search requests
- crowd structure validation requests
- final crowd creation request
- post-create confirmation or list refresh requests

### 2. Template Extraction Phase

Convert captured traffic into replayable templates.

Each template should record:

- `name`
- `method`
- `url`
- required headers
- body shape
- placeholder fields
- token dependencies
- request ordering constraints
- response fields needed by downstream requests

### 3. Batch Execution Phase

For each item:

1. derive `short_name`
2. expand to 3 behavior jobs
3. build the request payload tree
4. fetch or refresh runtime tokens
5. replay the required request chain
6. persist success or failure status

### 4. Verification Phase

After all jobs are sent:

1. open crowd list page
2. compare expected names against actual visible names
3. classify results:
   - `success`
   - `missing`
   - `duplicate`
   - `create_failed`

## Required Components

### A. Session Provider

Responsibilities:

- attach to the user’s logged-in Chrome session
- expose current cookies indirectly through browser context requests
- read page tokens, CSRF values, or embedded runtime config
- detect login expiry

Implementation note:

- prefer Playwright or Chrome extension-backed browser control
- do not scrape password or session storage dumps directly unless absolutely necessary for the current page context

### B. Trace Collector

Responsibilities:

- subscribe to network requests and responses
- save matched traffic for selected pages and actions
- redact obviously sensitive fields before persistence when possible

Recommended capture metadata:

- request id
- timestamp
- url
- method
- headers subset
- post body
- response status
- response body preview

### C. Request Catalog

Stores the discovered request chain in a reusable format.

Suggested file layout:

```text
captures/
  create-one-sample/
    requests.ndjson
    responses.ndjson
catalog/
  create-crowd.json
  search-tag.json
  verify-list.json
```

### D. Input Parser

Responsibilities:

- load Excel or CSV
- normalize columns
- expand records into batch jobs

Preferred input columns:

- `item_id`
- `商品名称`

Accepted variants:

- `itemId`
- `商品名`
- `货品名称`
- `title`

### E. Name Builder

Responsibilities:

- shorten long product names automatically
- preserve `品牌名 + 核心产品名` when possible
- generate final crowd names

Default rule:

`{prefix}_{short_name}_{behavior_label}`

### F. Logic Builder

Builds the logical payload for simple and future complex crowd logic.

Use a logic tree instead of hardcoding only one tag block.

Suggested internal shape:

```json
{
  "operator": "AND",
  "children": [
    {
      "type": "tag",
      "tagName": "同行宝贝行为人群",
      "itemId": "527049104768",
      "behavior": ["搜索"],
      "period": "90"
    }
  ]
}
```

Future nested example:

```json
{
  "operator": "AND",
  "children": [
    {
      "type": "tag",
      "tagName": "同行宝贝行为人群",
      "itemId": "527049104768",
      "behavior": ["搜索"],
      "period": "90"
    },
    {
      "operator": "OR",
      "children": [
        { "type": "tag", "tagName": "第一方标签A" },
        { "type": "tag", "tagName": "第一方标签B" }
      ]
    }
  ]
}
```

This logic tree should later compile into either:

- request payload JSON
- or DOM fallback steps

### G. Request Executor

Responsibilities:

- resolve placeholders
- send requests in correct order
- read downstream ids from prior responses
- retry transient failures
- stop on risk-control or auth failures

Execution modes:

1. `request_only`
   Use when the chain is fully understood and stable.
2. `hybrid`
   Use request replay for core creation and DOM for setup or fallback.

### H. Result Store

Persist progress for resumability.

Suggested fields:

- job id
- item id
- behavior
- expected crowd name
- request status
- created crowd id
- verification status
- last error
- attempt count

### I. Final Verifier

Responsibilities:

- visit `https://dmp.taobao.com/index_new.html#!/crowds-new/list`
- search or scan the visible crowd list
- compare against expected names
- detect:
  - `missing`
  - `duplicate`

## Complex Crowd Logic Design

To support future complex圈数, do not model the workflow as “one page recipe”.

Model it as:

- `input records`
- `behavior presets`
- `logic tree`
- `compiler`
- `transport`

### Behavior Presets

Default presets:

```json
[
  { "name": "搜索", "behavior": ["搜索"] },
  { "name": "收藏加购", "behavior": ["收藏", "加购"] },
  { "name": "购买", "behavior": ["购买"] }
]
```

### Compiler

The compiler should map the abstract logic tree into the real request payload expected by DMP.

Compiler inputs:

- logic tree
- page bootstrap metadata
- tag ids discovered from search
- behavior code mapping
- period code mapping

Compiler outputs:

- final request body
- downstream dependency values

## Discovery Checklist For The Real Request Chain

When reverse-engineering one successful crowd creation, answer these questions:

1. Which request returns the tag or crowd-condition identifier?
2. Which request carries the actual `item_id`?
3. How are behaviors encoded?
4. How is `最近90天` encoded?
5. Is the logical tree represented as nested JSON, form fields, or opaque string?
6. Which headers are mandatory?
7. Is there a CSRF token?
8. Is there a request signature or nonce?
9. Which values change every request?
10. Which response contains the created crowd id?

## Failure Modes And Mitigations

### Login Expired

Symptom:

- redirected to login
- request returns auth error

Mitigation:

- stop batch
- mark remaining jobs as `blocked_auth`
- prompt for manual re-login

### Risk Control Or CAPTCHA

Symptom:

- challenge dialog
- request rejected with anti-bot code

Mitigation:

- stop replay
- optionally switch to DOM-assisted continuation after user resolves the challenge

### Request Template Drift

Symptom:

- previously successful payload now fails validation

Mitigation:

- recapture one manual flow
- diff new request against catalog
- version request templates

### Duplicate Names

Symptom:

- create request succeeds but list contains multiple same-name crowds

Mitigation:

- verifier reports duplicates
- optionally support strict unique naming mode

## Suggested Repository Layout

```text
docs/
  dmp-pseudo-request-design.md
examples/
  job.example.yaml
captures/
catalog/
src/
  capture/
  catalog/
  compiler/
  executor/
  parser/
  verify/
state/
reports/
```

## Recommended Build Order

### Phase 1

- parse Excel
- shorten names
- expand jobs
- write expected crowd-name list

### Phase 2

- capture one manual create flow
- identify create chain
- build first request catalog

### Phase 3

- replay one `搜索` request successfully
- verify it appears on list page

### Phase 4

- add `收藏加购` and `购买`
- add batch loop and resumability

### Phase 5

- add final missing and duplicate verification
- add report output

### Phase 6

- support nested logic tree for complex圈数

## Decision

For your use case, the target implementation should be:

- request-first
- browser-backed
- resumable
- verification-driven
- with DOM fallback only where request replay is not yet stable
