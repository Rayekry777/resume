import type { ResumeDocument, ResumeSection } from '../model';
import { exportSectionLines, getMarkdownSource, markdownSectionInfo, updateMarkdownSource } from './markdown';
import { closesMarkdownFence, markdownFence } from './markdownDelimiters';
import { markdownLineEnding, type MarkdownSourceRegion } from './markdownSource';

export interface MarkdownModule {
  section: ResumeSection;
  blocks: MarkdownSourceRegion[];
}

/** A generated block represents one item, while a legacy block may contain several. */
export function markdownModules(document: ResumeDocument, blocks: MarkdownSourceRegion[]): MarkdownModule[] {
  const groups = new Map<string, MarkdownModule>();
  const sections = new Map(document.sections.map(section => [section.id, section]));
  const ids = blocks.map(block => block.type === 'heading' ? undefined : block.fields.find(field => field.key === 'sectionId')?.value);
  const identified = new Set(ids);
  for (const block of blocks) {
    const id = ids[block.index];
    const { type, title } = block.type === 'heading' ? markdownSectionInfo(block.title) : markdownSectionInfo(block.type, block.title);
    const section = id ? sections.get(id) : document.sections.find(entry => !identified.has(entry.id) && entry.type === type && entry.title === title);
    // Unfinished drafts keep editable cards. Their ranges must not be used
    // to move or delete sections in the previous valid projection.
    const target = section ?? { id: 'draft-' + block.index, title, type, items: [], visible: true, pageBreakBefore: false };
    if (!groups.has(target.id)) groups.set(target.id, { section: target, blocks: [] });
    groups.get(target.id)!.blocks.push(block);
  }
  return [...groups.values()];
}

interface Span { start: number; end: number }
interface ItemSpan extends Span {
  deleteRange?: Span;
  syntax?: 'heading' | 'field';
}
const stale = '模块或条目已变化，请核对源码后重新选择。';
const ambiguous = '无法确定条目边界，请在源码模式下调整。';

/** Rewrite the occupied ranges only, keeping comments, BOM and the absence
 * of a final newline in their original positions. */
function reorder(source: string, before: Span[], after: Span[]) {
  let result = '', cursor = 0;
  for (const [index, span] of before.entries()) {
    const next = after[index];
    const eol = source.slice(span.start, span.end).match(/(?:\r\n|\r|\n)$/)?.[0] ?? '';
    result += source.slice(cursor, span.start) + source.slice(next.start, next.end).replace(/(?:\r\n|\r|\n)$/, '') + eol;
    cursor = span.end;
  }
  return result + source.slice(cursor);
}

function legacyItems(source: string, block: MarkdownSourceRegion): ItemSpan[] {
  const names = new Set(block.fields.filter(field => /^(name|school|company|organization|title)$/i.test(field.key)).map(field => field.start));
  const starts: number[] = [];
  let fence: string | undefined;
  const body = source.slice(block.contentStart, block.contentEnd);
  for (const match of body.matchAll(/[^\r\n]+/g)) {
    const line = match[0], offset = block.contentStart + match.index!;
    if (fence) {
      if (closesMarkdownFence(line, fence)) fence = undefined;
      continue;
    }
    fence = markdownFence(line);
    const heading = block.type === 'heading' && /^###\s+\S/.test(line);
    if (heading || names.has(offset + line.search(/\S/))) starts.push(offset);
  }
  if (!starts.length) return [block];
  return starts.map((start, i) => ({
    start, end: starts[i + 1] ?? block.contentEnd,
    syntax: source.startsWith('###', start) ? 'heading' : 'field',
    // Swap only the item text across repeated legacy blocks of the same
    // section. Delete the enclosing block too if its last item is removed.
    deleteRange: starts.length === 1 ? block : undefined,
  }));
}

export interface OutlineAction {
  sectionId: string;
  itemId?: string;
  direction: -1 | 1 | 'delete';
}

function shift<T>(items: T[], index: number, direction: -1 | 1): T[] {
  const result = items.slice(), target = index + direction;
  if (index < 0 || !result[target]) throw new Error(stale);
  [result[index], result[target]] = [result[target], result[index]];
  return result;
}

/** Both the desktop cards and the drawer use this exact, source-bound operation. */
export function editOutline(document: ResumeDocument, modules: MarkdownModule[], action: OutlineAction) {
  const source = getMarkdownSource(document);
  const index = modules.findIndex(group => group.section.id === action.sectionId);
  if (index < 0) throw new Error(stale);
  const { section, blocks } = modules[index];
  const { direction } = action;
  let next: string, base = document;
  if (!action.itemId) {
    if (direction === 'delete') {
      next = source;
      for (const block of blocks.slice().reverse()) next = next.slice(0, block.start) + next.slice(block.end);
    } else {
      const ranges = modules.flatMap(group => group.blocks).sort((a, b) => a.start - b.start);
      next = reorder(source, ranges, shift(modules, index, direction).flatMap(group => group.blocks));
    }
  } else {
    const itemIndex = section.items.findIndex(item => item.id === action.itemId);
    if (itemIndex < 0) throw new Error(stale);
    const ranges: ItemSpan[] = blocks.length === section.items.length ? blocks : blocks.flatMap(block => legacyItems(source, block));
    if (ranges.length !== section.items.length) throw new Error(ambiguous);
    let items = section.items;
    if (direction === 'delete') {
      items = items.filter(item => item.id !== action.itemId);
      const range = ranges[itemIndex].deleteRange ?? ranges[itemIndex];
      let empty = items.length ? '' : exportSectionLines({ ...section, items }).join(markdownLineEnding(source));
      if (range.end === source.length && !/[\r\n]$/.test(source)) empty = empty.trimEnd();
      next = source.slice(0, range.start) + empty + source.slice(range.end);
    } else {
      const target = ranges[itemIndex + direction];
      if (!target || ranges[itemIndex].syntax !== target.syntax) throw new Error(ambiguous);
      items = shift(items, itemIndex, direction);
      next = reorder(source, ranges, shift(ranges, itemIndex, direction));
    }
    // Old sources do not carry item IDs. Give the parser the intended order
    // so a subsequent edit still addresses the moved entry.
    base = { ...document, sections: document.sections.map(value => value.id === section.id ? { ...value, items } : value) };
  }
  const result = updateMarkdownSource(base, next);
  if (result.previewStale) throw new Error(ambiguous);
  if (action.itemId) {
    const expected = base.sections.find(entry => entry.id === section.id)?.items ?? [];
    const actual = result.document.sections.find(entry => entry.id === section.id)?.items;
    if (!actual || expected.length !== actual.length ||
        expected.some((item, i) => item.id !== actual[i].id || item.title !== actual[i].title)) throw new Error(ambiguous);
  }
  return result.document;
}
