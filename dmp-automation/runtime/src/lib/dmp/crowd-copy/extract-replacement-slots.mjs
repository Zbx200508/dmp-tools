function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function shouldIgnoreTag(tagRecord, selects = []) {
  const tagNames = [
    String(tagRecord?.tagName || ""),
    ...selects.map((item) => String(item?.tagName || "")),
  ];
  return tagNames.some((name) => name.includes("需求分层"));
}

function buildOptionGroupMap(tagRecord) {
  const groups = asArray(tagRecord?.resolverMeta?.optionGroups);
  return new Map(groups.map((group) => [String(group.optionGroupId), group]));
}

function buildSlot({
  slotKey,
  label,
  currentValue,
  currentValues = null,
  required = false,
  multiple = false,
  sourceTagId = null,
  sourceTagName = null,
  sourceOptionGroupId = null,
}) {
  return {
    slotKey,
    label,
    currentValue,
    currentValues,
    required,
    multiple,
    sourceTagId,
    sourceTagName,
    sourceOptionGroupId,
  };
}

function parseKeywordBehaviorSlots(group) {
  const selects = asArray(group?.selects);
  const byGroupId = new Map(selects.map((item) => [String(item.optionGroupId), item]));
  const category = byGroupId.get("334676");
  const keyword = byGroupId.get("330483");
  const behavior = byGroupId.get("330484");
  const period = byGroupId.get("330485");

  return [
    category
      ? buildSlot({
          slotKey: "category_name",
          label: "类目",
          currentValue: category.names || category.values || null,
          required: true,
          sourceTagId: category.tagId,
          sourceTagName: category.tagName,
          sourceOptionGroupId: category.optionGroupId,
        })
      : null,
    keyword
      ? buildSlot({
          slotKey: "keyword_list",
          label: "关键词",
          currentValue: keyword.names || keyword.values || null,
          required: true,
          multiple: true,
          sourceTagId: keyword.tagId,
          sourceTagName: keyword.tagName,
          sourceOptionGroupId: keyword.optionGroupId,
        })
      : null,
    behavior
      ? buildSlot({
          slotKey: "behavior",
          label: "行为",
          currentValue: behavior.names || behavior.values || null,
          sourceTagId: behavior.tagId,
          sourceTagName: behavior.tagName,
          sourceOptionGroupId: behavior.optionGroupId,
        })
      : null,
    period
      ? buildSlot({
          slotKey: "period",
          label: "周期",
          currentValue: period.names || period.values || null,
          sourceTagId: period.tagId,
          sourceTagName: period.tagName,
          sourceOptionGroupId: period.optionGroupId,
        })
      : null,
  ].filter(Boolean);
}

function parsePeerItemSlots(group) {
  const selects = asArray(group?.selects);
  const byGroupId = new Map(selects.map((item) => [String(item.optionGroupId), item]));
  const item = byGroupId.get("303279");
  const behavior = byGroupId.get("303280");
  const period = byGroupId.get("303281");

  return [
    item
      ? buildSlot({
          slotKey: "item_id",
          label: "宝贝ID",
          currentValue: item.names || item.values || null,
          required: true,
          sourceTagId: item.tagId,
          sourceTagName: item.tagName,
          sourceOptionGroupId: item.optionGroupId,
        })
      : null,
    behavior
      ? buildSlot({
          slotKey: "behavior",
          label: "行为",
          currentValue: behavior.names || behavior.values || null,
          sourceTagId: behavior.tagId,
          sourceTagName: behavior.tagName,
          sourceOptionGroupId: behavior.optionGroupId,
        })
      : null,
    period
      ? buildSlot({
          slotKey: "period",
          label: "周期",
          currentValue: period.names || period.values || null,
          sourceTagId: period.tagId,
          sourceTagName: period.tagName,
          sourceOptionGroupId: period.optionGroupId,
        })
      : null,
  ].filter(Boolean);
}

function parseCommonEnumGroup(group, tagRecord = null) {
  const selects = asArray(group?.selects);
  if (!selects.length) return [];
  const optionGroupMap = buildOptionGroupMap(tagRecord);
  const grouped = new Map();

  for (const item of selects) {
    const key = String(item.optionGroupId || "unknown");
    if (!grouped.has(key)) grouped.set(key, []);
    grouped.get(key).push(item);
  }

  return [...grouped.entries()].map(([optionGroupId, items]) => {
    const first = items[0];
    const optionGroup = optionGroupMap.get(String(optionGroupId));
    const label = optionGroup?.groupName && optionGroup.groupName !== "选择"
      ? `${first.tagName} / ${optionGroup.groupName}`
      : first.tagName || `标签${first.tagId}`;

    const fieldName = optionGroup?.fieldName || null;
    const slotKey = fieldName
      ? `tag_${first.tagId}_${fieldName}`
      : grouped.size > 1
        ? `tag_${first.tagId}_group_${optionGroupId}`
        : `tag_${first.tagId}_value`;

    return buildSlot({
      slotKey,
      label,
      currentValue: items.map((item) => item.names || item.values).filter(Boolean).join(", "),
      currentValues: items.map((item) => item.values || item.names).filter(Boolean).join(", "),
      multiple: items.length > 1 || grouped.size > 1,
      sourceTagId: first.tagId,
      sourceTagName: first.tagName,
      sourceOptionGroupId: first.optionGroupId,
    });
  });
}

export function extractReplacementSlotsFromCrowd(crowd, { catalogMap = null } = {}) {
  const groups = asArray(crowd?.logicSummary?.leafGroups);
  const slots = [];

  for (const group of groups) {
    const selects = asArray(group.selects);
    const tagId = String(selects[0]?.tagId || "");
    const tagRecord = catalogMap?.get?.(tagId) || null;
    if (shouldIgnoreTag(tagRecord, selects)) continue;

    if (tagId === "289122") {
      slots.push(...parseKeywordBehaviorSlots(group));
      continue;
    }

    if (tagId === "283736") {
      slots.push(...parsePeerItemSlots(group));
      continue;
    }

    slots.push(...parseCommonEnumGroup(group, tagRecord));
  }

  return slots;
}
