import { expect, it } from 'vitest';
import { exportMarkdown, getMarkdownSource, getSourceStatus, parseMarkdown, renameResume, switchEditingView, updateMarkdownSource } from '../src/lib/markdown';
import { syncFormMarkdown } from '../src/lib/formMarkdown';
import { MAX_MARKDOWN_LENGTH } from '../src/lib/limits';
import { analyzeMarkdownSource, appendMarkdownBlock } from '../src/lib/markdownSource';
import { editOutline, markdownModules } from '../src/lib/markdownOutline';
import type { ResumeDocument } from '../src/model';
import { createResume, newItem, newSection } from '../src/sample';
import { validateResumeDocument } from '../src/lib/storage';

it('removes the last explicit extra while retaining fields that predate the source', () => {
  const extra = { key: 'school', label: '院校', value: '示例' };
  const header = '@[name](示例)\r\n';
  const doc = parseMarkdown(header + '@[profileExtra](' + JSON.stringify(extra) + ')\r\n').document;
  expect(doc.profile.extraFields).toEqual([extra]);
  const edited = updateMarkdownSource(doc, header).document;
  expect(edited.profile.extraFields ?? []).toEqual([]);
  expect(updateMarkdownSource(validateResumeDocument(edited), header + '\n').document.profile.extraFields ?? []).toEqual([]);
  expect(updateMarkdownSource({ ...doc, markdownSource: header }, header + '\n').document.profile.extraFields).toEqual([extra]);
});

it('retains nested lists and unaffected marks after editing another list entry', () => {
  const doc = createResume('neat', false);
  const styled = { type: 'paragraph', attrs: { indent: 1, textAlign: 'center' }, content: [
    { type: 'text', text: '有格式', marks: [{ type: 'underline' }, { type: 'textStyle', attrs: { color: '#123456' } }] },
  ] };
  const entry = (text: string) => ({ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
  const nested = { type: 'orderedList', attrs: { start: 3 }, content: [{ type: 'listItem', content: [styled] }, entry('待改')] };
  doc.sections = [{ ...newSection('project'), items: [newItem({ description: { type: 'doc', content: [
    { type: 'bulletList', content: [{ type: 'listItem', content: [styled, nested] }, entry('末尾')] },
  ] } })] }];
  const md = switchEditingView(doc);
  const source = getMarkdownSource(md).replace('待改', '已改');
  const next = updateMarkdownSource(md, source);
  const list = next.document.sections[0].items[0].description.content![0];
  expect(list.content).toHaveLength(2);
  expect(list.content![0].content).toEqual([styled, { ...nested, content: [nested.content[0], entry('已改')] }]);
  expect(exportMarkdown(next.document)).toBe(source);
  expect(parseMarkdown(source).document.sections[0].items[0].description.content![0].content).toHaveLength(2);
});

it('omits invalid empty text nodes from blank code blocks, retaining source bytes', () => {
  const source = '\uFEFF## 项目经历\r\n~~~\r\n\r\n~~~';
  const doc = parseMarkdown(source).document;
  expect(doc.sections[0].items[0].description.content).toEqual([{ type: 'codeBlock', content: [] }]);
  expect(exportMarkdown(doc)).toBe(source);
});

it('retains wrapped text and the old four-space first nested marker in one ordered list', () => {
  const source = '## 项目经验\n- 父项\n    1. 子项甲\n  2. 子项乙\n    补充说明\n- 末项';
  const doc = parseMarkdown(source).document;
  const blocks = doc.sections[0].items[0].description.content!;
  expect(blocks).toHaveLength(1);
  expect(blocks[0].content).toHaveLength(2);
  const list = blocks[0].content![0].content![1];
  expect(list.content).toHaveLength(2);
  expect(list.content![1].content![0].content).toEqual([
    { type: 'text', text: '子项乙' }, { type: 'hardBreak' }, { type: 'text', text: '补充说明' },
  ]);
  expect(exportMarkdown(doc)).toBe(source);
});

it('updates only the title metadata after an explicit rename, preserving line endings and body text', () => {
  const body = '# 小林\r\n## 项目经历\r\n- **工具**  \r\n';
  for (const header of ['', '@[documentTitle](旧名称)\r\n']) {
    const original = '\uFEFF' + header + body;
    const doc = parseMarkdown(original).document;
    expect(exportMarkdown(doc)).toBe(original);
    const next = renameResume(doc, '新版(开发)');
    const expected = '\uFEFF@[documentTitle](新版\\(开发\\))\r\n' + body;
    expect(exportMarkdown(next)).toBe(expected);
    const form = switchEditingView(doc);
    expect(exportMarkdown(syncFormMarkdown(form, renameResume(form, next.title)))).toBe(expected);
    expect(parseMarkdown(exportMarkdown(next)).document.title).toBe(next.title);
    const updated = syncFormMarkdown(next, { ...next, profile: { ...next.profile, name: '小李' } });
    expect(updated.markdownSource).toBe(expected.replace('# 小林', '# 小李'));
  }
});

it('keeps an oversize source downloadable, then recovers from a shorter edit', () => {
  const source = 'a'.repeat(MAX_MARKDOWN_LENGTH + 1);
  const doc = parseMarkdown('# 姓名').document;
  const next = updateMarkdownSource(doc, source).document;
  expect(getSourceStatus(next).previewStale).toBe(true);
  expect(exportMarkdown(next)).toBe(source);
  expect(exportMarkdown({ ...next, markdownExportTemplate: true, templateId: 'graduate' }) === source).toBe(true);
  expect(updateMarkdownSource(next, '# 新版').previewStale).toBe(false);
});

const outline = (doc: ResumeDocument) => markdownModules(doc, analyzeMarkdownSource(getMarkdownSource(doc)).blocks);
it.each([
  '## 项目经验\r\n### 甲\r\n正文甲\r\n### 乙\r\n正文乙',
  ':::project\r\n@[name](甲)\r\n正文甲\r\n@[name](乙)\r\n正文乙\r\n:::',
  ':::project\r\n@[name](甲)\r\n正文甲\r\n:::\r\n:::project\r\n@[name](乙)\r\n正文乙\r\n:::',
])('orders and deletes items in legacy source %s', raw => {
  const source = '\uFEFF# 姓名\r\n' + raw;
  const doc = parseMarkdown(source).document;
  const [section] = doc.sections, [a, b] = section.items;
  const moved = editOutline(doc, outline(doc), { sectionId: section.id, itemId: b.id, direction: -1 });
  expect(moved.sections[0].items).toEqual([b, a]);
  expect(moved.markdownSource?.startsWith('\uFEFF# 姓名\r\n')).toBe(true);
  expect(moved.markdownSource?.replace(/\r\n/g, '')).not.toContain('\n');
  expect(moved.markdownSource?.endsWith('\n')).toBe(false);
  const changed = updateMarkdownSource(moved, getMarkdownSource(moved).replace('正文乙','新内容')).document;
  const removed = editOutline(changed, outline(changed), { sectionId: section.id, itemId: a.id, direction: 'delete' });
  expect(removed.sections[0].items.map(item => item.title)).toEqual(['乙']);
  expect(removed.markdownSource).toContain('新内容');
  expect(removed.markdownSource).not.toContain('正文甲');
});

it('moves entries across repeated legacy blocks of the same module', () => {
  const source = ':::project\n@[name](甲)\n正文甲\n@[name](乙)\n正文乙\n:::\n:::project\n@[name](丙)\n正文丙\n:::';
  const doc = parseMarkdown(source).document;
  const [section] = doc.sections, [a,b,c] = section.items;
  const moved = editOutline(doc, outline(doc), { sectionId: section.id, itemId: c.id, direction: -1 });
  expect(moved.sections[0].items).toEqual([a,c,b]);
  expect(moved.markdownSource).toBe(source.replace(/乙|丙/g, char => char === '乙' ? '丙' : '乙'));
  const removed = editOutline(moved, outline(moved), { sectionId: section.id, itemId: b.id, direction: 'delete' });
  expect(removed.sections[0].items).toEqual([a,c]);
  expect(removed.markdownSource).not.toContain('正文乙');
});

it('keeps an explicitly added section distinct from a legacy section with the same name', () => {
  const doc = parseMarkdown('# 示例\n:::project\n@[name](旧)\n:::\n').document;
  const added = updateMarkdownSource(doc, appendMarkdownBlock(getMarkdownSource(doc), 'project', '项目经历', ['name'], true)).document;
  expect(added.sections).toHaveLength(2);
  const [original, extra] = added.sections;
  const moved = editOutline(added, outline(added), { sectionId: extra.id, direction: -1 });
  expect(moved.sections).toEqual([extra, original]);
  expect(outline(moved)).toHaveLength(2);
  const updated = syncFormMarkdown(moved, { ...moved, sections: [{ ...extra, title: '项目二' }, original] });
  expect(updated.markdownSource).toContain('@[name](旧)');
  const restored = editOutline(moved, outline(moved), { sectionId: original.id, direction: -1 });
  expect(restored.sections).toEqual(added.sections);
});
