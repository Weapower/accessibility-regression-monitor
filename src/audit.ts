/**
 * Pure logic: turning raw axe-core results into scores, site-wide issue groups,
 * and a diff against the previous run. No I/O here, so it is easy to unit test.
 */
import { createHash } from 'node:crypto';
import type { Result as AxeResult } from 'axe-core';

export type Impact = 'critical' | 'serious' | 'moderate' | 'minor';
export const IMPACTS: Impact[] = ['critical', 'serious', 'moderate', 'minor'];

export const IMPACT_WEIGHT: Record<Impact, number> = {
    critical: 10,
    serious: 6,
    moderate: 3,
    minor: 1,
};

export type Standard = 'wcag2a' | 'wcag2aa' | 'wcag21aa' | 'wcag22aa';

export function tagsForStandard(standard: Standard, bestPractices: boolean): string[] {
    const map: Record<Standard, string[]> = {
        wcag2a: ['wcag2a'],
        wcag2aa: ['wcag2a', 'wcag2aa'],
        wcag21aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
        wcag22aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'],
    };
    const tags = [...(map[standard] ?? map.wcag22aa)];
    if (bestPractices) tags.push('best-practice');
    return tags;
}

/** "wcag143" -> "1.4.3", "wcag1410" -> "1.4.10". Level tags such as "wcag2aa" are ignored. */
export function wcagCriteria(tags: string[]): string[] {
    const out = new Set<string>();
    for (const tag of tags) {
        const m = /^wcag(\d)(\d)(\d{1,2})$/.exec(tag);
        if (m) out.add(`${m[1]}.${m[2]}.${m[3]}`);
    }
    return [...out];
}

/** Plain-language description of who is blocked by a rule, based on axe's category tags. */
const CATEGORY_AUDIENCE: Record<string, string> = {
    'cat.color': 'people with low vision or color blindness',
    'cat.text-alternatives': 'blind people using screen readers',
    'cat.forms': 'screen-reader and voice-control users filling in forms',
    'cat.keyboard': 'keyboard-only users and people with motor disabilities',
    'cat.aria': 'screen-reader users',
    'cat.name-role-value': 'screen-reader and voice-control users',
    'cat.structure': 'screen-reader users navigating by headings and landmarks',
    'cat.semantics': 'screen-reader users navigating by headings and landmarks',
    'cat.language': 'screen-reader users (text is read with the wrong pronunciation)',
    'cat.tables': 'screen-reader users reading tables',
    'cat.time-and-media': 'deaf and hard-of-hearing people, and people with cognitive disabilities',
    'cat.sensory-and-visual-cues': 'people with low vision and people who zoom in',
    'cat.parsing': 'people using assistive technology',
};

export function whoIsAffected(tags: string[]): string[] {
    const out = new Set<string>();
    for (const tag of tags) {
        const who = CATEGORY_AUDIENCE[tag];
        if (who) out.add(who);
    }
    if (out.size === 0) out.add('people using assistive technology');
    return [...out];
}

export function normalizeImpact(impact: string | null | undefined): Impact {
    return IMPACTS.includes(impact as Impact) ? (impact as Impact) : 'minor';
}

/** axe targets can be nested arrays (iframes, shadow DOM). Flatten to one readable string. */
export function targetToSelector(target: unknown): string {
    const flat = (t: unknown): string => (Array.isArray(t) ? t.map(flat).join(' >>> ') : String(t));
    return Array.isArray(target) ? target.map(flat).join(' | ') : String(target);
}

/**
 * Selector used for grouping the same element across pages. Numbers are
 * collapsed (e.g. "#post-123" and "#post-456" become "#post-N") so repeated
 * template elements group together.
 */
export function groupingSelector(selector: string): string {
    return selector
        .replace(/:nth-(child|of-type)\(\d+\)/g, '')
        .replace(/\d+/g, 'N')
        .trim();
}

/**
 * The fingerprint uses the element's full ancestry path (html > body > header > img)
 * rather than axe's shortest unique selector, which changes whenever other
 * elements are added to the page.
 */
export function fingerprint(ruleId: string, path: string): string {
    return createHash('sha1').update(`${ruleId}::${groupingSelector(path)}`).digest('hex').slice(0, 12);
}

/**
 * 0–100 page score. Each failing rule adds a penalty by impact (critical 10,
 * serious 6, moderate 3, minor 1); the score decays smoothly:
 * score = 100 * e^(-penalty / 40). One critical issue -> 78, a clean page -> 100.
 */
export function pageScore(violations: { impact: Impact }[]): number {
    const penalty = violations.reduce((sum, v) => sum + IMPACT_WEIGHT[v.impact], 0);
    return Math.round(100 * Math.exp(-penalty / 40));
}

export function grade(score: number): string {
    if (score >= 90) return 'A';
    if (score >= 75) return 'B';
    if (score >= 60) return 'C';
    if (score >= 40) return 'D';
    return 'F';
}

const MAX_HTML = 300;
const MAX_EXAMPLES = 3;
const MAX_PAGES_PER_ISSUE = 50;

export interface PageViolation {
    ruleId: string;
    impact: Impact;
    help: string;
    helpUrl: string;
    wcag: string[];
    elements: number;
}

export interface PageResult {
    url: string;
    title: string;
    score: number;
    grade: string;
    counts: Record<Impact, number>;
    violations: PageViolation[];
    auditedAt: string;
}

export interface IssueGroup {
    id: string;
    ruleId: string;
    impact: Impact;
    help: string;
    description: string;
    helpUrl: string;
    wcag: string[];
    whoIsAffected: string[];
    selector: string;
    fixSummary: string;
    exampleHtml: string[];
    pages: string[];
    pageCount: number;
    elementCount: number;
    siteWide: boolean;
    priority: number;
}

/** Collects axe results page by page and builds both page results and site-wide issue groups. */
export class IssueCollector {
    private groups = new Map<string, IssueGroup>();
    readonly pages: PageResult[] = [];

    addPage(url: string, title: string, violations: AxeResult[]): PageResult {
        const pageViolations: PageViolation[] = [];
        const counts: Record<Impact, number> = { critical: 0, serious: 0, moderate: 0, minor: 0 };

        for (const v of violations) {
            const impact = normalizeImpact(v.impact);
            counts[impact] += 1;
            pageViolations.push({
                ruleId: v.id,
                impact,
                help: v.help,
                helpUrl: v.helpUrl,
                wcag: wcagCriteria(v.tags),
                elements: v.nodes.length,
            });

            for (const node of v.nodes) {
                const selector = targetToSelector(node.target);
                const ancestry = (node as { ancestry?: unknown }).ancestry;
                const id = fingerprint(v.id, ancestry ? targetToSelector(ancestry) : selector);
                let group = this.groups.get(id);
                if (!group) {
                    group = {
                        id,
                        ruleId: v.id,
                        impact,
                        help: v.help,
                        description: v.description,
                        helpUrl: v.helpUrl,
                        wcag: wcagCriteria(v.tags),
                        whoIsAffected: whoIsAffected(v.tags),
                        selector,
                        fixSummary: (node.failureSummary ?? '').trim(),
                        exampleHtml: [],
                        pages: [],
                        pageCount: 0,
                        elementCount: 0,
                        siteWide: false,
                        priority: 0,
                    };
                    this.groups.set(id, group);
                }
                group.elementCount += 1;
                if (!group.pages.includes(url)) {
                    group.pageCount += 1;
                    if (group.pages.length < MAX_PAGES_PER_ISSUE) group.pages.push(url);
                }
                const html = (node.html ?? '').slice(0, MAX_HTML);
                if (group.exampleHtml.length < MAX_EXAMPLES && html && !group.exampleHtml.includes(html)) {
                    group.exampleHtml.push(html);
                }
            }
        }

        const score = pageScore(pageViolations);
        const page: PageResult = {
            url,
            title,
            score,
            grade: grade(score),
            counts,
            violations: pageViolations,
            auditedAt: new Date().toISOString(),
        };
        this.pages.push(page);
        return page;
    }

    /** Issue groups sorted by priority (impact weight, boosted by how many pages share it). */
    issues(): IssueGroup[] {
        const total = Math.max(1, this.pages.length);
        const list = [...this.groups.values()];
        for (const g of list) {
            g.siteWide = g.pageCount >= 2 && g.pageCount / total >= 0.25;
            g.priority = Math.round(IMPACT_WEIGHT[g.impact] * (1 + Math.log2(g.pageCount)) * 10) / 10;
        }
        return list.sort((a, b) => b.priority - a.priority || b.elementCount - a.elementCount);
    }

    siteScore(): number {
        if (this.pages.length === 0) return 0;
        return Math.round(this.pages.reduce((s, p) => s + p.score, 0) / this.pages.length);
    }
}

// ---------- Regression tracking ----------

export interface BaselineIssue {
    ruleId: string;
    impact: Impact;
    help: string;
    selector: string;
    pages: string[];
}

export interface Baseline {
    monitorId: string;
    createdAt: string;
    siteScore: number;
    pagesAudited: number;
    auditedUrls: string[];
    issues: Record<string, BaselineIssue>;
}

export interface Diff {
    hasBaseline: boolean;
    previousRunAt: string | null;
    previousScore: number | null;
    scoreChange: number | null;
    newIssues: IssueGroup[];
    fixedIssues: (BaselineIssue & { id: string })[];
    unchangedCount: number;
}

export function buildBaseline(monitorId: string, collector: IssueCollector, issues: IssueGroup[]): Baseline {
    const map: Record<string, BaselineIssue> = {};
    for (const g of issues) {
        map[g.id] = { ruleId: g.ruleId, impact: g.impact, help: g.help, selector: g.selector, pages: g.pages };
    }
    return {
        monitorId,
        createdAt: new Date().toISOString(),
        siteScore: collector.siteScore(),
        pagesAudited: collector.pages.length,
        auditedUrls: collector.pages.map((p) => p.url),
        issues: map,
    };
}

/**
 * Compare this run with the previous baseline. An old issue only counts as
 * "fixed" if at least one page where it used to appear was audited again —
 * otherwise we simply didn't re-check it (e.g. the crawl took a different path).
 */
export function diffAgainst(previous: Baseline | null, current: IssueGroup[], currentScore: number, auditedUrls: string[]): Diff {
    if (!previous) {
        return {
            hasBaseline: false,
            previousRunAt: null,
            previousScore: null,
            scoreChange: null,
            newIssues: [],
            fixedIssues: [],
            unchangedCount: current.length,
        };
    }
    const audited = new Set(auditedUrls);
    const currentIds = new Set(current.map((g) => g.id));
    const newIssues = current.filter((g) => !previous.issues[g.id]);
    const fixedIssues = Object.entries(previous.issues)
        .filter(([id, issue]) => !currentIds.has(id) && issue.pages.some((p) => audited.has(p)))
        .map(([id, issue]) => ({ id, ...issue }));
    return {
        hasBaseline: true,
        previousRunAt: previous.createdAt,
        previousScore: previous.siteScore,
        scoreChange: currentScore - previous.siteScore,
        newIssues,
        fixedIssues,
        unchangedCount: current.length - newIssues.length,
    };
}

export type FailOn = 'none' | 'new-critical' | 'new-serious' | 'any-critical';

/** Returns a reason string when the CI gate should fail this run, otherwise null. */
export function gateFailure(failOn: FailOn, minScore: number, diff: Diff, issues: IssueGroup[], siteScore: number): string | null {
    const reasons: string[] = [];
    if (minScore > 0 && siteScore < minScore) reasons.push(`site score ${siteScore} is below the minimum of ${minScore}`);
    if (failOn === 'any-critical') {
        const n = issues.filter((g) => g.impact === 'critical').length;
        if (n > 0) reasons.push(`${n} critical issue(s) found`);
    } else if (failOn === 'new-critical' || failOn === 'new-serious') {
        const levels: Impact[] = failOn === 'new-critical' ? ['critical'] : ['critical', 'serious'];
        const n = diff.newIssues.filter((g) => levels.includes(g.impact)).length;
        if (n > 0) reasons.push(`${n} new ${levels.join('/')} issue(s) since the last run`);
    }
    return reasons.length ? reasons.join('; ') : null;
}

/** Host without a leading "www.", so www.example.com and example.com count as the same site. */
export function siteHost(host: string): string {
    return host.toLowerCase().replace(/^www\./, '');
}

/** True when the URL is on one of the allowed sites (www and non-www are the same site; other subdomains are not). */
export function isSameSite(url: string, allowedSites: Set<string>): boolean {
    try {
        const u = new URL(url);
        return (u.protocol === 'http:' || u.protocol === 'https:') && allowedSites.has(siteHost(u.hostname));
    } catch {
        return false;
    }
}

/** Key used to avoid auditing the same page twice under www and non-www addresses. */
export function pageKey(url: string): string {
    try {
        const u = new URL(url);
        u.hash = '';
        return `${siteHost(u.hostname)}${u.pathname.replace(/\/+$/, '') || '/'}${u.search}`;
    } catch {
        return url;
    }
}

/**
 * axe-core run options. The tag filter lives here, in one object, because AxeBuilder.options()
 * replaces everything set before it: calling withTags() and then options() silently dropped the
 * filter, so every rule ran (best practices included, whatever standard was chosen).
 */
export function axeRunOptions(tags: string[]): { ancestry: boolean; runOnly: { type: 'tag'; values: string[] } } {
    return { ancestry: true, runOnly: { type: 'tag', values: [...tags] } };
}
