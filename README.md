# Accessibility Regression Monitor: WCAG 2.2, EAA & ADA

**Find the accessibility barriers on your whole website, fix the ones that matter first, and get told the moment a deploy breaks something.**

[![Run on Apify](https://img.shields.io/badge/Run%20on-Apify-97d700?style=for-the-badge)](https://apify.com/b.bouhacina/accessibility-regression-monitor?fpr=i6ouv)

Over a billion people live with a disability. When a site has images without descriptions, forms without labels or text too faint to read, many of them can't buy, book, apply or sign up. In the EU, the **European Accessibility Act** has applied to many online businesses since June 2025, and in the US accessibility lawsuits under the ADA are common.

Most accessibility scanners hand you a list of 2,000 violations and leave you there. This one tells you **what to fix first, which fixes repair every page at once, and what changed since last week.**

![Example report](https://raw.githubusercontent.com/Weapower/accessibility-regression-monitor/main/docs/report-example.png)

## What makes it different

| | Typical axe-core scanner | Accessibility Regression Monitor |
|---|---|---|
| Crawls the whole site | Some | ✅ follows links on your hostname |
| One broken header on 500 pages | 500 issues | **1 site-wide issue, fix once** |
| Compares with the last run | ❌ | ✅ new issues, fixed issues, score change |
| Report you can send to a client | ❌ JSON/CSV only | ✅ clean HTML report, white-label option |
| Explains who is affected | ❌ | ✅ "blocks blind people using screen readers" |
| CI / deployment gate | Rare | ✅ fail on new critical issues or low score |
| Open source | Rarely | ✅ MIT |

## How to use it

1. Open the Actor on [Apify](https://apify.com/b.bouhacina/accessibility-regression-monitor?fpr=i6ouv) and click **Try for free**.
2. Enter your homepage URL and how many pages to audit.
3. Click **Start**. A 25-page audit usually takes a minute or two.
4. Open the **REPORT** record in the run's storage (the link is also in the run log and in `SUMMARY.reportUrl`).

### Turn it into a monitor

Click **Schedule** in Apify and run it weekly (or after each deploy). Every run with the same **Monitor ID** is compared with the previous one, so the report shows:

- 🔴 **New issues**: something your team shipped since the last run
- 🟢 **Fixed issues**: progress you can show your boss or client
- 📈 **Score change** for the whole site

Connect the run to Slack, email or any of Apify's integrations to get the summary automatically.

### Use it as a CI check

Set **Fail the run when…** to `New critical issues appear` (or set a **Minimum site score**). The run then ends as *Failed* when a deploy introduces new critical problems. A failed run doesn't move the baseline, so the check keeps failing until the issue is actually fixed.

```yaml
# .github/workflows/accessibility.yml
name: Accessibility check
on:
  deployment_status:
jobs:
  a11y:
    if: github.event.deployment_status.state == 'success'
    runs-on: ubuntu-latest
    steps:
      - name: Run Accessibility Regression Monitor
        env:
          APIFY_TOKEN: ${{ secrets.APIFY_TOKEN }}
          SITE_URL: ${{ github.event.deployment_status.environment_url }}
        run: |
          RUN=$(curl -sf -X POST "https://api.apify.com/v2/acts/b.bouhacina~accessibility-regression-monitor/runs?token=$APIFY_TOKEN" \
            -H 'Content-Type: application/json' \
            -d "{\"startUrls\":[{\"url\":\"$SITE_URL\"}],\"maxPages\":30,\"monitorId\":\"production\",\"failOn\":\"new-critical\"}")
          RUN_ID=$(echo "$RUN" | jq -r .data.id)
          while true; do
            STATUS=$(curl -sf "https://api.apify.com/v2/actor-runs/$RUN_ID?token=$APIFY_TOKEN" | jq -r .data.status)
            case "$STATUS" in READY|RUNNING) sleep 15 ;; *) break ;; esac
          done
          echo "Run finished with status $STATUS"
          echo "Report: https://api.apify.com/v2/actor-runs/$RUN_ID/key-value-store/records/REPORT"
          [ "$STATUS" = "SUCCEEDED" ]
```

## Input

| Field | Default | What it does |
|---|---|---|
| `startUrls` | (required) | Where to start crawling. Links on the same site are followed (www and non-www count as one site). |
| `maxPages` | 25 | Pages to audit per run. |
| `standard` | `wcag22aa` | `wcag22aa`, `wcag21aa` (EAA / EN 301 549), `wcag2aa` (ADA / Section 508), `wcag2a`. |
| `includeBestPractices` | false | Also run axe-core best-practice rules. |
| `monitorId` | hostname | Runs with the same ID are compared with each other. |
| `failOn` | `none` | `new-critical`, `new-serious`, `any-critical`. |
| `minScore` | 0 | Fail if the site score is below this (0 = off). |
| `includeGlobs` / `excludeGlobs` | | Limit the crawl, e.g. `https://example.com/shop/**`. |
| `maxConcurrency` | 5 | Parallel pages. Lower it for small servers. |
| `showPoweredBy` | true | Turn off for white-label client reports. |

## Output

- **Dataset**: one row per page with its score, grade, issue counts and violations.
- **`REPORT`**: the HTML report shown above.
- **`ISSUES`**: every distinct issue, grouped across pages, with WCAG criteria, who is affected, how to fix it, example HTML and the pages it appears on.
- **`SUMMARY`**: site score, score change, new and fixed issues, and the CI gate result. Handy for webhooks and dashboards.

Example `SUMMARY`:

```json
{
  "siteScore": 69,
  "scoreChange": 5,
  "pagesAudited": 3,
  "distinctIssues": 4,
  "siteWideIssues": 1,
  "newIssues": [{ "ruleId": "image-alt", "impact": "critical", "selector": "img[src$=\"hero.jpg\"]" }],
  "fixedIssues": [{ "ruleId": "label", "impact": "critical", "selector": "input" }],
  "gate": { "failOn": "new-critical", "failed": true, "reason": "1 new critical issue(s) since the last run" }
}
```

## Use it from Claude, ChatGPT or Cursor (MCP)

You can run this Actor straight from your AI assistant through the official [Apify MCP server](https://mcp.apify.com/). The assistant starts the run, waits for it and reads the results for you.

1. No Apify account yet? [Create one for free](https://apify.com/?fpr=i6ouv) first.
2. Add this MCP server URL to your assistant (Claude: *Customize → Connectors → Add custom connector*; ChatGPT, Cursor and others: see the [setup page](https://mcp.apify.com/?tools=actors,docs,b.bouhacina/accessibility-regression-monitor)):

   ```text
   https://mcp.apify.com/?tools=actors,docs,b.bouhacina/accessibility-regression-monitor
   ```

3. Sign in with your Apify account when asked, then just ask, for example:

- *"Audit https://example.com for WCAG 2.2 AA and list the fixes that repair every page at once"*
- *"Check my client's shop https://shop.example.com (50 pages) and summarise the critical and serious issues"*

Runs use your own Apify account and are billed like any other run of this Actor.

## Output format (for developers and AI agents)

Every dataset item is one audited page:

```json
{
  "url": "https://www.w3.org/WAI/demos/bad/before/survey.html",
  "title": "Welcome to CityLights! [Inaccessible Survey Page]",
  "score": 30,
  "grade": "F",
  "counts": { "critical": 3, "serious": 2, "moderate": 2, "minor": 0 },
  "violations": [
    { "ruleId": "label", "impact": "critical", "help": "Form elements must have labels", "helpUrl": "https://dequeuniversity.com/rules/axe/4.14/label", "wcag": ["4.1.2"], "elements": 11 }
  ],
  "auditedAt": "2026-12-17T19:22:41.000Z"
}
```

- `counts` = number of failing rules on the page by severity; `violations[].elements` = failing elements for that rule.
- **`ISSUES`** (key-value store) = every distinct issue across the site, sorted by `priority`: `{ id, ruleId, impact, help, description, helpUrl, wcag, whoIsAffected, selector, fixSummary, exampleHtml, pages, pageCount, elementCount, siteWide, priority }`. The `id` stays the same between runs, so you can track an issue over time.
- **`SUMMARY`** = one object for dashboards and CI: `siteScore`, `scoreChange`, `issuesByImpact`, `newIssues`, `fixedIssues` and `gate: { failed, reason }`.
- When the CI gate fails, the run ends with status **FAILED** and its status message starts with `Accessibility check failed:`.

Full reference with every field, example records and API calls: [docs/OUTPUT_FORMAT.md](https://github.com/Weapower/accessibility-regression-monitor/blob/main/docs/OUTPUT_FORMAT.md)

## How the score works

Each page starts at 100. Every failing rule adds a penalty by impact (critical 10, serious 6, moderate 3, minor 1), and the score is `100 × e^(−penalty / 40)`. One critical issue gives 78, and a page never drops below 0. The site score is the average across pages. Grades: A ≥ 90, B ≥ 75, C ≥ 60, D ≥ 40, F below.

## FAQ

**Does a perfect score mean my site is compliant?**
No. Automated tools such as axe-core catch a large share of common problems, but not everything (for example, whether alt text is *meaningful*, or whether a custom widget works with a keyboard). Use this to find and prevent regressions, and combine it with manual testing. This tool is not legal advice or a certification.

**How are issues grouped?**
By rule and by the element's structural path on the page (`html > body > header > img`), with list positions and numbers ignored. That way, the same broken logo in a shared header is one issue, not one per page, and it keeps the same identity between runs.

**Can I audit pages behind a login?**
Not yet. Open an issue if you need it.

**Is it legal to scan a website?**
Scanning your own sites, or sites you have permission to test, is fine. Keep `maxConcurrency` low and respect the site owner's terms.

## Run it locally

```bash
git clone https://github.com/Weapower/accessibility-regression-monitor
cd accessibility-regression-monitor
npm install
npx playwright install chromium
mkdir -p storage/key_value_stores/default
echo '{"startUrls":[{"url":"https://example.com"}],"maxPages":10}' > storage/key_value_stores/default/INPUT.json
npm start
# report: storage/key_value_stores/default/REPORT.html
```

`npm test` runs the unit tests. Built with [Crawlee](https://crawlee.dev), [Playwright](https://playwright.dev) and [axe-core](https://github.com/dequelabs/axe-core).

## Contributing

Issues and pull requests are welcome, especially new "who is affected" explanations, translations of the report, and support for logged-in pages.

## License

MIT. Links to Apify in this README are affiliate links; using them supports the maintenance of this project at no extra cost to you.
