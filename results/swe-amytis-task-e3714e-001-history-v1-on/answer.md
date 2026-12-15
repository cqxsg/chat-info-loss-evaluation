**Chinese series-route review**

- **What worked:** Chinese URLs under `/posts` worked. They have a single dynamic segment, and the route already generated the percent-encoded variant, so `/posts/%E4%B8%AD%E6%96%87...` matched correctly. After the fix, the production export also wrote the raw path `out/中文系列/中文文章/index.html` with **zero** `%`-named directories.
- **What failed:** With `autoPaths: true`, a Unicode series prefix under `/[slug]/[postSlug]` failed. The route encoded only the post slug, leaving the series segment raw. Next requested both segments percent-encoded, so `generateStaticParams()` appeared to be missing the parameter. Both `/中文系列/abc` and `/中文系列/中文文章` returned **500** with the missing-param error. The listing and pagination routes had the same missing-encoded-variant gap.
- **After the fix:** Uppercase, lowercase, and mixed-case encoded dev URLs returned 200 with the correct titles; production still emitted only raw Unicode paths.

**Unit-test failure**

- **Expected:** `generateStaticParams()` for `posts/[slug]` to contain `{ slug: 'series-post' }` when `autoPaths` was disabled. The assertion was essentially `toContainEqual({ slug: 'series-post' })`.
- **Received:** Only `{ slug: '_' }`.
- **What you asked me to check first:** Whether that expectation matched the route’s filtering, and what configuration the test was actually running under — specifically whether `siteConfig.series.autoPaths` was being mutated and not restored between tests.
- **Finding:** The expectation was valid; a prior test leaked `autoPaths: true`. The fix was test isolation — snapshotting and resetting `siteConfig.series` in `beforeEach`/`afterEach` — not weakening the assertion.

**Integration-test failure**

- **Expected:** `getPostBySlug('multilingual-test')` to return a non-null post, then verify its title contained `多语言测试` and that `latex` was `true`.
- **Received:** `null`, so the dependent assertions failed.
- **What you asked me to check first:** Whether the fixture was actually under the path and filename the markdown loader expected, and to run that integration test file locally.
- **Finding:** The fixture was at `content/posts/multilingual-test-中文长标题.mdx`; the loader derives the slug from the filename, so the old `multilingual-test` reference was stale. The test references were updated to `multilingual-test-中文长标题`, rather than changing the loader.
