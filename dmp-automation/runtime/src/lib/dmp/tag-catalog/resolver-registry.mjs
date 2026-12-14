const DEFAULT_BEHAVIOR_OPTIONS = [
  { label: "搜索", value: "search" },
  { label: "收藏", value: "favor" },
  { label: "加购", value: "cart" },
  { label: "购买", value: "buy" },
];

const DEFAULT_PERIOD_OPTIONS = [
  { label: "近7天", value: "7" },
  { label: "近15天", value: "15" },
  { label: "近30天", value: "30" },
  { label: "近90天", value: "90" },
];

const KNOWN_TAG_RESOLVERS = {
  "213740": {
    aliases: [
      "店铺新老客",
      "店铺潜新老客",
      "访问新客",
      "兴趣新客",
      "首购老客",
      "复购老客",
      "店铺老客",
      "店铺新客",
      "拉新",
      "老客",
      "复购",
    ],
  },
  "224019": {
    aliases: [
      "店铺已购",
      "店铺已购人群",
      "店铺购买人群",
      "店铺成交人群",
      "店铺行为",
      "店铺行为人群",
      "已购买人群",
      "已购",
      "差已购",
      "排已购",
    ],
  },
  "264991": {
    aliases: [
      "优质拉新",
      "店铺拉新",
      "高潜拉新",
      "拉新人群",
    ],
  },
  "264995": {
    aliases: [
      "会员拉新",
      "潜在会员拉新",
    ],
  },
  "289122": {
    aliases: [
      "关键词",
      "关键词人群",
      "关键词行为",
      "关键词行为人群",
      "保健品品类",
      "品类关键词",
    ],
    valueResolver: {
      type: "search",
      resolverId: "keyword_behavior_v1",
      searchApi: "/api_2/tag/289122/option",
      queryParam: "optionName",
      resultLabelField: "optionName",
      resultValueField: "optionValue",
    },
    valueType: "text",
    periodOptions: [
      { label: "近15天", value: "15" },
      { label: "近30天", value: "30" },
      { label: "近90天", value: "90" },
      { label: "近180天", value: "180" },
    ],
    behaviorOptions: [
      { label: "搜索", value: "search" },
      { label: "互动（搜索+浏览）", value: "interactive" },
    ],
    supportsMultipleValues: true,
    resolverMeta: {
      captureSessionDir: "catalog/tags/dynamic-search-demo-2026-06-02",
      groups: {
        category: {
          optionGroupId: 334676,
          fieldName: "ignore",
          groupName: "选择类目",
          parentGroup: null,
          maxSelectValueCount: 1,
        },
        keyword: {
          optionGroupId: 330483,
          fieldName: "kw_ids",
          groupName: "选择关键词",
          parentGroup: "category",
          maxSelectValueCount: 50,
        },
        behavior: {
          optionGroupId: 330484,
          fieldName: "flag",
          groupName: "选择行为",
          parentGroup: null,
          maxSelectValueCount: 1,
        },
        period: {
          optionGroupId: 330485,
          fieldName: "period",
          groupName: "选择周期",
          parentGroup: null,
          maxSelectValueCount: 1,
        },
      },
    },
  },
  "283736": {
    aliases: [
      "同行",
      "同行宝贝",
      "同行宝贝行为",
      "同行宝贝行为人群",
      "竞品宝贝行为",
    ],
    valueResolver: {
      type: "item_bound",
      resolverId: "peer_item_behavior_v1",
    },
    valueType: "item-bound",
    periodOptions: DEFAULT_PERIOD_OPTIONS,
    behaviorOptions: [
      { label: "浏览", value: "1" },
      { label: "搜索", value: "5" },
      { label: "收藏", value: "2" },
      { label: "加购", value: "3" },
      { label: "购买", value: "4" },
    ],
    supportsMultipleValues: true,
    resolverMeta: {
      inputField: "item_id",
      inputLabel: "选择宝贝ID",
      requestStatus: "request_template_ready",
      groups: {
        itemInput: {
          optionGroupId: 303279,
          fieldName: "item_id",
          groupName: "选择宝贝",
        },
        behavior: {
          optionGroupId: 303280,
          fieldName: "behavior_type",
          groupName: "选择行为",
        },
        period: {
          optionGroupId: 303281,
          fieldName: "period",
          groupName: "选择时间周期",
        },
      },
    },
  },
  "291088": {
    aliases: [
      "同行店铺",
      "竞店",
      "同行店铺行为",
      "同行店铺行为人群",
    ],
    valueResolver: {
      type: "search",
      resolverId: "competitor_shop_behavior_v1",
      searchApi: "/api_2/tag/291088/option",
      queryParam: "optionName",
      resultLabelField: "optionName",
      resultValueField: "optionValue",
    },
    valueType: "text",
    periodOptions: [
      { label: "近90天", value: "90" },
    ],
    behaviorOptions: DEFAULT_BEHAVIOR_OPTIONS,
    resolverMeta: {
      objectType: "competitor_shop",
      objectField: "shop_id",
      objectLabel: "竞店",
      requestStatus: "resolver_pending",
    },
  },
  "223830": {
    aliases: [
      "宝贝行为",
      "店铺宝贝行为",
      "宝贝行为人群",
    ],
    valueResolver: {
      type: "item_bound",
      resolverId: "shop_item_behavior_v1",
    },
    valueType: "item-bound",
    behaviorOptions: DEFAULT_BEHAVIOR_OPTIONS,
    periodOptions: DEFAULT_PERIOD_OPTIONS,
    resolverMeta: {
      inputField: "item_id",
      inputLabel: "选择宝贝",
      objectType: "shop_item",
      requestStatus: "resolver_pending",
    },
  },
  "222087": {
    aliases: [
      "淘积木",
      "淘积木页面",
      "店铺淘积木",
      "店铺淘积木行为人群",
    ],
    valueResolver: {
      type: "search",
      resolverId: "shop_page_behavior_v1",
      searchApi: "/api_2/tag/222087/option",
      queryParam: "optionName",
      resultLabelField: "optionName",
      resultValueField: "optionValue",
    },
    valueType: "text",
    periodOptions: DEFAULT_PERIOD_OPTIONS,
    resolverMeta: {
      objectType: "shop_page",
      objectField: "pageid_pagename",
      objectLabel: "淘积木页面",
      requestStatus: "resolver_pending",
    },
  },
  "259421": {
    aliases: [
      "流量宝",
      "流量宝回流",
      "流量宝活动",
      "流量宝回流人群",
    ],
    valueResolver: {
      type: "search",
      resolverId: "promotion_retarget_v1",
      searchApi: "/api_2/tag/259421/option",
      queryParam: "optionName",
      resultLabelField: "optionName",
      resultValueField: "optionValue",
    },
    valueType: "text",
    resolverMeta: {
      objectType: "promotion",
      objectField: "promotion_id",
      objectLabel: "流量宝活动",
      requestStatus: "resolver_pending",
    },
  },
};

function dedupeOptions(options) {
  const seen = new Map();
  for (const option of options || []) {
    const key = `${option.label || ""}::${option.value || ""}`;
    if (!seen.has(key)) {
      seen.set(key, option);
    }
  }
  return [...seen.values()];
}

function extractPeriodsFromDescription(tagDescription) {
  const matches = [...String(tagDescription || "").matchAll(/(?:近|最近)?\s*(\d+)\s*天/g)];
  const values = [...new Set(matches.map((match) => match[1]))];
  return values.map((value) => ({
    label: `近${value}天`,
    value,
  }));
}

function inferResolverFromRaw(record) {
  const garudaField = String(record.raw?.garudaField || "").toLowerCase();
  if (garudaField === "item_id") {
    return {
      valueResolver: {
        type: "item_bound",
      },
      valueType: "item-bound",
      supportsMultipleValues: true,
      resolverMeta: {
        inputField: "item_id",
        requestStatus: "capture_needed",
      },
    };
  }

  if (String(record.raw?.tagType || "").toUpperCase().includes("MULTIPLE")) {
    return {
      supportsMultipleValues: true,
    };
  }

  return {};
}

export function enrichKnownTagRecord(record) {
  const known = KNOWN_TAG_RESOLVERS[record.tagId] || {};
  const inferred = inferResolverFromRaw(record);
  const periodOptions = dedupeOptions([
    ...(record.periodOptions || []),
    ...extractPeriodsFromDescription(record.tagDescription || record.raw?.tagDesc || ""),
    ...(inferred.periodOptions || []),
    ...(known.periodOptions || []),
  ]);
  const behaviorOptions = dedupeOptions([
    ...(record.behaviorOptions || []),
    ...(inferred.behaviorOptions || []),
    ...(known.behaviorOptions || []),
  ]);

  return {
    ...record,
    ...inferred,
    ...known,
    aliases: [...new Set([...(record.aliases || []), ...(known.aliases || [])])],
    valueResolver: {
      ...(record.valueResolver || {}),
      ...(inferred.valueResolver || {}),
      ...(known.valueResolver || {}),
    },
    valueType: known.valueType || inferred.valueType || record.valueType,
    periodOptions,
    behaviorOptions,
    supportsMultipleValues:
      known.supportsMultipleValues ??
      inferred.supportsMultipleValues ??
      record.supportsMultipleValues,
    resolverMeta: {
      ...(record.resolverMeta || {}),
      ...(inferred.resolverMeta || {}),
      ...(known.resolverMeta || {}),
      groups: {
        ...(record.resolverMeta?.groups || {}),
        ...(inferred.resolverMeta?.groups || {}),
        ...(known.resolverMeta?.groups || {}),
      },
    },
  };
}

export function getKnownResolverByTagId(tagId) {
  return KNOWN_TAG_RESOLVERS[String(tagId || "")] || null;
}
