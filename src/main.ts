import { Actor, log } from 'apify';
import { PlaywrightCrawler } from 'crawlee';
import AxeBuilder from '@axe-core/playwright';

import {
    axeRunOptions,
    isSameSite,
    pageKey,
    siteHost,
    IssueCollector,
    buildBaseline,
    diffAgainst,
    gateFailure,
    tagsForStandard,
    type Baseline,
    type FailOn,
    type Standard,
} from './audit.js';
import { renderReport } from './report.js';
import { STATE_STORE_NAME } from './config.js';

interface Input {
    startUrls: { url: string }[];
    maxPages?: number;
    standard?: Standard;
    includeBestPractices?: boolean;
    includeGlobs?: string[];
    excludeGlobs?: string[];
    monitorId?: string;
    failOn?: FailOn;
    minScore?: number;
    maxConcurrency?: number;
    showPoweredBy?: boolean;
    proxyConfiguration?: { useApifyProxy?: boolean; apifyProxyGroups?: string[]; proxyUrls?: string[] };
}

const STANDARD_LABEL: Record<Standard, string> = {
    wcag2a: 'WCAG 2.0 Level A',
    wcag2aa: 'WCAG 2.0 Level AA',
    wcag21aa: 'WCAG 2.1 Level AA (EN 301 549 / European Accessibility Act)',
    wcag22aa: 'WCAG 2.2 Level AA',
};

const FILE_EXTENSIONS_EXCLUDE = [
    '**/*.{pdf,PDF,jpg,jpeg,png,gif,webp,svg,ico,zip,gz,rar,mp3,mp4,mov,avi,webm,doc,docx,xls,xlsx,ppt,pptx,csv,xml,json,rss}',
    '**/*.{pdf,jpg,jpeg,png,gif,webp,svg,zip,mp4,docx,xlsx}?*',
];

await Actor.init();

const input = (await Actor.getInput<Input>()) ?? ({} as Input);
const startUrls = (input.startUrls ?? []).filter((s) => s?.url);
if (startUrls.length === 0) {
    await Actor.fail('Please provide at least one start URL.');
}

const maxPages = Math.max(1, Math.min(input.maxPages ?? 25, 5000));
const standard: Standard = input.standard ?? 'wcag22aa';
const tags = tagsForStandard(standard, input.includeBestPractices ?? false);
const failOn: FailOn = input.failOn ?? 'none';
const minScore = input.minScore ?? 0;
const firstHost = new URL(startUrls[0].url).hostname;
// www.example.com and example.com are treated as the same site (a start URL often redirects to the other one).
const allowedSites = new Set(startUrls.map((s) => siteHost(new URL(s.url).hostname)));
const monitorId = (input.monitorId?.trim() || firstHost).replace(/[^a-zA-Z0-9_.-]/g, '-').slice(0, 200);

const proxyConfiguration = input.proxyConfiguration
    ? await Actor.createProxyConfiguration(input.proxyConfiguration)
    : undefined;

const collector = new IssueCollector();
const failedUrls: string[] = [];
const audited = new Set<string>();

log.info(`Auditing up to ${maxPages} page(s) of ${firstHost} against ${STANDARD_LABEL[standard]} (monitor "${monitorId}").`);

const crawler: PlaywrightCrawler = new PlaywrightCrawler({
    proxyConfiguration,
    maxRequestsPerCrawl: maxPages,
    maxConcurrency: input.maxConcurrency ?? 5,
    maxRequestRetries: 2,
    navigationTimeoutSecs: 60,
    requestHandlerTimeoutSecs: 120,
    headless: true,
    launchContext: {
        launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
    },
    async requestHandler({ page, request, response, enqueueLinks }) {
        const contentType = response?.headers()['content-type'] ?? 'text/html';
        if (!contentType.includes('html')) {
            log.debug(`Skipping non-HTML ${request.url} (${contentType})`);
            return;
        }
        const url = page.url();
        const key = pageKey(url);
        if (audited.has(key)) return; // redirect (or www/non-www twin) landed on an already audited page
        audited.add(key);
        allowedSites.add(siteHost(new URL(url).hostname)); // follow links on the host the site actually lands on

        // Give client-side apps a moment to render, without hanging on long-polling pages.
        await page.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => undefined);

        const title = await page.title().catch(() => '');
        const results = await new AxeBuilder({ page }).options(axeRunOptions(tags)).analyze();
        const pageResult = collector.addPage(url, title, results.violations);
        await Actor.pushData(pageResult);
        log.info(`[${collector.pages.length}/${maxPages}] ${pageResult.score} (${pageResult.grade}) ${url}`);

        // Optional pay-per-event monetization: a no-op unless the Actor is priced per event.
        try {
            const charge = await Actor.charge({ eventName: 'page-audited' });
            if (charge?.eventChargeLimitReached) {
                log.warning('Maximum cost per run reached, stopping the crawl.');
                await crawler.autoscaledPool?.abort();
                return;
            }
        } catch (err) {
            log.debug(`Charging skipped: ${(err as Error).message}`);
        }

        await enqueueLinks({
            strategy: 'all',
            globs: input.includeGlobs?.length ? input.includeGlobs : undefined,
            exclude: [...FILE_EXTENSIONS_EXCLUDE, ...(input.excludeGlobs ?? [])],
            transformRequestFunction: (req) => (isSameSite(req.url, allowedSites) ? req : false),
        });
    },
    failedRequestHandler({ request }, error) {
        log.warning(`Could not audit ${request.url}: ${error.message}`);
        failedUrls.push(request.url);
    },
});

await crawler.run(startUrls.map((s) => s.url));

// ---------- Aggregate, compare with the previous run, report ----------

const issues = collector.issues();
const siteScore = collector.siteScore();

const stateStore = await Actor.openKeyValueStore(STATE_STORE_NAME);
const baselineKey = `baseline-${monitorId}`;
const previous = await stateStore.getValue<Baseline>(baselineKey);
const diff = diffAgainst(previous, issues, siteScore, collector.pages.map((p) => p.url));

const generatedAt = new Date().toISOString();
const summary = {
    monitorId,
    site: firstHost,
    standard: STANDARD_LABEL[standard],
    generatedAt,
    siteScore,
    pagesAudited: collector.pages.length,
    pagesFailed: failedUrls.length,
    distinctIssues: issues.length,
    siteWideIssues: issues.filter((g) => g.siteWide).length,
    issuesByImpact: {
        critical: issues.filter((g) => g.impact === 'critical').length,
        serious: issues.filter((g) => g.impact === 'serious').length,
        moderate: issues.filter((g) => g.impact === 'moderate').length,
        minor: issues.filter((g) => g.impact === 'minor').length,
    },
    comparedWithPreviousRun: diff.hasBaseline,
    previousRunAt: diff.previousRunAt,
    previousScore: diff.previousScore,
    scoreChange: diff.scoreChange,
    newIssues: diff.newIssues.map((g) => ({ id: g.id, ruleId: g.ruleId, impact: g.impact, help: g.help, selector: g.selector, pages: g.pageCount })),
    fixedIssues: diff.fixedIssues.map((f) => ({ id: f.id, ruleId: f.ruleId, impact: f.impact, help: f.help, selector: f.selector })),
    reportUrl: '',
    gate: { failOn, minScore, failed: false, reason: null as string | null },
};

const html = renderReport({
    siteName: firstHost,
    monitorId,
    standardLabel: STANDARD_LABEL[standard],
    generatedAt,
    siteScore,
    pages: collector.pages,
    failedUrls,
    issues,
    diff,
    showPoweredBy: input.showPoweredBy ?? true,
});

const store = await Actor.openKeyValueStore();
await store.setValue('REPORT', html, { contentType: 'text/html; charset=utf-8' });
await store.setValue('ISSUES', issues);
summary.reportUrl = store.getPublicUrl('REPORT');

const gateReason = collector.pages.length > 0 ? gateFailure(failOn, minScore, diff, issues, siteScore) : 'no pages could be audited';
summary.gate.failed = Boolean(gateReason);
summary.gate.reason = gateReason;
await store.setValue('SUMMARY', summary);

// Only move the baseline forward when the run passes, so a failed CI check
// keeps failing until the regression is actually fixed.
if (!gateReason && collector.pages.length > 0) {
    await stateStore.setValue(baselineKey, buildBaseline(monitorId, collector, issues));
}

const changeText = diff.hasBaseline
    ? `, ${diff.newIssues.length} new / ${diff.fixedIssues.length} fixed since last run`
    : ' (baseline saved)';
const statusText = `Score ${siteScore}/100 across ${collector.pages.length} page(s), ${issues.length} distinct issue(s)${changeText}.`;
log.info(statusText);
log.info(`HTML report: ${summary.reportUrl}`);

if (gateReason) {
    await Actor.fail(`Accessibility check failed: ${gateReason}. ${statusText}`);
} else {
    await Actor.exit(statusText);
}
