import { resolve } from 'node:path';
import { renderToBuffer } from '@react-pdf/renderer';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, expect, it } from 'vitest';
import { switchEditingView } from '../src/lib/markdown';
import { ADDITIONAL_TEMPLATES } from '../src/markdownTemplates';
import { prepareResumeWrapping, registerResumeFonts, ResumePdf } from '../src/pdf/ResumePdf';
import { bulletText, createResume, newItem, newSection, richText } from '../src/sample';
import type { ResumeDocument, SectionType } from '../src/model';
import { applyResumeTemplate, TEMPLATES } from '../src/templates';

beforeAll(() => {
  const font = (file: string) => resolve('public/fonts/Chinese-' + file);
  registerResumeFonts({ regular:font('Regular.ttf'), bold:font('Bold.ttf'),
    italic:font('Italic.woff'), boldItalic:font('BoldItalic.woff') });
});

const compact = (text: string) => text.replace(/[\s\u200b\u00ad]/gu, '');

it.each([1,16,43])('preserves %i list rows across all templates in both editing modes', async size => {
  const base = createResume('neat', false);
  base.profile.name = '龚昱鑫';
  base.profile.email = 'demo@example.org';
  const notes = Array.from({ length:size }, (_,i) =>
    `第${i+1}条，完成 React 项目端到端核验（A/B），覆盖数据导入和自动保存，验收记录可在本机浏览。`);
  base.sections = [
    { ...newSection('education'), items:[newItem({ title:'教育样例' })] },
    { ...newSection('project'), items:[newItem({ title:'跨页样例', description:bulletText(notes) })] },
  ];
  const templates = [...TEMPLATES, ...ADDITIONAL_TEMPLATES];
  expect(new Set(templates.map(t=>t.id)).size).toBe(37);
  // Switching the editor retains the source typography. Exercise the separate
  // 700px blue Markdown layout as well as the 689px original.
  const forms = templates.map(template => applyResumeTemplate(base, template.id, 'visual'));
  forms.push(applyResumeTemplate(base, 'neat', 'markdown'));
  for (const form of forms) {
    let reference: string[] | undefined;
    for (const document of [form, switchEditingView(form)]) {
      const label = [form.templateId, form.presentationMode, document.editorMode ?? 'visual'].join(' ');
      await prepareResumeWrapping(document);
      const bytes = await renderToBuffer(<ResumePdf document={document}/>);
      const task = getDocument({ data:new Uint8Array(bytes) });
      try {
        const pdf = await task.promise;
        const pages:string[] = [];
        for (let number=1; number<=pdf.numPages; number++) {
          const page = await pdf.getPage(number);
          const { width,height } = page.getViewport({scale:1});
          const runs = (await page.getTextContent()).items.filter(item=>'str' in item);
          const text = compact(runs.map(item=>item.str).join(''));
          expect(text, label + ' blank page ' + number).not.toBe('');
          const overflow = runs.filter(({str,transform:[,,,,x,y],width:w})=>
            str.trim() && (x < -1 || x+w > width+1 || y < -1 || y > height+1));
          expect(overflow, label + ' bounds on page ' + number).toEqual([]);
          pages.push(text);
        }
        const body = pages.join('');
        for (const expected of [base.profile.name,'教育样例','跨页样例',...notes]) {
          expect(body.split(compact(expected)).length - 1, label + ' copies of ' + expected).toBe(1);
        }
        if (reference) expect(pages,label).toEqual(reference);
        reference = pages;
      } finally { await task.destroy(); }
    }
  }
}, 120000);

async function readPages(document: ResumeDocument) {
  await prepareResumeWrapping(document);
  const bytes = await renderToBuffer(<ResumePdf document={document} />);
  const task = getDocument({ data: new Uint8Array(bytes) });
  try {
    const pdf = await task.promise;
    return await Promise.all(Array.from({ length: pdf.numPages }, async (_, i) => {
      const page = await pdf.getPage(i + 1);
      const { items } = await page.getTextContent();
      return items.flatMap(item => 'str' in item && item.str.trim()
        ? [{ text: item.str, x: item.transform[4], y: page.view[3] - item.transform[5] }] : []);
    }));
  } finally { await task.destroy(); }
}

const rows = (key: string, count: number) => newItem({
  title: key + '项目',
  description: richText(Array.from({ length: count }, (_, i) => key + i).join('\n')),
});

it.each([
  ['md-clear', 49], ['md-premium', 80],
] as const)('only carries real overflow to the next page in %s', async (id, offset) => {
  const document = createResume(id, false);
  // Position the last line close enough to the foot that an extra 6px
  // margin would move the entire second entry to the next page.
  document.layout.marginTop += offset;
  const items = [rows('甲', 16), rows('乙', 15)];
  document.sections = [{ ...newSection('project'), items }];
  const pages = await readPages(document);
  expect(pages).toHaveLength(1);
  expect(pages[0].at(-1)?.text).toBe('乙14');
  expect(pages[0].at(-1)!.y).toBeGreaterThan(811);
  items[1] = rows('乙', 16);
  const extended = await readPages(document);
  expect(extended).toHaveLength(2);
  expect(extended[0].at(-1)?.text).toBe('乙14');
  expect(extended[1].map(run => run.text)).toEqual(['乙15']);
});

it('keeps the last ordinary line without reserving space for an absent entry', async () => {
  const document = createResume('neat', false);
  document.layout.marginTop += 31;
  document.sections = [{ ...newSection('project'), items: [rows('甲', 36)] }];
  const pages = await readPages(document);
  expect(pages).toHaveLength(1);
  expect(pages[0].at(-1)?.text).toBe('甲35');
  expect(pages[0].at(-1)!.y).toBeGreaterThan(833);
});

it.each([
  ['graduate', 'education', 27], ['md-fresh', 'skill', 34], ['md-graduate-modern', 'education', 36],
] as const)('removes only trailing placeholders in each column of %s', async (id, type: SectionType, count) => {
  const document = createResume(id, false);
  const tail = rows('甲', count);
  const side = { ...newSection(type), items: [tail] };
  const main = { ...newSection('project'), items: [rows('乙', 1)] };
  document.sections = [side, main];
  const original = await readPages(document);
  expect(original).toHaveLength(1);
  tail.description.content!.push({ type: 'paragraph' }, { type: 'paragraph' }, { type: 'paragraph' });
  side.items.push(newItem());
  const source = structuredClone(document);
  expect(await readPages(document)).toEqual(original);
  expect(document).toEqual(source);
  // The same empty paragraphs before real text are intentional spacing.
  side.items.push(rows('丙', 1));
  const extended = await readPages(document);
  expect(extended).toHaveLength(2);
  expect(extended[1].at(-1)?.text).toBe('丙0');
  expect(extended[1].at(-1)!.x).toBeCloseTo(original[0].find(run => run.text === '甲0')!.x, 2);
});

it.each([
  ['neat', 'visual', 15], ['neat', 'markdown', 15], ['graduate', 'visual', 5],
  ['md-classic', 'markdown', 5], ['md-premium', 'markdown', 5],
] as const)('keeps wrapped module titles above the next content in %s %s', async (id, mode, repeat) => {
  const document = applyResumeTemplate(createResume('neat', false), id, mode);
  const title = '自定义标题'.repeat(repeat);
  document.sections = [
    { ...newSection('education'), title, items: [rows('甲', 1)] },
    { ...newSection('project'), items: [rows('乙', 1)] },
  ];
  const [page] = await readPages(document);
  const heading = page.filter(run => /^[自定义标题]+$/.test(run.text));
  expect(heading.map(run => run.text).join('')).toBe(title);
  expect(heading.length).toBeGreaterThan(1);
  const next = id === 'md-classic' || id === 'md-premium' ? '项目经历' : '甲项目';
  expect(page.find(run => run.text === next)!.y - heading.at(-1)!.y).toBeGreaterThan(12);
});

it('does not print labels or reserve icon space for unfilled custom profile fields', async () => {
  for (const id of ['md-classic', 'neat', 'graduate']) {
    const document = createResume(id, false);
    document.profile.extraFields = [{ key: 'degree', label: '学历', value: '本科' }];
    const original = await readPages(document);
    document.profile.extraFields.unshift(
      { key: 'expectedSalary', label: '期望薪资', value: '' },
      { key: 'age', label: '年龄', value: '  ' },
    );
    expect(await readPages(document), id).toEqual(original);
    const text = compact(original.flat().map(run => run.text).join(''));
    expect(text).toContain(id === 'md-classic' ? '学历本科' : '本科');
  }
});
