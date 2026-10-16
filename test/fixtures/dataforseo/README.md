# DataForSEO answer shapes (recorded for tests)

Written on 16 Oct 2026 from DataForSEO's public v3 documentation (SERP API:
Google Organic, Bing Organic and Google Maps, standard queue `task_post` and
`task_get/advanced`) and the shape of its sandbox answers
(https://sandbox.dataforseo.com answers with the same structure and sample
data). No account existed when these were written, so no live call was made.
The domains in them are made up (`*.test`, `*.example`).

- `task_post_created.json` - a task accepted (task status 20100).
- `task_post_refused.json` - the request taken, the task refused (40501 Invalid Field).
- `task_get_in_queue.json` - asked too early (40602 Task In Queue).
- `task_get_google_organic.json` - a finished Google organic check, top 30,
  with an AI overview, a local pack, people also ask and a featured snippet.
- `task_get_bing_organic.json` - a finished Bing organic check, top 10, the
  site not in it.
- `task_get_google_maps.json` - a finished Google Maps check (the local map).
- `task_get_no_results.json` - a finished check with no results (40102).
- `auth_failed.json` - the answer to a wrong login (HTTP 401, 40100).

arion-func keeps a byte-identical copy of this folder
(test/fixtures/dataforseo); its test/seo-feed-copies.test.mjs compares them.
