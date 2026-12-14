---
title: Peer Item Behavior Capture Checklist
---

# Goal

Complete one dedicated capture session for `同行宝贝行为人群` so the current draft compiler can be upgraded into a real request replay template.

# Current State

Already known from catalog normalization:

- tag id: `283736`
- tag name: `同行宝贝行为人群`
- input style: `item_id`
- expected behavior options:
  - `搜索`
  - `收藏`
  - `加购`
  - `购买`
- expected period options:
  - `7`
  - `15`
  - `30`
  - `90`

Already implemented in project:

- tag identification
- natural-language candidate resolution
- job-level logic tree compilation
- request preview with unresolved placeholders

Still missing:

- exact request endpoint for item-bound coverage calculation
- exact field names / `optionGroupId` for:
  - item id input
  - behavior selection
  - period selection
- final create-crowd request chain after validation

# Minimal Demo To Capture

Use exactly one simple example:

1. open create page
2. search `同行`
3. choose `同行宝贝行为人群`
4. enter one item id:
   - `649453522241`
5. choose behavior:
   - `搜索`
6. choose period:
   - `最近90天`
7. trigger the audience coverage / estimate request
8. if possible, continue through:
   - create crowd
   - save
   - success confirmation

# What We Need To See In Traffic

At minimum, one successful sample of:

1. tag detail request for tag `283736`
2. any follow-up request that returns option metadata for the tag
3. the request sent immediately after item id + behavior + period are fully selected
4. the final create-crowd request

# Expected Output After This Capture

Once this one session is captured, the project can be upgraded from:

- `compiled draft with placeholders`

to:

- `real coverage payload compiler`
- `real create request template`
- `batch replay for 同行宝贝行为人群`
