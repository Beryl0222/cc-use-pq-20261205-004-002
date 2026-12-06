import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { file, run } from './support.mjs';

// 从真实命令行预演“工读学校停办史”引述链治理：
// 前态只有访谈与出处材料、引述来源尚未补齐；编辑用 revise 补齐 8 条引述后，
// 工作台应能显示结论为何从矛盾降为待核对，并追到公开出处；最后人工决定签发 2001 年表。
const dir = mkdtempSync(join(tmpdir(), 'gongdu-acceptance-'));
try {
  const fixture = 'fixtures/gongdu.json';
  const raw = JSON.parse(readFileSync(new URL('../fixtures/gongdu.json', import.meta.url), 'utf8'));

  const beforePath = join(dir, 'before.json');
  writeFileSync(beforePath, JSON.stringify({ ...raw, citations: [] }));
  const filterAll = file(join(dir, 'filter-all.json'), {});

  const beforeReport = run(['citations', beforePath, filterAll]);
  const before = beforeReport.reviews.find(r => r.event === 'school:close');
  assert.equal(before.verdict, 'contradicted', '补齐前应呈现年份冲突');
  assert.equal(before.naive.witnesses, 2, '朴素按受访人计数得到 2 个组');
  assert.equal(band2003(before).firsthand.length, 1, '陈校友的 2003 句在未登记来源时被当作独立亲历');

  const fingerprint = run(['fingerprint', beforePath]);
  const citeRequest = file(join(dir, 'cite-request.json'), {
    base: fingerprint.sha256,
    updates: raw.citations.map(citation => ({ kind: 'add_citation', citation })),
  });
  const revised = run(['revise', beforePath, citeRequest]);
  assert.equal(revised.changed, 8);
  const afterPath = join(dir, 'after.json');
  writeFileSync(afterPath, JSON.stringify(revised.corpus));

  const afterReport = run(['citations', afterPath, filterAll]);
  const after = afterReport.reviews.find(r => r.event === 'school:close');
  assert.equal(after.verdict, 'pending', '链结算后 2001 仅一个亲历来源，未达门槛，降为待核对');
  assert.deepEqual(after.supportedDate, { lo: 2001, hi: 2001 });
  assert.equal(band2001(after).firsthand.length, 1);
  assert.equal(band2003(after).firsthand.length, 0);
  const codes = after.reasons.map(r => r.code);
  for (const code of [
    'quoter_denial_not_retraction',
    'internal_origin_no_public',
    'probable_same_source',
    'shared_chain_collapse',
    'repeated_interview_in_materials',
    'threshold_unmet',
  ]) {
    assert.ok(codes.includes(code), '补齐后应给出理由 ' + code);
  }

  const publicFilter = file(join(dir, 'filter-public.json'), { audience: 'public', subject: 'school', relation: 'close' });
  const publicReport = run(['citations', afterPath, publicFilter]);
  assert.deepEqual(publicReport.sources.map(s => s.id), ['nl-2005-3']);
  assert.match(publicReport.sources[0].locator.value, /2005年第3期/);
  assert.match(publicReport.sources[0].locator.label, /https?:\/\//);
  const publicReview = publicReport.reviews[0];
  assert.equal(publicReview.public.firsthand, 1);
  assert.ok(publicReview.public.blocked.some(b =>
    b.rootKey === 'root:parent-wang-memory' && b.reason === 'origin_internal'));
  assert.ok(!publicReport.citations.some(c => c.id.startsWith('cit-draft')));

  const journal = join(dir, 'journal');
  mkdirSync(journal);
  const compared = run(['compare', beforePath, afterPath, journal]);
  const change = compared.reviewChanges.find(c => c.event === 'school:close');
  assert.equal(change.beforeVerdict, 'contradicted');
  assert.equal(change.afterVerdict, 'pending');
  assert.equal(change.beforeFirsthand, 2);
  assert.equal(change.afterFirsthand, 1);
  assert.equal(change.addedCitations.length, 8);
  assert.ok(change.transitions.some(t => t.code === 'verdict_transition' && t.level === 'downgrade'));

  const analyzed = run(['analyze', afterPath]);
  const event = analyzed.events.find(e => e.id === 'school:close');
  const zhaoClaim = event.claims.find(c => c.source.interview === 'i-zhao' && c.stance === 'affirmed');
  const decisionRequest = file(join(dir, 'decision.json'), {
    request: 'approve-zhao-2001',
    expected: null,
    operation: {
      action: 'set',
      choice: {
        event: event.id, version: event.version, action: 'approve', editor: 'mei',
        note: '赵老师为停办亲历者；2003 句系通讯反驳的家长记忆且无亲历支持，不采',
        selected: [zhaoClaim.id],
      },
    },
  });
  run(['decision', afterPath, journal, decisionRequest]);
  const editionRequest = file(join(dir, 'edition-request.json'), { kind: 'complete', audience: 'public' });
  const preview = run(['preview', afterPath, journal, editionRequest]);
  assert.equal(preview.canIssue, true);
  const output = join(dir, 'edition');
  const issued = run(['issue', afterPath, journal, editionRequest, output]);
  const verified = run(['verify', output, issued.manifestSha]);
  assert.equal(verified.events, 1);
  const timeline = readFileSync(join(output, 'timeline.md'), 'utf8');
  assert.match(timeline, /2001 年/);
  assert.match(timeline, /望桥工读学校2001年停办（i-zhao\/t1）/);
  assert.doesNotMatch(timeline, /2003/);

  console.log(JSON.stringify({
    scenario: 'gongdu-school-closure',
    transition: change.beforeVerdict + '->' + change.afterVerdict,
    firsthand: change.beforeFirsthand + '->' + change.afterFirsthand,
    publicSources: publicReport.sources.length,
    publicBlocked: publicReview.public.blocked.length,
    issuedEvents: verified.events,
    manifest: issued.manifestSha,
  }));
} finally {
  rmSync(dir, { recursive: true, force: true });
}

function band2003(review) {
  return review.bands.find(b => b.band.lo === 2003 && b.band.hi === 2003);
}
function band2001(review) {
  return review.bands.find(b => b.band.lo === 2001 && b.band.hi === 2001);
}
