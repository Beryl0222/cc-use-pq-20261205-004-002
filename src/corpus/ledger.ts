import type { Interval } from '../nlp/date.js';
import { id, InputError, int, keys, obj, one, text } from './validate.js';
import type { Access, Relation } from './corpus.js';

export type CitationStance = 'affirmed' | 'negated' | 'reported' | 'uncertain';
export type MatchCertainty = 'certain' | 'probable';

export interface SourceLocator {
  kind: 'url' | 'issue' | 'holding' | 'archive';
  value: string;
  label?: string;
}

/** 公共或内部的非访谈出处：校友通讯、来信、译写稿、档案记忆等。 */
export interface SourceRecord {
  id: string;
  kind: 'newsletter' | 'bulletin' | 'article' | 'letter' | 'memory' | 'archive' | 'document';
  title: string;
  author?: string;
  year?: number;
  access: Access;
  locator?: SourceLocator;
  /** 材料中与引述锚点对应的相关原文（单行），用于逐字核验。 */
  text?: string;
  note?: string;
  /** 该出处的陈述者是否为事件亲历者；机构刊物的汇编更正通常为 false。 */
  firsthand?: boolean;
}

export type CitationLocator =
  | { kind: 'interview'; interview: string; turn: string; start: number; end: number }
  | { kind: 'record'; record: string; start: number; end: number };

export type OriginRef = { kind: 'interview'; id: string } | { kind: 'record'; id: string };

export interface CitationRoot {
  id: string;
  label: string;
  firsthand: boolean;
  access: Access;
  proposer?: string;
  /** 链终点原始叙述自身对该命题的立场；与引用者立场（CitationLink.stance）分开记录。 */
  stance?: CitationStance;
}

/**
 * 一条引述登记：记录引用者在何处逐字引用了什么命题、引用者持什么立场、
 * 该引述指向哪个出处、同一出处是确定还是仅可能，以及链终点的原始叙述者。
 */
export interface CitationLink {
  id: string;
  at: CitationLocator;
  quote: string;
  subject: string;
  relation: Relation;
  when: Interval;
  /** 引用者（载体）对被引命题的立场；反驳不等于原作者撤回。 */
  stance: CitationStance;
  origin: OriginRef;
  match: MatchCertainty;
  basis: string;
  root?: CitationRoot;
  /** 本行是否为引用者对原说法的反驳（用于禁止误记为原作者撤回）。 */
  rebuttal?: boolean;
}

export function readLocator(value: unknown): CitationLocator {
  const row = obj(value, '引述位置');
  if (row.kind === 'interview') {
    keys(row, ['kind', 'interview', 'turn', 'start', 'end'], '引述位置');
    const start = int(row.start, 0, 2999, '引述起点');
    return {
      kind: 'interview',
      interview: id(row.interview, '访谈编号'),
      turn: id(row.turn, '段落编号'),
      start,
      end: int(row.end, start + 1, 3000, '引述终点'),
    };
  }
  if (row.kind === 'record') {
    keys(row, ['kind', 'record', 'start', 'end'], '引述位置');
    const start = int(row.start, 0, 2999, '引述起点');
    return {
      kind: 'record',
      record: id(row.record, '出处编号'),
      start,
      end: int(row.end, start + 1, 3000, '引述终点'),
    };
  }
  throw new InputError('enum', '引述位置须为 interview 或 record');
}

export function readOrigin(value: unknown): OriginRef {
  const row = obj(value, '引述出处');
  if (row.kind === 'interview') {
    keys(row, ['kind', 'id'], '引述出处');
    return { kind: 'interview', id: id(row.id, '访谈编号') };
  }
  if (row.kind === 'record') {
    keys(row, ['kind', 'id'], '引述出处');
    return { kind: 'record', id: id(row.id, '出处编号') };
  }
  throw new InputError('enum', '引述出处须为 interview 或 record');
}

export function readSourceRecord(value: unknown): SourceRecord {
  const row = obj(value, '出处登记');
  keys(row, ['id', 'kind', 'title', 'author', 'year', 'access', 'locator', 'text', 'note', 'firsthand'], '出处登记');
  const locator = row.locator === undefined ? undefined : readLocator_1(row.locator);
  const result: SourceRecord = {
    id: id(row.id, '出处编号'),
    kind: one(row.kind, ['newsletter', 'bulletin', 'article', 'letter', 'memory', 'archive', 'document'] as const, '出处类型'),
    title: text(row.title, 160, '出处名称'),
    access: one(row.access, ['public', 'internal'] as const, '读者范围'),
  };
  if (row.author !== undefined) {
    result.author = text(row.author, 80, '出处提出者');
  }
  if (row.year !== undefined) {
    result.year = int(row.year, 1900, 2100, '出处年份');
  }
  if (locator) {
    result.locator = locator;
  }
  if (row.text !== undefined) {
    result.text = text(row.text, 3000, '出处原文');
  }
  if (row.note !== undefined) {
    result.note = text(row.note, 1000, '出处说明');
  }
  if (row.firsthand !== undefined) {
    if (typeof row.firsthand !== 'boolean') {
      throw new InputError('boolean', '亲历标记须为布尔值');
    }
    result.firsthand = row.firsthand;
  }
  return result;
}

function readLocator_1(value: unknown): SourceLocator {
  const row = obj(value, '具体出处');
  keys(row, ['kind', 'value', 'label'], '具体出处');
  const result: SourceLocator = {
    kind: one(row.kind, ['url', 'issue', 'holding', 'archive'] as const, '出处定位方式'),
    value: text(row.value, 300, '出处定位'),
  };
  if (row.label !== undefined) {
    result.label = text(row.label, 160, '出处定位说明');
  }
  return result;
}

export function readCitationLink(value: unknown): CitationLink {
  const row = obj(value, '引述登记');
  keys(row, ['id', 'at', 'quote', 'subject', 'relation', 'when', 'stance', 'origin', 'match', 'basis', 'root', 'rebuttal'], '引述登记');
  const at = readLocator(row.at);
  const quote = text(row.quote, 3000, '引述文本');
  if (quote.length !== at.end - at.start) {
    throw new InputError('citation', '引述文本长度与 UTF-16 位置不符');
  }
  const whenRow = obj(row.when, '引述年份');
  keys(whenRow, ['lo', 'hi'], '引述年份');
  const lo = int(whenRow.lo, 1900, 2100, '起年');
  const hi = int(whenRow.hi, lo, 2100, '迄年');
  const result: CitationLink = {
    id: id(row.id, '引述编号'),
    at,
    quote,
    subject: id(row.subject, '实体编号'),
    relation: one(row.relation, ['open', 'move', 'close', 'rename', 'merge'] as const, '事件类别'),
    when: { lo, hi },
    stance: one(row.stance, ['affirmed', 'negated', 'reported', 'uncertain'] as const, '引用立场'),
    origin: readOrigin(row.origin),
    match: one(row.match, ['certain', 'probable'] as const, '同源认定'),
    basis: text(row.basis, 600, '同源认定依据'),
  };
  if (row.root !== undefined) {
    const rootRow = obj(row.root, '原始叙述者');
    keys(rootRow, ['id', 'label', 'firsthand', 'access', 'proposer', 'stance'], '原始叙述者');
    if (typeof rootRow.firsthand !== 'boolean') {
      throw new InputError('boolean', '原始叙述者亲历标记须为布尔值');
    }
    const root: CitationRoot = {
      id: id(rootRow.id, '根出处编号'),
      label: text(rootRow.label, 160, '原始叙述'),
      firsthand: rootRow.firsthand,
      access: one(rootRow.access, ['public', 'internal'] as const, '根材料范围'),
    };
    if (rootRow.proposer !== undefined) {
      root.proposer = text(rootRow.proposer, 80, '提出者代号');
    }
    if (rootRow.stance !== undefined) {
      root.stance = one(rootRow.stance, ['affirmed', 'negated', 'reported', 'uncertain'] as const, '原始叙述立场');
    }
    result.root = root;
  }
  if (row.rebuttal !== undefined) {
    if (typeof row.rebuttal !== 'boolean') {
      throw new InputError('boolean', '反驳标记须为布尔值');
    }
    result.rebuttal = row.rebuttal;
  }
  return result;
}

export interface LedgerHost {
  entities: { id: string }[];
  interviews: { id: string; access: Access; turns: { id: string; role: string; text: string }[] }[];
  sources: SourceRecord[];
  citations: CitationLink[];
}

/** 交叉核验引述链：标识存在、锚点逐字一致、出处可达。 */
export function verifyLedger(host: LedgerHost): void {
  const entityIds = new Set(host.entities.map(e => e.id));
  const interviews = new Map(host.interviews.map(i => [i.id, i]));
  const records = new Map(host.sources.map(s => [s.id, s]));
  const citationIds = new Set<string>();
  const sourceIds = new Set<string>();
  for (const source of host.sources) {
    if (sourceIds.has(source.id)) {
      throw new InputError('duplicate', '出处重复 ' + source.id);
    }
    sourceIds.add(source.id);
  }
  for (const link of host.citations) {
    if (citationIds.has(link.id)) {
      throw new InputError('duplicate', '引述重复 ' + link.id);
    }
    citationIds.add(link.id);
    if (!entityIds.has(link.subject)) {
      throw new InputError('citation', '引述 ' + link.id + ' 指向不存在的实体 ' + link.subject);
    }
    const at = link.at;
    if (at.kind === 'interview') {
      const interview = interviews.get(at.interview);
      const turn = interview?.turns.find(t => t.id === at.turn);
      if (!interview || !turn) {
        throw new InputError('citation', '引述 ' + link.id + ' 的访谈段落不存在');
      }
      if (turn.role !== 'witness') {
        throw new InputError('citation', '引述 ' + link.id + ' 不能锚定提问段落');
      }
      if (turn.text.slice(at.start, at.end) !== link.quote) {
        throw new InputError('citation', '引述 ' + link.id + ' 与转写原文位置不一致');
      }
    } else {
      const record = records.get(at.record);
      if (!record || record.text === undefined) {
        throw new InputError('citation', '引述 ' + link.id + ' 锚定的出处原文不存在');
      }
      if (record.text.slice(at.start, at.end) !== link.quote) {
        throw new InputError('citation', '引述 ' + link.id + ' 与出处原文位置不一致');
      }
    }
    if (link.origin.kind === 'interview') {
      if (!interviews.has(link.origin.id)) {
        throw new InputError('citation', '引述 ' + link.id + ' 的原始访谈不存在');
      }
    } else if (!records.has(link.origin.id)) {
      throw new InputError('citation', '引述 ' + link.id + ' 的原始出处不存在');
    }
    if (link.rebuttal === true && link.stance !== 'negated') {
      throw new InputError('citation', '引述 ' + link.id + ' 标记为反驳但立场不是 negated');
    }
  }
}
