import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Result } from 'axe-core';
import { IssueCollector, buildBaseline, diffAgainst, gateFailure, pageScore, wcagCriteria, groupingSelector } from '../audit.js';

const violation = (id: string, impact: string, selector: string, tags = ['wcag2a', 'wcag111', 'cat.text-alternatives']): Result =>
    ({
        id,
        impact,
        tags,
        help: `${id} help`,
        description: `${id} description`,
        helpUrl: `https://dequeuniversity.com/rules/axe/4.10/${id}`,
        nodes: [{ target: [selector], html: `<x id="${selector}">`, failureSummary: 'Fix it', any: [], all: [], none: [] }],
    }) as unknown as Result;

test('wcag criteria parsing', () => {
    assert.deepEqual(wcagCriteria(['wcag2aa', 'wcag143', 'wcag1410', 'cat.color']), ['1.4.3', '1.4.10']);
});

test('scores', () => {
    assert.equal(pageScore([]), 100);
    assert.equal(pageScore([{ impact: 'critical' }]), 78);
});

test('numbers are collapsed for grouping', () => {
    assert.equal(groupingSelector('#post-123 > img'), '#post-N > img');
    assert.equal(groupingSelector('html > body > header:nth-child(1) > img:nth-child(2)'), 'html > body > header > img');
});

test('same template issue on many pages groups into one site-wide issue', () => {
    const c = new IssueCollector();
    for (let i = 0; i < 4; i++) c.addPage(`https://x.test/${i}`, `P${i}`, [violation('image-alt', 'critical', 'header > img')]);
    c.addPage('https://x.test/only', 'Only', [violation('label', 'serious', '#email')]);
    const issues = c.issues();
    assert.equal(issues.length, 2);
    assert.equal(issues[0].ruleId, 'image-alt');
    assert.equal(issues[0].pageCount, 4);
    assert.equal(issues[0].siteWide, true);
    assert.equal(issues[1].siteWide, false);
});

test('diff finds new and fixed issues, ignores pages not re-checked', () => {
    const a = new IssueCollector();
    a.addPage('https://x.test/1', '', [violation('image-alt', 'critical', 'img.logo')]);
    a.addPage('https://x.test/2', '', [violation('label', 'serious', '#q')]);
    const baseline = buildBaseline('m', a, a.issues());

    const b = new IssueCollector();
    b.addPage('https://x.test/1', '', [violation('color-contrast', 'serious', '.btn')]); // logo fixed, contrast new
    const issues = b.issues();
    const diff = diffAgainst(baseline, issues, b.siteScore(), ['https://x.test/1']);
    assert.equal(diff.newIssues.length, 1);
    assert.equal(diff.newIssues[0].ruleId, 'color-contrast');
    assert.equal(diff.fixedIssues.length, 1); // label on /2 was not re-checked, so not "fixed"
    assert.equal(diff.fixedIssues[0].ruleId, 'image-alt');

    assert.match(gateFailure('new-serious', 0, diff, issues, b.siteScore()) ?? '', /1 new/);
    assert.equal(gateFailure('new-critical', 0, diff, issues, b.siteScore()), null);
    assert.match(gateFailure('none', 95, diff, issues, b.siteScore()) ?? '', /below the minimum/);
});

test('www and non-www count as the same site, other subdomains do not', async () => {
    const { isSameSite, siteHost, pageKey } = await import('../audit.js');
    const allowed = new Set([siteHost('elbdev.de')]);
    assert.equal(isSameSite('https://www.elbdev.de/projects', allowed), true);
    assert.equal(isSameSite('https://elbdev.de/blog', allowed), true);
    assert.equal(isSameSite('https://shop.elbdev.de/', allowed), false);
    assert.equal(isSameSite('https://other.com/', allowed), false);
    assert.equal(isSameSite('mailto:team@elbdev.de', allowed), false);
    assert.equal(pageKey('https://www.elbdev.de/projects/'), pageKey('https://elbdev.de/projects#top'));
    assert.notEqual(pageKey('https://elbdev.de/a'), pageKey('https://elbdev.de/b'));
});

test('the WCAG tag filter is part of the axe options (best practices only when asked)', async () => {
    const { axeRunOptions, tagsForStandard } = await import('../audit.js');
    const opts = axeRunOptions(tagsForStandard('wcag22aa', false));
    assert.equal(opts.ancestry, true);
    assert.equal(opts.runOnly.type, 'tag');
    assert.ok(opts.runOnly.values.includes('wcag22aa'));
    assert.ok(!opts.runOnly.values.includes('best-practice'));
    assert.ok(axeRunOptions(tagsForStandard('wcag22aa', true)).runOnly.values.includes('best-practice'));
});
