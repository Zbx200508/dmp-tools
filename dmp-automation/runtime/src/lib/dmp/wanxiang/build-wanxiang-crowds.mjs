import { compileDmpSelectTagOptionSet, createTagLogicNode } from "../audience/compile-dmp-logic-tree.mjs";
import { executeCompiledCrowdRows } from "../execution/execute-compiled-crowd.mjs";
import { withDmpBrowserSession } from "../execution/dmp-browser-session.mjs";

const TAG_ID = "261680";
const TAG_NAME = "万相台无界版回流再营销";

const SCENE_MAP = {
  "435": { label: "全站推广", sub: { "436": { label: "货品全站推广" } } },
  "371": { label: "关键词推广", sub: { "371": { label: "关键词推广" } } },
  "372": { label: "人群推广", sub: { "372": { label: "人群推广" } } },
  "379": { label: "内容营销", sub: { "400": { label: "短直联动" }, "386": { label: "超级直播" }, "387": { label: "超级短视频" } } },
};

const BEHAVIOR_MAP = {
  "1": { label: "曝光", optionGroupId: "241027" },
  "2": { label: "点击", optionGroupId: "241027" },
  "3": { label: "收藏", optionGroupId: "241027" },
  "4": { label: "加购", optionGroupId: "241027" },
  "5": { label: "购买", optionGroupId: "241027" },
  "6": { label: "观看", optionGroupId: "241027" },
  "7": { label: "旺咨", optionGroupId: "241027" },
  "8": { label: "留资", optionGroupId: "241027" },
};

function buildDefaultValidDate() {
  const target = new Date();
  target.setDate(target.getDate() + 29);
  return target.toISOString().slice(0, 10);
}

function buildSelectTagOptionSet({ sceneValue, subSceneValue, behaviorValue, planId, periodDays, freqMode, shopValue }) {
  const selects = [
    // 广告主 - 必须用实际 SHOP 值
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241023", values: shopValue || "", names: "当前店铺", adapterType: null },
    // 一级场景
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241024", values: sceneValue, names: SCENE_MAP[sceneValue]?.label || sceneValue, adapterType: null },
    // 二级场景
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241025", values: subSceneValue, names: SCENE_MAP[sceneValue]?.sub?.[subSceneValue]?.label || subSceneValue, adapterType: null },
    // 计划选择 - 自定义计划=2，传入从万相查到的计划ID
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241831", values: "2", names: "自定义计划", adapterType: null },
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241026", values: String(planId || ""), names: `计划${planId || ""}`, adapterType: null },
    // 用户行为
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241027", values: behaviorValue, names: BEHAVIOR_MAP[behaviorValue]?.label || behaviorValue, adapterType: null },
    // 时间类型 - 固定最近N天
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241036", values: "1", names: "最近N天", adapterType: null },
    // 最近天数 - DATE_DYNAMIC 平台实际传纯数字（如 "7"），不是 "1~7"
    { tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: "241037", values: String(Math.max(1, Math.min(90, Number(periodDays) || 15))), names: String(Math.max(1, Math.min(90, Number(periodDays) || 15))), adapterType: null },
  ];

  // 频次：一次=下界1无上限（至少1次），无穷次=不填字段
  if (freqMode === "once") {
    const freqBehaviorMap = {
      exposure: { groupId: "241028", behValue: "1" },
      click: { groupId: "241029", behValue: "2" },
      collect: { groupId: "241030", behValue: "3" },
      cart: { groupId: "241031", behValue: "4" },
      purchase: { groupId: "241032", behValue: "5" },
      watch: { groupId: "241033", behValue: "6" },
      consult: { groupId: "241034", behValue: "7" },
      retain: { groupId: "278692", behValue: "8" },
    };
    for (const [key, info] of Object.entries(freqBehaviorMap)) {
      if (info.behValue !== behaviorValue) continue;
      selects.push({
        tagId: TAG_ID, tagName: TAG_NAME, optionGroupId: info.groupId, values: "1~100", names: "≥1次", adapterType: null,
      });
    }
  }

  return selects;
}

function buildCreateRequestBody({ crowdName, selectTagOptionSet }) {
  return {
    crowdNew: 1,
    crowdName: crowdName || "UNRESOLVED_CROWD_NAME",
    groupId: "0",
    validDate: buildDefaultValidDate(),
    extra: {
      solidate: "0", APPLICATION_SCENE: "0", DMP_PLUS: 1,
      combineRecommendIds: "", relateRecommendIds: "",
      autoExtendDate: "true", lbsStorageData: "{}", DMP_CROWD_NEW_UE: "1",
    },
    selectTagOptionSet,
    lookalikeAlgoType: 0,
    businessType: 1,
    isIter: "0",
    iterTarget: "1",
    deliverAppIdLst: [74, -1],
    lookalikeTargetCoverage: "",
    pageDuration: "UNRESOLVED_PAGE_DURATION_MS",
  };
}

/**
 * 穷举场景×行为组合，批量建包。
 *
 * @param sceneValues   - 一级场景值数组，如 ["435", "371"]
 * @param behaviorValues - 行为值数组，如 ["3", "4", "5"]
 * @param planId        - 万相计划ID
 * @param periodDays    - 周期天数，如 "90"
 * @param freqs         - 频次对象 { exposure: "3", click: "5", ... }
 * @param cdpUrl        - Chrome CDP 地址
 * @param onProgress    - 进度回调 ({ completed, total, crowdName, status, error? })
 * @returns { createdCount, failedCount, skippedCount, results }
 */
export async function buildWanxiangCrowds({
  sceneValues = ["435"],
  behaviorValues = ["5"],
  planId,
  periodDays = "90",
  freqMode = "once",
  shopValue = "",
  cdpUrl,
  onProgress = null,
}) {
  const executableRows = [];

  for (const sceneVal of sceneValues) {
    const scene = SCENE_MAP[sceneVal];
    if (!scene?.sub) continue;

    for (const [subVal, sub] of Object.entries(scene.sub)) {
      for (const behVal of behaviorValues) {
        const beh = BEHAVIOR_MAP[behVal];
        if (!beh) continue;

        const sceneName = scene.label;
        const subName = sub.label;
        const behName = beh.label;

        const crowdName = [
          `wx_${planId || "plan"}`,
          sceneName,
          subName,
          behName,
          `p${periodDays}`,
          Date.now().toString().slice(-6),
        ].join("_");

        const selects = buildSelectTagOptionSet({
          sceneValue: sceneVal, subSceneValue: subVal,
          behaviorValue: behVal, planId, periodDays, freqMode, shopValue,
        });

        const logicTree = {
          operator: "AND",
          children: [createTagLogicNode({ tagId: TAG_ID, tagName: TAG_NAME, selects })],
        };

        const compiled = compileDmpSelectTagOptionSet(logicTree);

        executableRows.push({
          rowNumber: executableRows.length + 1,
          crowdName,
          coverageRequestBody: { selectTagOptionSet: compiled },
          createRequestBody: buildCreateRequestBody({ crowdName, selectTagOptionSet: compiled }),
          appliedChanges: [],
          _scene: `${sceneName}-${subName}`,
          _behavior: behName,
        });
      }
    }
  }

  const total = executableRows.length;
  if (total === 0) return { createdCount: 0, failedCount: 0, skippedCount: 0, results: [] };

  if (onProgress) {
    onProgress({ completed: 0, total, crowdName: "", status: "started" });
  }

  const result = await executeCompiledCrowdRows({
    executableRows,
    blockedRows: [],
    cdpUrl,
    sourceUrl: "https://dmp.taobao.com/index_new.html#!/crowds-new/create",
    verifyAfterCreate: true,
    skipExisting: true,
  });

  if (onProgress) {
    onProgress({
      completed: result.createdCount + result.failedCount,
      total,
      crowdName: "",
      status: "completed",
    });
  }

  // Map results back to scene/behavior for reporting
  const enrichedResults = (result.results || []).map((r) => {
    const source = executableRows.find(e => e.crowdName === r.crowdName);
    return { ...r, scene: source?._scene || "", behavior: source?._behavior || "" };
  });

  const skippedZero = [];
  const realFailed = [];
  for (const r of (result.failedResults || [])) {
    const source = executableRows.find(e => e.crowdName === r.crowdName);
    const enriched = { ...r, scene: source?._scene || "", behavior: source?._behavior || "" };
    if (String(r.error || "").includes("覆盖人数为0")) {
      skippedZero.push(enriched);
    } else {
      realFailed.push(enriched);
    }
  }

  return {
    createdCount: result.createdCount || 0,
    failedCount: realFailed.length,
    skippedCount: (result.skippedExistingRows || []).length + skippedZero.length,
    total,
    results: enrichedResults,
    failedCrowds: realFailed,
    skippedZeroCrowds: skippedZero,
    skippedExistingRows: result.skippedExistingRows || [],
  };
}
