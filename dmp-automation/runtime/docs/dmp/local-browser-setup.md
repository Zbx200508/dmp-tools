# Local Browser Setup

## Goal

Prepare a dedicated Chrome profile for this project that:

- keeps a stable 达摩盘 login session
- exposes a CDP endpoint for capture and automation
- stays isolated from your daily Chrome profile

## Files

- launcher: [scripts/start-debug-chrome.sh](/Users/liuyi/Documents/自动化圈包-DMP/scripts/start-debug-chrome.sh)
- CDP check: [scripts/check-cdp.sh](/Users/liuyi/Documents/自动化圈包-DMP/scripts/check-cdp.sh)

## Default paths

- Chrome profile: `/Users/liuyi/Documents/自动化圈包-DMP/.chrome-profile`
- CDP address: `http://127.0.0.1:9222`

## First-time setup

1. Start the dedicated Chrome:

```bash
./scripts/start-debug-chrome.sh
```

2. In that Chrome window, manually log in to 达摩盘.

3. Verify the CDP endpoint:

```bash
./scripts/check-cdp.sh
```

If successful, the endpoint should return browser version JSON.

## After setup

Once the dedicated profile has been logged in, future runs should reuse:

- the same profile directory
- the same CDP port

You can then run:

```bash
node ./src/cli.mjs capture-tags \
  --output-dir catalog/tags/latest \
  --cdp-url http://127.0.0.1:9222 \
  --duration-ms 60000
```

## Batch execution

After the Chrome profile is logged in and the DMP create page is already available in that browser session, you can execute the current request-first batch flow.

Preview only:

```bash
node ./src/cli.mjs run \
  --config ./examples/dmp/job.local.demo.json \
  --dry-run
```

Create only the first job for validation:

```bash
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy \
  node ./src/cli.mjs run \
  --config ./examples/dmp/job.local.demo.json \
  --cdp-url http://127.0.0.1:9222 \
  --max-jobs 1
```

Run the whole batch:

```bash
env -u http_proxy -u https_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY -u all_proxy \
  node ./src/cli.mjs run \
  --config ./examples/dmp/job.local.demo.json \
  --cdp-url http://127.0.0.1:9222
```

Current execution support:

- real request replay for `同行宝贝行为人群`
- automatic crowd creation verification against the crowd list page
- optional small-batch validation through `--max-jobs`

## Environment overrides

Optional environment variables:

- `DMP_CHROME_BIN`
- `DMP_CDP_PORT`

Example:

```bash
DMP_CDP_PORT=9333 ./scripts/start-debug-chrome.sh
```
