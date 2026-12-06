import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readCorpus } from '../dist/corpus/corpus.js';
import { sha } from '../dist/corpus/validate.js';
import { revise } from '../dist/corpus/revision.js';
import { citationReport, citationChanges } from '../dist/chronicle/citations.js';
import { extract } from '../dist/nlp/extract.js';
import { run, file, folder } from './support.mjs';

const fixtureUrl = new URL('../fixtures/gongdu.json', import.meta.url);
const gongduRaw = () => JSON.parse(readFileSync(fixtureUrl, 'utf8'));
const gongdu = () => readCorpus(gongduRaw());
const closeReview = (corpus = gongdu(), filter = {}) =>
  citationReport(corpus, filter).reviews.find(review => review.event === 'school:close');
const band = (review, year) => review.bands.find(item => item.band.lo === year && item.band.hi === year);

test('工读学校夹具：引述链锚点通过逐字校验，工作台记录完整出处', () => {
  const corpus = gongdu();
  assert.equal(corpus.sources.length, 3);
  assert.equal(corpus.citations.length, 8);
  const report = citationReport(corpus, {});
  assert.equal(report.reviews.length, 1);
  assert.ok(report.sources.some(s => s.id === 'nl-2005-3' && s.access === 'public'));
});

test('同一篇校友通讯与同一份原始访谈的重复材料按来源坍缩，不按人数计印证', () => {
  const review = closeReview();
  assert.equal(review.verdict, 'pending');
  assert.deepEqual(review.supportedDate, { lo: 2001, hi: 2001 });
  assert.equal(review.naive.status, 'contradicted');
  assert.equal(review.naive.witnesses, 2);

  const band2001 = band(review, 2001);
  assert.deepEqual(band2001.firsthand.map(root => root.key), ['witness:zhao']);
  const zhao = review.roots.find(root => root.key === 'witness:zhao');
  assert.equal(zhao.claimIds.length, 2, 'i-zhao 与 i-zhao-copy 同一受访人合并');
  assert.ok(zhao.citationIds.includes('cit-nl-zhao-2001'));
  assert.ok(zhao.citationIds.includes('cit-draft-zhao-2001'));

  const band2003 = band(review, 2003);
  assert.equal(band2003.firsthand.length, 0);
  const parent = review.roots.find(root => root.key === 'root:parent-wang-memory');
  assert.ok(parent);
  assert.equal(parent.firsthand, false);
  assert.equal(parent.access, 'internal');
  assert.equal(parent.citationIds.length, 5, '李、陈、顾、通讯反驳栏、译写稿五条链同归家长记忆');

  const codes = review.reasons.map(reason => reason.code);
  for (const code of ['shared_chain_collapse', 'same_contributor_merge', 'repeated_interview_in_materials', 'threshold_unmet']) {
    assert.ok(codes.includes(code), '缺少理由 ' + code);
  }
});

test('引用者反驳原说法被记为反驳链，绝不改记成原作者撤回证词', () => {
  const review = closeReview();
  const opposition = band(review, 2003).opposition.find(o => o.code === 'quoter_denial_not_retraction');
  assert.ok(opposition);
  assert.equal(opposition.citationId, 'cit-nl-parent-rebuttal');
  assert.equal(opposition.carrier, '《望桥校友通讯》2005年第3期（总第18期）');

  const row = gongdu().citations.find(c => c.id === 'cit-nl-parent-rebuttal');
  assert.equal(row.stance, 'negated');
  assert.equal(row.rebuttal, true);
  assert.equal(row.origin.kind, 'record');
  assert.equal(row.origin.id, 'parent-wang-memory');
  assert.equal(row.root?.stance, 'affirmed', '原叙述者自身立场仍为肯定，与引用者的反驳分开记录');

  // 家长的原始说法仍作为肯定的根叙述保留在 2003 段，未被翻转成撤回。
  const parentRoot = band(review, 2003).roots.find(root => root.key === 'root:parent-wang-memory');
  assert.ok(parentRoot);
  const reason = review.reasons.find(r => r.code === 'quoter_denial_not_retraction');
  assert.match(reason.message, /原叙述者并未撤回证词/);
  // 除“引用者否认≠原作者撤回”这一说明外，工作台不产生任何把原作者记为撤回的代码或标记。
  const codes = review.reasons.map(r => r.code);
  assert.ok(!codes.some(code => code !== 'quoter_denial_not_retraction' && /retract|withdraw/i.test(code)));
  assert.ok(!gongdu().citations.some(c => c.root?.id === 'parent-wang-memory' && c.stance === 'negated' && c.rebuttal !== true));
});

test('同一出处区分确定与仅可能；仅可能的链不增加确定印证', () => {
  const corpus = gongdu();
  assert.equal(corpus.citations.find(c => c.id === 'cit-chen-newsletter').match, 'certain');
  assert.equal(corpus.citations.find(c => c.id === 'cit-li-newsletter').match, 'probable');
  const review = closeReview(corpus);
  const probable = review.reasons.find(r => r.code === 'probable_same_source');
  assert.ok(probable);
  assert.deepEqual(probable.refs, ['cit-li-newsletter']);
  assert.equal(band(review, 2001).firsthand.length, 1);
});

test('公开视图追到具体公开出处，并阻断内部原始材料的同文转引', () => {
  const report = citationReport(gongdu(), { audience: 'public', subject: 'school', relation: 'close' });
  assert.deepEqual(report.sources.map(s => s.id), ['nl-2005-3']);
  const nl = report.sources[0];
  assert.match(nl.locator.value, /2005年第3期/);
  assert.match(nl.locator.label, /https?:\/\/\S+/);
  assert.ok(!report.citations.some(c => c.id === 'cit-draft-zhao-2001'));
  assert.ok(!report.citations.some(c => c.id === 'cit-draft-parent-2003'));

  const review = report.reviews[0];
  assert.equal(review.public.verdict, 'pending');
  assert.equal(review.public.firsthand, 1);
  assert.deepEqual(review.public.roots.map(r => r.key), ['witness:zhao']);
  const blocked = review.public.blocked.find(b => b.rootKey === 'root:parent-wang-memory');
  assert.ok(blocked);
  assert.equal(blocked.reason, 'origin_internal');
  const internalReason = review.reasons.find(r => r.code === 'internal_origin_no_public');
  assert.match(internalReason.message, /文字相同的转引不能替代经过核验的公开印证/);
});

test('编辑补齐引述来源后，compare 显示结论由矛盾降为待核对及完整理由', () => {
  const raw = gongduRaw();
  const before = readCorpus({ ...raw, citations: [] });
  const after = gongdu();
  const changes = citationChanges(before, after);
  const change = changes.find(c => c.event === 'school:close');
  assert.ok(change);
  assert.equal(change.beforeVerdict, 'contradicted');
  assert.equal(change.afterVerdict, 'pending');
  assert.equal(change.beforeFirsthand, 2);
  assert.equal(change.afterFirsthand, 1);
  assert.equal(change.beforePublicFirsthand, 2);
  assert.equal(change.afterPublicFirsthand, 1);
  assert.equal(change.addedCitations.length, 8);
  const transition = change.transitions.find(t => t.code === 'verdict_transition');
  assert.equal(transition.level, 'downgrade');
  assert.ok(change.transitions.some(t => t.code === 'quoter_denial_not_retraction'));
});

test('revise 的 add_citation 补齐路径与直接登记得到同一裁决变迁', () => {
  const raw = gongduRaw();
  const beforeRaw = { ...raw, citations: [] };
  const before = readCorpus(beforeRaw);
  const request = {
    base: sha(before),
    updates: gongduRaw().citations.map(citation => ({ kind: 'add_citation', citation })),
  };
  const result = revise(before, request);
  assert.equal(result.changed, 8);
  assert.equal(result.corpus.citations.length, 8);
  const change = citationChanges(before, result.corpus).find(c => c.event === 'school:close');
  assert.equal(change.afterVerdict, 'pending');
  assert.equal(change.afterFirsthand, 1);
  assert.throws(() => revise(before, { base: '0'.repeat(64), updates: request.updates }), { code: 'patch_stale' });
});

function syntheticCorpus(linkBuilder) {
  const raw = {
    schema: 1,
    archive: 'synthetic-chain',
    minimumWitnesses: 2,
    entities: [{ id: 'school', label: '望桥工读学校', kind: 'organization', aliases: ['工读学校'] }],
    sources: [{
      id: 'zhou-memoir', kind: 'document', title: '老周的停办亲历回忆（公开刊印）',
      author: '周某某', year: 2020, access: 'public', firsthand: true,
      locator: { kind: 'holding', value: '市档案馆口述回忆集第 7 辑第 41 页' },
      text: '望桥工读学校2001年停办。',
    }],
    interviews: [
      { id: 'w1', contributor: 'a', recordGroup: 'g-a', capturedYear: 2025, access: 'public',
        turns: [{ id: 't1', role: 'witness', text: '望桥工读学校2001年停办。' }] },
      { id: 'w2', contributor: 'b', recordGroup: 'g-b', capturedYear: 2025, access: 'public',
        turns: [{ id: 't1', role: 'witness', text: '听说老周讲，望桥工读学校2001年停办。' }] },
    ],
    citations: [],
  };
  const base = readCorpus(raw);
  const w2claim = extract(base).claims.find(c => c.source.interview === 'w2');
  assert.ok(w2claim);
  if (linkBuilder) {
    raw.citations = [linkBuilder(w2claim)];
  }
  return readCorpus(raw);
}

const spanOf = claim => ({ start: claim.source.start, end: claim.source.end });

test('转述找到不同的确定亲历原始叙述时才增加印证并升格', () => {
  const before = syntheticCorpus(null);
  const beforeReview = closeReview(before, {});
  assert.equal(beforeReview.naive.status, 'provisional');
  assert.equal(beforeReview.verdict, 'pending');

  const upgraded = syntheticCorpus(claim => ({
    id: 'c-zhou',
    at: { kind: 'interview', interview: 'w2', turn: 't1', ...spanOf(claim) },
    quote: claim.source.quote,
    subject: 'school', relation: 'close', when: { lo: 2001, hi: 2001 },
    stance: 'reported', origin: { kind: 'record', id: 'zhou-memoir' },
    match: 'certain', basis: '找到老周公开刊印的亲历回忆，年份与原句一致。',
    root: { id: 'zhou-memoir', label: '老周的停办亲历回忆', firsthand: true, access: 'public', proposer: '老周' },
  }));
  const review = closeReview(upgraded, {});
  assert.equal(review.verdict, 'corroborated');
  assert.equal(band(review, 2001).firsthand.length, 2);
  assert.ok(review.reasons.some(r => r.code === 'upgrade_corroborated' && r.level === 'upgrade'));
  const change = citationChanges(before, upgraded).find(c => c.event === 'school:close');
  assert.equal(change.beforeVerdict, 'pending');
  assert.equal(change.afterVerdict, 'corroborated');
  assert.ok(change.transitions.some(t => t.code === 'verdict_transition' && t.level === 'upgrade'));
});

test('转述改根到既有同一亲历来源时不增加印证', () => {
  const sameSource = syntheticCorpus(claim => ({
    id: 'c-same',
    at: { kind: 'interview', interview: 'w2', turn: 't1', ...spanOf(claim) },
    quote: claim.source.quote,
    subject: 'school', relation: 'close', when: { lo: 2001, hi: 2001 },
    stance: 'reported', origin: { kind: 'interview', id: 'w1' },
    match: 'certain', basis: '老周的说法实为受访人 a 同一访谈。',
  }));
  const review = closeReview(sameSource, {});
  assert.equal(review.verdict, 'pending');
  assert.deepEqual(band(review, 2001).firsthand.map(r => r.key), ['witness:a']);
});

test('仅可能同源的亲历链不触发升格', () => {
  const probable = syntheticCorpus(claim => ({
    id: 'c-prob',
    at: { kind: 'interview', interview: 'w2', turn: 't1', ...spanOf(claim) },
    quote: claim.source.quote,
    subject: 'school', relation: 'close', when: { lo: 2001, hi: 2001 },
    stance: 'reported', origin: { kind: 'record', id: 'zhou-memoir' },
    match: 'probable', basis: '文字近似但未见同版标识，只能可能同源。',
    root: { id: 'zhou-memoir', label: '老周的停办亲历回忆', firsthand: true, access: 'public' },
  }));
  const review = closeReview(probable, {});
  assert.equal(review.verdict, 'pending');
  assert.equal(band(review, 2001).firsthand.length, 1);
  assert.ok(review.reasons.some(r => r.code === 'probable_same_source'));
});

test('引述锚点与原文不一致或引用未知出处时被拒绝', () => {
  const raw = gongduRaw();
  raw.citations[0] = { ...raw.citations[0], quote: raw.citations[0].quote + 'x' };
  assert.throws(() => readCorpus(raw), { code: 'citation' });
  const raw2 = gongduRaw();
  raw2.citations[0] = { ...raw2.citations[0], origin: { kind: 'record', id: 'missing-record' } };
  assert.throws(() => readCorpus(raw2), { code: 'citation' });
});

test('citations 命令经真实 CLI 返回裁决，非法范围报 enum', t => {
  const dir = folder(t);
  const filter = file(join(dir, 'filter.json'), { subject: 'school', relation: 'close' });
  const result = run(['citations', 'fixtures/gongdu.json', filter]);
  assert.equal(result.archive, 'gongdu-close-history');
  assert.equal(result.reviews[0].event, 'school:close');
  const bad = file(join(dir, 'bad.json'), { audience: 'secret' });
  assert.equal(run(['citations', 'fixtures/gongdu.json', bad], 2).code, 'enum');
});

test('无引述链时裁决与既有事件引擎一致：近似区间子段不制造假矛盾，相交否定维持冲突', () => {
  const harborRaw = JSON.parse(readFileSync(new URL('../fixtures/harbor.json', import.meta.url), 'utf8'));
  const harbor = readCorpus(harborRaw);
  const byEvent = Object.fromEntries(citationReport(harbor, {}).reviews.map(review => [review.event, review]));
  assert.equal(byEvent['works:open'].verdict, 'corroborated', '约1982 的 1981–1983 区间不应被切成三个互相矛盾的年份');
  assert.equal(byEvent['works:move'].verdict, 'contradicted', 'w-b 的“1988年并未搬迁”仍是否定冲突');
  assert.ok(byEvent['works:move'].reasons.some(r => r.code === 'opposition_to_supported_date'));
  assert.equal(byEvent['school:close'].verdict, 'corroborated');
  assert.equal(byEvent['park:open'].verdict, 'pending');
  assert.equal(byEvent['park:open'].public.firsthand, 0, '内部访谈不计公开亲历数');
  assert.ok(byEvent['park:open'].public.blocked.some(b => b.rootKey === 'witness:worker-d'));
});
