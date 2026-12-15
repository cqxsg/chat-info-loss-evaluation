During the Chinese series-route review, the raw Unicode route worked: the Chinese series listing exported and opened correctly. The failure was the **individual Chinese series post URL when it arrived percent-encoded** — for example `/中文系列/中文文章/` worked, but the encoded form with the encoded series prefix 404’d. The export compiled; the problem was route coverage. The post route generated encoded variants for the post slug but not for the series prefix, so both segments needed variant handling. The fix kept raw values for the production export and added encoded variants only for Next’s development static-param checks.

The two reported failures were:

- **Unit test** — `getSeriesAutoPaths > returns false by default` in [urls.test.ts](tests/unit/urls.test.ts:10):
  - Expected: `false`
  - Received: `true`
  - This was a leaked `siteConfig.series.autoPaths` value from another test.

- **Integration test** — `Integration: Series > getAllSeries returns non-empty record with known slugs` in [series.test.ts](tests/integration/series.test.ts:9):
  - Expected: `Object.keys(series).length > 0`
  - Received: `0`
  - The next assertions would have expected `nextjs-deep-dive` and `digital-garden`. This was the `@/lib/markdown` test stub leaking into the integration suite.

Before changing either test, you asked me to check whether these were **test-isolation/shared-state failures** rather than real regressions — specifically stale `siteConfig`, `NODE_ENV`, or the markdown mock leaking across files — and to verify them in isolation first. They were pollution; the tests did not need their expected values weakened or changed. The fixes were resetting `siteConfig` around tests, restoring `NODE_ENV` exactly, and confining/restoring the markdown stub.
