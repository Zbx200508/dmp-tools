import { buildPeerItemBehaviorDraft } from "../tag-catalog/resolvers/peer-item-behavior.mjs";
import { buildShopItemBehaviorDraft } from "../tag-catalog/resolvers/shop-item-behavior.mjs";
import { buildCategoryBehaviorDraft } from "../tag-catalog/resolvers/category-behavior.mjs";

function toPeriodValue(period) {
  const match = String(period || "").match(/(\d+)/);
  return match?.[1] || String(period || "");
}

export function buildAudienceLogicForJob({ tagRecord, job, config }) {
  if (!tagRecord || !job) return null;

  if (tagRecord.valueResolver?.resolverId === "peer_item_behavior_v1") {
    return buildPeerItemBehaviorDraft({
      tagRecord,
      itemIds: [job.itemId],
      behaviors: job.behaviors,
      period: job.period,
      crowdName: job.crowdName,
    });
  }

  if (tagRecord.tagId === "224472") {
    const query = [job.audienceQuery || "", job.period || ""].join(" ");
    return buildCategoryBehaviorDraft(query, tagRecord, {
      crowdName: job.crowdName,
    });
  }

  if (tagRecord.valueResolver?.resolverId === "shop_item_behavior_v1") {
    return buildShopItemBehaviorDraft({
      tagRecord,
      itemIds: [job.itemId],
      behaviors: job.behaviors,
      period: job.period,
      crowdName: job.crowdName,
    });
  }

  return {
    status: "unsupported_for_job_compilation",
    candidateTag: {
      tagId: tagRecord.tagId,
      tagName: tagRecord.tagName,
    },
    logicTree: {
      operator: "AND",
      children: [
        {
          type: "tag",
          tagId: tagRecord.tagId,
          tagName: tagRecord.tagName,
          period: toPeriodValue(job.period),
        },
      ],
    },
    note: "Job-level compiler is not implemented for this tag yet.",
  };
}
