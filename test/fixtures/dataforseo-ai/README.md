Recorded DataForSEO answer SHAPES for the AI answer runner's tests
(lib/seoAi/*). Written by hand from the provider's public documentation
(docs.dataforseo.com, read 16 Oct 2026):
  - /v3/serp/google/organic/task_post and task_get/advanced (the ai_overview
    element: type, rank_group, rank_absolute, page, position, xpath,
    asynchronous_ai_overview, markdown, items[ai_overview_element: type,
    position, title, text, markdown, links, images, references], references
    [ai_overview_reference: type, source, domain, url, title, text]; the
    request field load_async_ai_overview, $0.002 extra, refunded when absent);
  - /v3/serp/google/ai_mode/task_post and task_get/advanced (one ai_overview
    element of the same shape);
  - /v3/ai_optimization/{chat_gpt|gemini|claude}/llm_responses/live (result:
    model_name, input_tokens, output_tokens, web_search, money_spent,
    datetime, items[message: sections[text, annotations[title, url,
    start_index, end_index, text; Gemini adds direct_url]]], fan_out_queries;
    the task's cost is the task fee plus money_spent).
The businesses and addresses are invented (example-style names); no real
business is named. No file here came from a live call.
