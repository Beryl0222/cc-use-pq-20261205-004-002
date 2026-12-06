import type { Corpus, Access, Relation } from '../corpus/corpus.js';
import type { CitationLink, SourceRecord } from '../corpus/ledger.js';
import { InputError, id, keys, obj, one } from '../corpus/validate.js';
import { events, type Event, type EvidenceStatus } from './events.js';
import { extract, type Claim, type Extraction, type Stance } from '../nlp/extract.js';
import { independent } from './independence.js';
import { intersects, intersection, type Interval } from '../nlp/date.js';

export type ReviewVerdict = 'corroborated' | 'pending' | 'contradicted' | 'unconfirmed';

export interface RootTrace {
  interview?: string;
  turn?: string;
  start?: number;
  end?: number;
  record?: string;
  locator?: SourceRecord['locator'];
}

export interface RootInfo {
  key: string;
  label: string;
  kind: 'witness' | 'record' | 'memory';
  firsthand: boolean;
  access: Access;
  /** 该根来源的同一认定是否至少有一条确定链支撑。 */
  certain: boolean;
  proposer?: string;
  trace: RootTrace;
  citationIds: string[];
  claimIds: string[];
}

export interface Opposition {
  code: string;
  carrier: string;
  stance: Stance;
  detail: string;
  citationId?: string;
  claimId?: string;
  originKey?: string;
  when?: Interval;
  access?: Access;
}

export interface BandReview {
  band: Interval;
  roots: RootInfo[];
  firsthand: RootInfo[];
  publicFirsthand: RootInfo[];
  opposition: Opposition[];
  verdict: 'supported' | 'partial' | 'secondary' | 'empty';
}

export interface ReviewReason {
  code: string;
  level: 'info' | 'upgrade' | 'downgrade' | 'block' | 'dispute';
  message: string;
  refs?: string[];
}

export interface Gap {
  code: string;
  detail: string;
  claimId?: string;
  citationId?: string;
}

export interface BlockedRoot {
  rootKey: string;
  label: string;
  access: Access;
  reason: 'origin_internal' | 'no_public_locator';
  citationIds: string[];
}

export interface PublicReview {
  verdict: ReviewVerdict;
  firsthand: number;
  roots: RootInfo[];
  blocked: BlockedRoot[];
}

export interface EventReview {
  event: string;
  subject: string;
  relation: Relation;
  naive: { status: EvidenceStatus; date: Interval | null; witnesses: number };
  verdict: ReviewVerdict;
  supportedDate: Interval | null;
  threshold: number;
  bands: BandReview[];
  roots: RootInfo[];
  gaps: Gap[];
  reasons: ReviewReason[];
  public: PublicReview;
}

export interface CitationReport {
  archive: string;
  audience: Access;
  minimumWitnesses: number;
  sources: SourceRecord[];
  citations: CitationLink[];
  reviews: EventReview[];
}

export interface CitationFilter {
  subject?: string;
  relation?: Relation;
  audience: Access;
}

export function readCitationFilter(input: unknown): CitationFilter {
  const row = obj(input ?? {}, '引述核对');
  keys(row, ['subject', 'relation', 'audience'], '引述核对');
  const filter: CitationFilter = { audience: one(row.audience ?? 'internal', ['public', 'internal'] as const, '读者范围') };
  if (row.subject !== undefined) {
    filter.subject = id(row.subject, '实体');
  }
  if (row.relation !== undefined) {
    filter.relation = one(row.relation, ['open', 'move', 'close', 'rename', 'merge'] as const, '事件类别');
  }
  return filter;
}

function interviewSpanKey(claim: Claim): string {
  return claim.source.interview + ':' + claim.source.turn + ':' + claim.source.start + ':' + claim.source.end;
}

function isTraceablePublic(root: RootInfo): boolean {
  return root.access === 'public' && (root.trace.interview !== undefined || root.trace.locator !== undefined);
}

interface Vote {
  when: Interval;
  root: RootInfo;
  certainty: boolean;
  linkId?: string;
  claimId?: string;
}

function mergeRoot(map: Map<string, RootInfo>, incoming: RootInfo): RootInfo {
  const existing = map.get(incoming.key);
  if (!existing) {
    map.set(incoming.key, structuredClone(incoming));
    return map.get(incoming.key)!;
  }
  for (const id of incoming.citationIds) {
    if (!existing.citationIds.includes(id)) {
      existing.citationIds.push(id);
    }
  }
  for (const id of incoming.claimIds) {
    if (!existing.claimIds.includes(id)) {
      existing.claimIds.push(id);
    }
  }
  existing.certain = existing.certain || incoming.certain;
  if (incoming.proposer && !existing.proposer) {
    existing.proposer = incoming.proposer;
  }
  if (incoming.trace.locator && !existing.trace.locator) {
    existing.trace.locator = incoming.trace.locator;
  }
  if (incoming.trace.interview && !existing.trace.interview) {
    existing.trace.interview = incoming.trace.interview;
    if (incoming.trace.turn !== undefined) {
      existing.trace.turn = incoming.trace.turn;
    }
    if (incoming.trace.start !== undefined) {
      existing.trace.start = incoming.trace.start;
    }
    if (incoming.trace.end !== undefined) {
      existing.trace.end = incoming.trace.end;
    }
  }
  return existing;
}

function recordTrace(record: SourceRecord): RootTrace {
  return { record: record.id, ...(record.locator ? { locator: record.locator } : {}) };
}

/** 把一条引述登记解析到链终点的来源根。 */
function rootOfLink(link: CitationLink, sources: Map<string, SourceRecord>, interviews: Map<string, Corpus['interviews'][number]>): RootInfo {
  const certainty = link.match === 'certain';
  if (link.root) {
    const record = sources.get(link.root.id);
    const kind: RootInfo['kind'] = record?.kind === 'memory' ? 'memory' : record ? 'record' : 'witness';
    const trace: RootTrace = record ? recordTrace(record) : link.origin.kind === 'interview'
      ? { interview: link.origin.id }
      : { record: link.origin.id };
    return {
      key: 'root:' + link.root.id,
      label: link.root.label,
      kind,
      firsthand: link.root.firsthand,
      access: link.root.access,
      certain: certainty,
      ...(link.root.proposer ? { proposer: link.root.proposer } : {}),
      trace,
      citationIds: [link.id],
      claimIds: [],
    };
  }
  if (link.origin.kind === 'interview') {
    const interview = interviews.get(link.origin.id);
    const contributor = interview?.contributor ?? link.origin.id;
    return {
      key: 'witness:' + contributor,
      label: contributor + '（受访人原始访谈）',
      kind: 'witness',
      firsthand: true,
      access: interview?.access ?? 'internal',
      certain: certainty,
      trace: { interview: link.origin.id },
      citationIds: [link.id],
      claimIds: [],
    };
  }
  const record = sources.get(link.origin.id);
  return {
    key: 'record:' + link.origin.id,
    label: record?.title ?? link.origin.id,
    kind: record?.kind === 'memory' ? 'memory' : 'record',
    firsthand: record?.firsthand ?? false,
    access: record?.access ?? 'internal',
    certain: certainty,
    trace: record ? recordTrace(record) : { record: link.origin.id },
    citationIds: [link.id],
    claimIds: [],
  };
}

function bandsOf(votes: readonly Vote[], oppositions: readonly Opposition[]): BandReview[] {
  const marks = new Set<number>();
  for (const vote of votes) {
    marks.add(vote.when.lo);
    marks.add(vote.when.hi + 1);
  }
  const sorted = [...marks].sort((a, b) => a - b);
  const bands: BandReview[] = [];
  for (const [index, year] of sorted.entries()) {
    const next = sorted[index + 1];
    if (next === undefined) {
      break;
    }
    const band: Interval = { lo: year, hi: next - 1 };
    const selected = votes.filter(vote => intersects(vote.when, band));
    if (!selected.length) {
      continue;
    }
    const rootMap = new Map<string, RootInfo>();
    for (const vote of selected) {
      mergeRoot(rootMap, vote.root);
      const root = rootMap.get(vote.root.key)!;
      if (vote.claimId && !root.claimIds.includes(vote.claimId)) {
        root.claimIds.push(vote.claimId);
      }
    }
    const roots = [...rootMap.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'));
    const firsthand = roots.filter(root => root.firsthand && root.certain);
    const publicFirsthand = firsthand.filter(isTraceablePublic);
    const opp = oppositions.filter(o => o.when ? intersects(o.when, band) : false);
    bands.push({ band, roots, firsthand, publicFirsthand, opposition: opp, verdict: 'empty' });
  }
  // 门槛分级由 reviewEvent 结合 corpus.minimumWitnesses 覆写。
  return bands.sort((a, b) => a.band.lo - b.band.lo);
}

export function reviewEvent(corpus: Corpus, event: Event, extraction: Extraction): EventReview {
  const sources = new Map(corpus.sources.map(row => [row.id, row]));
  const interviews = new Map(corpus.interviews.map(row => [row.id, row]));
  const threshold = corpus.minimumWitnesses;

  const linksForSpan = new Map<string, CitationLink[]>();
  for (const link of corpus.citations) {
    if (link.at.kind !== 'interview') {
      continue;
    }
    const key = link.at.interview + ':' + link.at.turn + ':' + link.at.start + ':' + link.at.end;
    const rows = linksForSpan.get(key) ?? [];
    rows.push(link);
    linksForSpan.set(key, rows);
  }

  const votes: Vote[] = [];
  const oppositions: Opposition[] = [];
  const gaps: Gap[] = [];
  const rootMap = new Map<string, RootInfo>();
  const handledLinkIds = new Set<string>();
  const reasons: ReviewReason[] = [];
  const seenReason = new Set<string>();
  const addReason = (reason: ReviewReason): void => {
    const signature = reason.code + '|' + (reason.refs?.join(',') ?? '');
    if (!seenReason.has(signature)) {
      seenReason.add(signature);
      reasons.push(reason);
    }
  };

  const affirmGrouping = independent(event.claims.filter(claim => claim.stance === 'affirmed'));
  const groupOfClaim = new Map<string, number>();
  affirmGrouping.groups.forEach((group, index) => group.forEach(id => groupOfClaim.set(id, index)));

  const witnessRootForGroup = (groupIndex: number): RootInfo => {
    const groupIds = affirmGrouping.groups[groupIndex]!;
    const groupClaims = groupIds.map(id => event.claims.find(claim => claim.id === id)!).filter(Boolean);
    const contributors = [...new Set(groupClaims.map(claim => claim.source.contributor))].sort();
    const first = groupClaims[0]!;
    const key = 'witness:' + contributors.join('|');
    const root: RootInfo = {
      key,
      label: '受访人 ' + contributors.join('、'),
      kind: 'witness',
      firsthand: true,
      access: groupClaims.every(claim => claim.source.access === 'public') ? 'public' : 'internal',
      certain: true,
      trace: {
        interview: first.source.interview, turn: first.source.turn,
        start: first.source.start, end: first.source.end,
      },
      citationIds: [],
      claimIds: [...groupIds].sort(),
    };
    return mergeRoot(rootMap, root);
  };

  // 1) 访谈内的提取叙述：有引述登记则改根，否则按受访人/录音组独立合并。
  for (const claim of event.claims) {
    const attached = linksForSpan.get(interviewSpanKey(claim)) ?? [];
    if (attached.length === 0) {
      if (claim.stance === 'affirmed') {
        const groupIndex = groupOfClaim.get(claim.id);
        if (groupIndex !== undefined) {
          const root = witnessRootForGroup(groupIndex);
          votes.push({ when: claim.when, root, certainty: true, claimId: claim.id });
        }
      } else if (claim.stance === 'negated') {
        oppositions.push({
          code: 'witness_negation', carrier: '访谈 ' + claim.source.interview + '/' + claim.source.turn,
          stance: 'negated', detail: claim.source.quote, claimId: claim.id, when: claim.when,
          access: claim.source.access,
        });
      } else {
        gaps.push({
          code: 'attribution_missing',
          detail: '转述性叙述尚未登记引述来源，不能按人数增加印证：' + claim.source.quote,
          claimId: claim.id,
        });
      }
      continue;
    }
    for (const link of attached) {
      handledLinkIds.add(link.id);
      const root = mergeRoot(rootMap, rootOfLink(link, sources, interviews));
      if (claim.id && !root.claimIds.includes(claim.id)) {
        root.claimIds.push(claim.id);
      }
      if (link.stance === 'negated') {
        oppositions.push({
          code: link.rebuttal ? 'quoter_denial_not_retraction' : 'quoter_negation',
          carrier: carrierLabel(link, sources, interviews), stance: 'negated',
          detail: link.quote, citationId: link.id, claimId: claim.id,
          originKey: root.key, when: link.when, access: claim.source.access,
        });
        continue;
      }
      if (link.stance === 'uncertain') {
        gaps.push({ code: 'quote_uncertain', detail: '引述立场为不确定：' + link.quote, citationId: link.id, claimId: claim.id });
        continue;
      }
      votes.push({ when: claim.when, root, certainty: link.match === 'certain', linkId: link.id, claimId: claim.id });
      if (link.match === 'probable') {
        addReason({
          code: 'probable_same_source', level: 'info',
          message: '引述 ' + link.id + ' 与出处 ' + originLabel(link, sources, interviews) + ' 仅可能同源（' + link.basis + '）；该链不增加确定印证。',
          refs: [link.id],
        });
      }
    }
  }

  // 2) 登记在册但未挂到提取分句上的引述（典型：通讯原文内的反驳转引、材料锚点）。
  for (const link of corpus.citations) {
    if (link.subject !== event.subject || link.relation !== event.relation) {
      continue;
    }
    if (handledLinkIds.has(link.id)) {
      continue;
    }
    const root = mergeRoot(rootMap, rootOfLink(link, sources, interviews));
    if (link.stance === 'negated') {
      oppositions.push({
        code: link.rebuttal ? 'quoter_denial_not_retraction' : 'quoter_negation',
        carrier: carrierLabel(link, sources, interviews), stance: 'negated',
        detail: link.quote, citationId: link.id, originKey: root.key, when: link.when,
        access: carrierAccess(link, corpus),
      });
      continue;
    }
    if (link.stance === 'uncertain') {
      gaps.push({ code: 'quote_uncertain', detail: '引述立场为不确定：' + link.quote, citationId: link.id });
      continue;
    }
    votes.push({ when: link.when, root, certainty: link.match === 'certain', linkId: link.id });
    if (link.match === 'probable') {
      addReason({
        code: 'probable_same_source', level: 'info',
        message: '引述 ' + link.id + ' 与出处 ' + originLabel(link, sources, interviews) + ' 仅可能同源（' + link.basis + '）；该链不增加确定印证。',
        refs: [link.id],
      });
    }
  }

  // 3) 年份段与根计数。
  const bands = bandsOf(votes, oppositions);
  for (const band of bands) {
    const enough = band.firsthand.length >= threshold;
    band.verdict = enough ? 'supported' : band.firsthand.length > 0 ? 'partial' : band.roots.length ? 'secondary' : 'empty';
    const year = band.band.lo === band.band.hi ? String(band.band.lo) : band.band.lo + '–' + band.band.hi;
    if (band.firsthand.length > 0) {
      addReason({
        code: 'firsthand_count',
        level: 'info',
        message: '年份段 ' + year + ' 有 ' + band.firsthand.length + ' 个确定的不同亲历来源（门槛 ' + threshold + '）：'
          + band.firsthand.map(r => r.label).join('、') + '。',
        refs: band.firsthand.flatMap(r => r.citationIds.concat(r.claimIds)),
      });
    }
    for (const root of band.roots) {
      if (!root.firsthand) {
        addReason({
          code: 'non_firsthand_root', level: 'block',
          message: '年份段 ' + year + ' 的终点来源「' + root.label + '」不是事件亲历者，其转引不计亲历印证。',
          refs: root.citationIds,
        });
      }
      if (root.access === 'internal' && band.publicFirsthand.length === 0) {
        addReason({
          code: 'internal_origin_no_public', level: 'block',
          message: '「' + root.label + '」的原始材料为 internal 不可公开；公开材料中文字相同的转引不能替代经过核验的公开印证。',
          refs: root.citationIds,
        });
      }
    }
    for (const opp of band.opposition) {
      const refs = opp.citationId ? [opp.citationId] : opp.claimId ? [opp.claimId] : [];
      if (opp.code === 'quoter_denial_not_retraction') {
        addReason({
          code: 'quoter_denial_not_retraction', level: 'dispute',
          message: '引用者「' + opp.carrier + '」以反驳/否定立场引用原说法（' + (opp.citationId ?? opp.claimId ?? '')
            + '）：这是引用者否认原说法，原叙述者并未撤回证词；工作台不得把该句误记成原作者撤回。',
          refs,
        });
      } else {
        addReason({
          code: 'negation_conflict', level: 'dispute',
          message: '年份段 ' + year + ' 存在相交的否定叙述（' + opp.code + '，来自' + opp.carrier + '）：'
            + opp.detail + '；该结论需编辑区分，不能按肯定人数升格。',
          refs,
        });
      }
    }
  }

  // 4) 重复合并与同源坍缩的说明。
  for (const root of [...rootMap.values()]) {
    if (root.key.startsWith('witness:') && root.claimIds.length > 1) {
      addReason({
        code: 'same_contributor_merge', level: 'info',
        message: '同一受访人或同源录音组的 ' + root.claimIds.length + ' 条重复叙述合并为一个亲历来源「' + root.label + '」，不按条数计印证。',
        refs: root.claimIds,
      });
    }
    const materialQuotes = root.citationIds.filter(id => {
      const link = corpus.citations.find(c => c.id === id);
      return link?.at.kind === 'record';
    });
    if (materialQuotes.length > 0 && root.kind === 'witness') {
      addReason({
        code: 'repeated_interview_in_materials', level: 'info',
        message: '同一份原始访谈又被 ' + materialQuotes.length + ' 份材料转引（' + materialQuotes.join('、')
          + '），出处仍指向同一亲历来源，不因材料份数增加印证。',
        refs: materialQuotes,
      });
    }
    if (root.citationIds.length >= 2 && root.key.startsWith('root:')) {
      addReason({
        code: 'shared_chain_collapse', level: 'info',
        message: root.citationIds.length + ' 条引述链同归终点来源「' + root.label + '」，按一个出处结算，不按受访人数或引述条数重复计算。',
        refs: root.citationIds,
      });
    }
  }
  for (const gap of gaps) {
    if (gap.code === 'attribution_missing') {
      addReason({
        code: 'attribution_missing', level: 'downgrade',
        message: gap.detail + '；请编辑补齐引述来源后再重新结算。',
        refs: gap.claimId ? [gap.claimId] : [],
      });
    }
  }

  // 5) 总体裁决：以“确定的不同亲历根”的年份区间交集为准——近似区间（如约1982）
  //    端点切出的子段不是冲突；只有互不重叠的亲历年份、或与支持年份相交的否定才判矛盾。
  const rootIntervals = new Map<string, Interval>();
  for (const vote of votes) {
    const current = rootIntervals.get(vote.root.key);
    rootIntervals.set(vote.root.key, current
      ? (intersection(current, vote.when) ?? { ...vote.when })
      : { ...vote.when });
  }
  const firsthandKeys = new Set(bands.flatMap(band => band.firsthand.map(root => root.key)));
  const firsthandRoots = [...rootMap.values()].filter(root => firsthandKeys.has(root.key));
  const commonInterval = (keys: readonly string[]): Interval | null => {
    let common: Interval | null = null;
    for (const key of keys) {
      const interval = rootIntervals.get(key);
      if (!interval) {
        continue;
      }
      common = common ? (intersection(common, interval) ?? null) : { ...interval };
      if (!common) {
        break;
      }
    }
    return common;
  };
  const fhCommon = commonInterval(firsthandRoots.map(root => root.key));
  const disjointFirsthand = firsthandRoots.length >= 2 && fhCommon === null;
  const opposingCommon = oppositions.some(opposition => opposition.when && fhCommon
    && intersects(opposition.when, fhCommon));

  let verdict: ReviewVerdict;
  let supportedDate: Interval | null = null;
  if (disjointFirsthand) {
    verdict = 'contradicted';
    addReason({
      code: 'firsthand_year_dispute', level: 'dispute',
      message: '不同的确定亲历来源给出互不重叠的年份（'
        + firsthandRoots.map(root => root.label + '=' + JSON.stringify(rootIntervals.get(root.key))).join('；')
        + '），维持矛盾/待核对，需要编辑区分年份与出处链。',
      refs: firsthandRoots.map(root => root.key),
    });
  } else if (fhCommon && opposingCommon) {
    verdict = 'contradicted';
    addReason({
      code: 'opposition_to_supported_date', level: 'dispute',
      message: '支持年份 ' + fhCommon.lo + (fhCommon.hi === fhCommon.lo ? '' : '–' + fhCommon.hi)
        + ' 存在相交的否定/反驳叙述，结论维持矛盾，需按引用立场与原始立场分别处理。',
    });
  } else if (firsthandRoots.length >= threshold && fhCommon) {
    verdict = 'corroborated';
    supportedDate = { ...fhCommon };
    const chainBoost = firsthandRoots.some(root => root.citationIds.length > 0);
    addReason(chainBoost
      ? { code: 'upgrade_corroborated', level: 'upgrade', message: '转述找到原始叙述，且它与其他证据确实来自不同的确定亲历来源，独立亲历数达到门槛，结论升格为可印证。' }
      : { code: 'threshold_reached', level: 'info', message: '确定的不同亲历来源达到 ' + threshold + ' 个、年份一致且无相交否定，结论可印证。' });
  } else if (firsthandRoots.length >= 1 && fhCommon) {
    verdict = 'pending';
    supportedDate = { ...fhCommon };
    if (firsthandRoots.length < threshold) {
      addReason({
        code: 'threshold_unmet', level: 'downgrade',
        message: '确定的不同亲历来源只有 ' + firsthandRoots.length + ' 个，未达 minimumWitnesses=' + threshold
          + '；引述人数、材料份数或同文转引都不能凑数，该结论列为待核对（可由有权编辑作出人工决定）。',
        refs: firsthandRoots.map(root => root.key),
      });
    }
  } else if (bands.length > 0) {
    verdict = 'pending';
  } else {
    verdict = 'unconfirmed';
  }

  // 6) 公开范围投影：只承认公开且可定位的确定亲历根；内部终点的同文转引一律阻断；
  //    公开裁决使用与内部相同的区间交集/否定规则，但只计入公开载体上的证据。
  const publicRootMap = new Map<string, RootInfo>();
  const blockedMap = new Map<string, BlockedRoot>();
  for (const band of bands) {
    for (const root of band.roots) {
      if (root.firsthand && root.certain && isTraceablePublic(root)) {
        mergeRoot(publicRootMap, root);
      }
      if (root.access === 'internal' || (root.firsthand && root.certain && !isTraceablePublic(root))) {
        const existing = blockedMap.get(root.key);
        blockedMap.set(root.key, {
          rootKey: root.key, label: root.label, access: root.access,
          reason: root.access === 'internal' ? 'origin_internal' : 'no_public_locator',
          citationIds: [...new Set([...(existing?.citationIds ?? []), ...root.citationIds])],
        });
      }
    }
  }
  const publicRoots = [...publicRootMap.values()].sort((a, b) => a.key.localeCompare(b.key, 'en'));
  const publicCommon = commonInterval(publicRoots.map(root => root.key));
  const publicOpposing = oppositions.filter(opposition => opposition.access === 'public')
    .some(opposition => opposition.when && publicCommon && intersects(opposition.when, publicCommon));
  const publicDisjoint = publicRoots.length >= 2 && publicCommon === null;
  const publicVerdict: ReviewVerdict = publicDisjoint || (publicCommon && publicOpposing)
    ? 'contradicted'
    : publicRoots.length >= threshold && publicCommon
      ? 'corroborated'
      : publicRoots.length > 0
        ? 'pending'
        : verdict === 'contradicted' ? 'contradicted' : 'unconfirmed';

  return {
    event: event.id, subject: event.subject, relation: event.relation,
    naive: { status: event.status, date: event.date ? { ...event.date } : null, witnesses: event.witnesses.size },
    verdict, supportedDate, threshold,
    bands, roots: [...rootMap.values()].sort((a, b) => a.key.localeCompare(b.key, 'en')),
    gaps, reasons,
    public: { verdict: publicVerdict, firsthand: publicRoots.length, roots: publicRoots, blocked: [...blockedMap.values()].sort((a, b) => a.rootKey.localeCompare(b.rootKey, 'en')) },
  };
}

function carrierLabel(link: CitationLink, sources: Map<string, SourceRecord>, interviews: Map<string, Corpus['interviews'][number]>): string {
  if (link.at.kind === 'record') {
    return sources.get(link.at.record)?.title ?? link.at.record;
  }
  return '访谈 ' + link.at.interview + '/' + link.at.turn;
}

function carrierAccess(link: CitationLink, corpus: Corpus): Access {
  const at = link.at;
  if (at.kind === 'record') {
    return corpus.sources.find(source => source.id === at.record)?.access ?? 'internal';
  }
  return corpus.interviews.find(interview => interview.id === at.interview)?.access ?? 'internal';
}

function originLabel(link: CitationLink, sources: Map<string, SourceRecord>, interviews: Map<string, Corpus['interviews'][number]>): string {
  if (link.origin.kind === 'record') {
    return sources.get(link.origin.id)?.title ?? link.origin.id;
  }
  return '访谈 ' + (interviews.get(link.origin.id)?.contributor ?? link.origin.id);
}

export function citationReport(corpus: Corpus, input: unknown = {}): CitationReport {
  const filter = readCitationFilter(input);
  if (filter.subject && !corpus.entities.some(entity => entity.id === filter.subject)) {
    throw new InputError('subject', '资料不包含该实体');
  }
  const extracted: Extraction = extract(corpus);
  const discovered = events(corpus, extracted);
  const reviews = discovered
    .filter(event => (!filter.subject || event.subject === filter.subject)
      && (!filter.relation || event.relation === filter.relation))
    .map(event => reviewEvent(corpus, event, extracted));
  return {
    archive: corpus.archive,
    audience: filter.audience,
    minimumWitnesses: corpus.minimumWitnesses,
    sources: filter.audience === 'public' ? corpus.sources.filter(source => source.access === 'public') : corpus.sources,
    citations: filter.audience === 'public'
      ? corpus.citations.filter(link => publicCarrier(link, corpus))
      : corpus.citations,
    reviews,
  };
}

function publicCarrier(link: CitationLink, corpus: Corpus): boolean {
  const at = link.at;
  if (at.kind === 'record') {
    return corpus.sources.find(source => source.id === at.record)?.access === 'public';
  }
  return corpus.interviews.find(interview => interview.id === at.interview)?.access === 'public';
}

export interface ReviewChange {
  event: string;
  beforeVerdict: ReviewVerdict | null;
  afterVerdict: ReviewVerdict | null;
  beforeNaiveStatus: EvidenceStatus | null;
  afterNaiveStatus: EvidenceStatus | null;
  beforeFirsthand: number;
  afterFirsthand: number;
  beforePublicFirsthand: number;
  afterPublicFirsthand: number;
  addedCitations: string[];
  removedCitations: string[];
  addedSources: string[];
  removedSources: string[];
  transitions: ReviewReason[];
}

function firsthandTotal(review: EventReview): number {
  return new Set(review.bands.flatMap(band => band.firsthand.map(root => root.key))).size;
}

export function citationChanges(before: Corpus, after: Corpus): ReviewChange[] {
  const left = citationReport(before, { audience: 'internal' });
  const right = citationReport(after, { audience: 'internal' });
  const oldReviews = new Map(left.reviews.map(review => [review.event, review]));
  const newReviews = new Map(right.reviews.map(review => [review.event, review]));
  const sourceBefore = new Set(before.sources.map(source => source.id));
  const sourceAfter = new Set(after.sources.map(source => source.id));
  const events = new Set([...oldReviews.keys(), ...newReviews.keys()]);
  const changes: ReviewChange[] = [];
  for (const eventId of [...events].sort()) {
    const a = oldReviews.get(eventId) ?? null;
    const b = newReviews.get(eventId) ?? null;
    const subject = (a ?? b)!.subject;
    const relation = (a ?? b)!.relation;
    const belongs = (link: CitationLink): boolean => link.subject === subject && link.relation === relation;
    const beforeEventCitations = new Set(before.citations.filter(belongs).map(link => link.id));
    const afterEventCitations = new Set(after.citations.filter(belongs).map(link => link.id));
    const addedCitations = [...afterEventCitations].filter(id => !beforeEventCitations.has(id)).sort();
    const removedCitations = [...beforeEventCitations].filter(id => !afterEventCitations.has(id)).sort();
    const addedSources = [...sourceAfter].filter(id => !sourceBefore.has(id)).sort();
    const removedSources = [...sourceBefore].filter(id => !sourceAfter.has(id)).sort();
    const transitions: ReviewReason[] = [];
    if (a && b && (a.verdict !== b.verdict || firsthandTotal(a) !== firsthandTotal(b)
      || a.public.firsthand !== b.public.firsthand || addedCitations.length || removedCitations.length)) {
      if (a.verdict !== b.verdict) {
        const level = b.verdict === 'corroborated' && a.verdict !== 'corroborated' ? 'upgrade'
          : b.verdict === 'pending' && a.verdict !== 'pending' ? 'downgrade'
          : 'info';
        transitions.push({
          code: 'verdict_transition', level,
          message: '引述来源变化后，结论裁决由 ' + a.verdict + ' 变为 ' + b.verdict
            + '（确定亲历来源 ' + firsthandTotal(a) + '→' + firsthandTotal(b)
            + '；公开可核 ' + a.public.firsthand + '→' + b.public.firsthand + '）。',
        });
      }
      const newCodes = b.reasons.filter(reason => !a.reasons.some(old => old.code === reason.code && (old.refs ?? []).join() === (reason.refs ?? []).join()));
      for (const reason of newCodes.slice(0, 12)) {
        transitions.push({
          code: reason.code, level: reason.level, message: reason.message,
          ...(reason.refs ? { refs: reason.refs } : {}),
        });
      }
    }
    if (!a && !b) {
      continue;
    }
    changes.push({
      event: eventId,
      beforeVerdict: a?.verdict ?? null, afterVerdict: b?.verdict ?? null,
      beforeNaiveStatus: a?.naive.status ?? null, afterNaiveStatus: b?.naive.status ?? null,
      beforeFirsthand: a ? firsthandTotal(a) : 0, afterFirsthand: b ? firsthandTotal(b) : 0,
      beforePublicFirsthand: a?.public.firsthand ?? 0, afterPublicFirsthand: b?.public.firsthand ?? 0,
      addedCitations, removedCitations, addedSources, removedSources, transitions,
    });
  }
  return changes.filter(change => change.addedCitations.length || change.removedCitations.length
    || change.addedSources.length || change.removedSources.length || change.transitions.length
    || change.beforeVerdict !== change.afterVerdict);
}
