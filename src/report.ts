/**
 * Self-contained, client-ready HTML report. Everything that comes from the
 * audited website (titles, HTML snippets, selectors, URLs) is escaped.
 */
import type { Diff, Impact, IssueGroup, PageResult } from './audit.js';
import { grade } from './audit.js';
import { ACTOR_NAME, PROMO_URL, REPO_URL } from './config.js';

export interface ReportData {
    siteName: string;
    monitorId: string;
    standardLabel: string;
    generatedAt: string;
    siteScore: number;
    pages: PageResult[];
    failedUrls: string[];
    issues: IssueGroup[];
    diff: Diff;
    showPoweredBy: boolean;
}

const esc = (s: unknown): string =>
    String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/** Only allow http(s) links from the audited data into href attributes. */
const safeHref = (url: string): string => (/^https?:\/\//i.test(url) ? esc(url) : '#');

const IMPACT_LABEL: Record<Impact, string> = {
    critical: 'Critical',
    serious: 'Serious',
    moderate: 'Moderate',
    minor: 'Minor',
};

function scoreColor(score: number): string {
    if (score >= 90) return '#1a7f4b';
    if (score >= 75) return '#4d7c0f';
    if (score >= 60) return '#a16207';
    if (score >= 40) return '#c2410c';
    return '#b91c1c';
}

function gauge(score: number): string {
    const r = 54;
    const c = 2 * Math.PI * r;
    const filled = (score / 100) * c;
    const color = scoreColor(score);
    return `<svg class="gauge" viewBox="0 0 140 140" role="img" aria-label="Accessibility score ${score} out of 100, grade ${grade(score)}">
  <circle cx="70" cy="70" r="${r}" fill="none" stroke="#e5e7eb" stroke-width="14"/>
  <circle cx="70" cy="70" r="${r}" fill="none" stroke="${color}" stroke-width="14" stroke-linecap="round"
    stroke-dasharray="${filled.toFixed(1)} ${c.toFixed(1)}" transform="rotate(-90 70 70)"/>
  <text x="70" y="72" text-anchor="middle" font-size="34" font-weight="700" fill="#111827">${score}</text>
  <text x="70" y="98" text-anchor="middle" font-size="14" fill="#4b5563">Grade ${grade(score)}</text>
</svg>`;
}

function changeBadge(diff: Diff): string {
    if (!diff.hasBaseline || diff.scoreChange === null) {
        return '<p class="muted">First run for this monitor. Future runs will show what changed since this one.</p>';
    }
    const d = diff.scoreChange;
    const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
    const arrow = d > 0 ? '▲' : d < 0 ? '▼' : '■';
    const sign = d > 0 ? '+' : '';
    return `<p class="change ${cls}">${arrow} ${sign}${d} points since the last run on ${esc(
        new Date(diff.previousRunAt ?? '').toUTCString(),
    )}</p>`;
}

function issueCard(g: IssueGroup, totalPages: number, isNew: boolean): string {
    const pagesList = g.pages
        .slice(0, 10)
        .map((p) => `<li><a href="${safeHref(p)}">${esc(p)}</a></li>`)
        .join('');
    const more = g.pageCount > 10 ? `<li class="muted">…and ${g.pageCount - 10} more</li>` : '';
    const examples = g.exampleHtml.map((h) => `<pre><code>${esc(h)}</code></pre>`).join('');
    return `<article class="issue impact-${g.impact}">
  <header>
    <span class="pill ${g.impact}">${IMPACT_LABEL[g.impact]}</span>
    ${g.siteWide ? '<span class="pill sitewide" title="Appears on many pages: usually one fix in a shared template">Site-wide · fix once</span>' : ''}
    ${isNew ? '<span class="pill new">New since last run</span>' : ''}
    <h3>${esc(g.help)}</h3>
  </header>
  <p><strong>Who this blocks:</strong> ${esc(g.whoIsAffected.join('; '))}.</p>
  <p><strong>Where:</strong> ${g.pageCount} of ${totalPages} page(s), ${g.elementCount} element(s). Selector: <code>${esc(g.selector)}</code></p>
  ${g.wcag.length ? `<p><strong>WCAG:</strong> ${g.wcag.map(esc).join(', ')} &nbsp;·&nbsp; rule <code>${esc(g.ruleId)}</code></p>` : `<p><strong>Rule:</strong> <code>${esc(g.ruleId)}</code> (best practice)</p>`}
  <details>
    <summary>How to fix, example code and affected pages</summary>
    ${g.fixSummary ? `<pre class="fix">${esc(g.fixSummary)}</pre>` : ''}
    ${examples}
    <ul class="pages">${pagesList}${more}</ul>
    <p><a href="${safeHref(g.helpUrl)}">Full guidance for this rule ↗</a></p>
  </details>
</article>`;
}

export function renderReport(d: ReportData): string {
    const total = d.pages.length;
    const newIds = new Set(d.diff.newIssues.map((g) => g.id));
    const counts = { critical: 0, serious: 0, moderate: 0, minor: 0 } as Record<Impact, number>;
    for (const g of d.issues) counts[g.impact] += 1;
    const siteWide = d.issues.filter((g) => g.siteWide).length;

    const top = d.issues.slice(0, 50);
    const rest = d.issues.length - top.length;

    const changes = d.diff.hasBaseline
        ? `<section>
  <h2>What changed since the last run</h2>
  <div class="cols">
    <div class="box bad"><div class="num">${d.diff.newIssues.length}</div>new issue(s)</div>
    <div class="box good"><div class="num">${d.diff.fixedIssues.length}</div>fixed issue(s)</div>
    <div class="box"><div class="num">${d.diff.unchangedCount}</div>still open</div>
  </div>
  ${
      d.diff.fixedIssues.length
          ? `<h3>Fixed 🎉</h3><ul>${d.diff.fixedIssues
                .slice(0, 30)
                .map((f) => `<li><span class="pill ${f.impact}">${IMPACT_LABEL[f.impact]}</span> ${esc(f.help)} <code>${esc(f.selector)}</code></li>`)
                .join('')}</ul>`
          : ''
  }
</section>`
        : '';

    const pageRows = [...d.pages]
        .sort((a, b) => a.score - b.score)
        .map(
            (p) => `<tr>
  <td><a href="${safeHref(p.url)}">${esc(p.title || p.url)}</a><div class="muted small">${esc(p.url)}</div></td>
  <td style="color:${scoreColor(p.score)};font-weight:700">${p.score} (${p.grade})</td>
  <td>${p.counts.critical}</td><td>${p.counts.serious}</td><td>${p.counts.moderate}</td><td>${p.counts.minor}</td>
</tr>`,
        )
        .join('');

    const failed = d.failedUrls.length
        ? `<section><h2>Pages that could not be audited</h2><ul>${d.failedUrls
              .map((u) => `<li>${esc(u)}</li>`)
              .join('')}</ul></section>`
        : '';

    const footer = d.showPoweredBy
        ? `<footer>Generated by <a href="${esc(PROMO_URL)}">${esc(ACTOR_NAME)}</a>, open source on <a href="${esc(REPO_URL)}">GitHub</a>. Run your own scheduled accessibility monitor on <a href="${esc(PROMO_URL)}">Apify</a>.</footer>`
        : '';

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Accessibility report: ${esc(d.siteName)}</title>
<style>
  :root { --fg:#111827; --muted:#4b5563; --line:#e5e7eb; --bg:#ffffff; --soft:#f9fafb; }
  * { box-sizing: border-box; }
  body { margin:0; font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color:var(--fg); background:var(--soft); }
  main { max-width: 980px; margin: 0 auto; padding: 32px 20px 60px; }
  h1 { font-size: 28px; margin: 0 0 4px; } h2 { font-size: 21px; margin: 36px 0 12px; } h3 { font-size: 17px; margin: 6px 0; }
  a { color:#1d4ed8; } code { font: 13px ui-monospace, SFMono-Regular, Menlo, monospace; background:#f3f4f6; padding:1px 4px; border-radius:4px; word-break: break-all; }
  pre { background:#0f172a; color:#e2e8f0; padding:12px; border-radius:8px; overflow-x:auto; font-size:13px; white-space: pre-wrap; word-break: break-word; }
  pre code { background:none; color:inherit; padding:0; } pre.fix { background:#fff7ed; color:#7c2d12; }
  .muted { color:var(--muted); } .small { font-size: 13px; }
  .hero { display:flex; gap:28px; align-items:center; background:var(--bg); border:1px solid var(--line); border-radius:14px; padding:24px; flex-wrap: wrap; }
  .gauge { width:140px; height:140px; flex:none; }
  .change { font-weight:600; margin:8px 0 0; } .change.up { color:#1a7f4b; } .change.down { color:#b91c1c; } .change.flat { color:var(--muted); }
  .cols { display:grid; grid-template-columns: repeat(auto-fit, minmax(140px,1fr)); gap:12px; }
  .box { background:var(--bg); border:1px solid var(--line); border-radius:12px; padding:14px; color:var(--muted); }
  .box .num { font-size:28px; font-weight:700; color:var(--fg); } .box.bad .num { color:#b91c1c; } .box.good .num { color:#1a7f4b; }
  .issue { background:var(--bg); border:1px solid var(--line); border-left:6px solid #9ca3af; border-radius:12px; padding:16px 18px; margin:12px 0; }
  .issue.impact-critical { border-left-color:#b91c1c; } .issue.impact-serious { border-left-color:#c2410c; }
  .issue.impact-moderate { border-left-color:#a16207; } .issue.impact-minor { border-left-color:#6b7280; }
  .issue p { margin: 6px 0; }
  .pill { display:inline-block; font-size:12px; font-weight:700; padding:2px 8px; border-radius:999px; margin-right:6px; background:#e5e7eb; color:#111827; }
  .pill.critical { background:#fee2e2; color:#991b1b; } .pill.serious { background:#ffedd5; color:#9a3412; }
  .pill.moderate { background:#fef9c3; color:#854d0e; } .pill.minor { background:#f3f4f6; color:#374151; }
  .pill.sitewide { background:#dbeafe; color:#1e40af; } .pill.new { background:#fae8ff; color:#86198f; }
  details summary { cursor:pointer; color:#1d4ed8; margin-top:6px; }
  ul.pages { font-size:14px; }
  table { width:100%; border-collapse: collapse; background:var(--bg); border:1px solid var(--line); border-radius:12px; overflow:hidden; }
  th, td { text-align:left; padding:10px 12px; border-bottom:1px solid var(--line); vertical-align: top; font-size:14px; }
  th { background:#f3f4f6; }
  footer { margin-top:40px; padding-top:16px; border-top:1px solid var(--line); color:var(--muted); font-size:14px; }
  @media print { details { display:block; } details > * { display:block; } body { background:#fff; } }
</style>
</head>
<body>
<main>
  <section class="hero" aria-label="Summary">
    ${gauge(d.siteScore)}
    <div>
      <h1>Accessibility report: ${esc(d.siteName)}</h1>
      <p class="muted">${esc(d.standardLabel)} · ${total} page(s) audited · ${esc(new Date(d.generatedAt).toUTCString())}</p>
      ${changeBadge(d.diff)}
    </div>
  </section>

  <section>
    <h2>At a glance</h2>
    <div class="cols">
      <div class="box"><div class="num">${d.issues.length}</div>distinct issue(s)</div>
      <div class="box"><div class="num">${siteWide}</div>site-wide (fix once in a template)</div>
      <div class="box bad"><div class="num">${counts.critical}</div>critical</div>
      <div class="box"><div class="num">${counts.serious}</div>serious</div>
      <div class="box"><div class="num">${counts.moderate + counts.minor}</div>moderate or minor</div>
    </div>
  </section>

  ${changes}

  <section>
    <h2>Fix these first</h2>
    <p class="muted">Ranked by severity and by how many pages each issue affects. Issues marked "site-wide" usually live in a shared header, footer or component, so one fix repairs every page.</p>
    ${top.length ? top.map((g) => issueCard(g, total, newIds.has(g.id))).join('\n') : '<p>No automatically detectable issues found. 🎉 Automated tools catch roughly a third to a half of accessibility problems, so a manual check with a keyboard and a screen reader is still worthwhile.</p>'}
    ${rest > 0 ? `<p class="muted">…plus ${rest} lower-priority issue(s). The full list is in the ISSUES record and the dataset.</p>` : ''}
  </section>

  <section>
    <h2>Pages, worst first</h2>
    <table>
      <thead><tr><th>Page</th><th>Score</th><th>Critical</th><th>Serious</th><th>Moderate</th><th>Minor</th></tr></thead>
      <tbody>${pageRows}</tbody>
    </table>
  </section>

  ${failed}

  <p class="muted small">Automated testing with axe-core finds many, but not all, accessibility barriers. This report is not a legal certification of WCAG, EAA or ADA conformance.</p>
  ${footer}
</main>
</body>
</html>`;
}
