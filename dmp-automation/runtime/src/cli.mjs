#!/usr/bin/env node

import { runDoctor } from "./commands/dmp/doctor.mjs";
import { runCaptureTags } from "./commands/dmp/capture-tags.mjs";
import { runHydrateTagDetails } from "./commands/dmp/hydrate-tag-details.mjs";
import { runNormalizeTags } from "./commands/dmp/normalize-tags.mjs";
import { runPlan } from "./commands/dmp/plan.mjs";
import { runRequestFirst } from "./commands/dmp/run.mjs";
import { runSuggestTags } from "./commands/dmp/suggest-tags.mjs";
import { runResolveQuery } from "./commands/dmp/resolve-query.mjs";
import { runReadCrowd } from "./commands/dmp/read-crowd.mjs";
import { runTagAnalysis } from "./commands/dmp/tag-analysis.mjs";
import { runTagAnalysisReport } from "./commands/dmp/tag-analysis-report.mjs";
import { runCompetitiveWorkflow } from "./commands/dmp/competitive.mjs";
import { runCompetitiveReport } from "./commands/dmp/competitive-report.mjs";
import { runLarkBot } from "./commands/feishu/lark-bot.mjs";

function parseArgs(argv) {
  const [command = "help", ...rest] = argv;
  const options = {};

  for (let i = 0; i < rest.length; i += 1) {
    const token = rest[i];
    if (!token.startsWith("--")) continue;
    const key = token.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      options[key] = true;
      continue;
    }
    options[key] = next;
    i += 1;
  }

  return { command, options };
}

function printUsage() {
  console.log(`Usage:
  node src/cli.mjs doctor
  node src/cli.mjs capture-tags --output-dir catalog/tags/latest --dry-run
  node src/cli.mjs capture-tags --output-dir catalog/tags/latest --cdp-url http://127.0.0.1:9222 --duration-ms 60000 --reload-page
  node src/cli.mjs normalize-tags --session-dir catalog/tags/latest
  node src/cli.mjs hydrate-tag-details --catalog-file catalog/tags/live-2026-06-02/normalized-tags.json --output-file catalog/tags/live-2026-06-02/hydrated-tags.json --cdp-url http://127.0.0.1:9222 --tag-names 用户年龄,用户性别,消费能力等级
  node src/cli.mjs suggest-tags --catalog-file catalog/tags/live-2026-06-02/hydrated-all-tags.json --query 保健品品类
  node src/cli.mjs resolve-query --catalog-file catalog/tags/live-2026-06-02/hydrated-all-tags.json --query 保健品品类里的维生素和辅酶关键词，近90天搜索
  node src/cli.mjs read-crowd --crowd-id 52383614 --cdp-url http://127.0.0.1:9222 --catalog-file catalog/tags/live-2026-06-02/hydrated-all-tags.json --report-file reports/crowd-52383614.json
  node src/cli.mjs plan --config examples/dmp/job.example.json
  node src/cli.mjs run --config examples/dmp/job.example.json --dry-run
  node src/cli.mjs run --config examples/dmp/job.example.json --cdp-url http://127.0.0.1:9222 --max-jobs 1
  node src/cli.mjs tag-analysis --config examples/dmp/tag-analysis.example.json --dry-run
  node src/cli.mjs tag-analysis --config examples/dmp/tag-analysis.example.json --cdp-url http://127.0.0.1:9222
  node src/cli.mjs tag-analysis-report --input reports/tag-analysis/latest.json --output reports/tag-analysis/latest.xlsx
  node src/cli.mjs competitive --config examples/dmp/competitive.example.json --dry-run
  node src/cli.mjs competitive --config examples/dmp/competitive.example.json --cdp-url http://127.0.0.1:9222
  node src/cli.mjs competitive-report --input reports/competitive/example.json --output reports/competitive/example.xlsx
  node src/cli.mjs lark-bot --config examples/feishu/bot.config.example.json --preview-message "同行宝贝 搜索 90天"
  node src/cli.mjs lark-bot --config examples/feishu/bot.config.example.json --print-channel-env
`);
}

async function main() {
  const { command, options } = parseArgs(process.argv.slice(2));

  if (command === "doctor") {
    await runDoctor();
    return;
  }

  if (command === "plan") {
    await runPlan(options);
    return;
  }

  if (command === "capture-tags") {
    await runCaptureTags(options);
    return;
  }

  if (command === "run") {
    await runRequestFirst(options);
    return;
  }

  if (command === "normalize-tags") {
    await runNormalizeTags(options);
    return;
  }

  if (command === "hydrate-tag-details") {
    await runHydrateTagDetails(options);
    return;
  }

  if (command === "suggest-tags") {
    await runSuggestTags(options);
    return;
  }

  if (command === "resolve-query") {
    await runResolveQuery(options);
    return;
  }

  if (command === "read-crowd") {
    await runReadCrowd(options);
    return;
  }

  if (command === "tag-analysis") {
    await runTagAnalysis(options);
    return;
  }

  if (command === "tag-analysis-report") {
    await runTagAnalysisReport(options);
    return;
  }

  if (command === "competitive") {
    await runCompetitiveWorkflow(options);
    return;
  }

  if (command === "competitive-report") {
    await runCompetitiveReport(options);
    return;
  }

  if (command === "lark-bot") {
    await runLarkBot(options);
    return;
  }

  printUsage();
  process.exitCode = 1;
}

main().catch((error) => {
  console.error(error instanceof Error ? error.stack || error.message : String(error));
  process.exitCode = 1;
});
