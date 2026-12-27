import { resolve } from 'node:path';
import { renderToBuffer } from '@react-pdf/renderer';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { beforeAll, expect, it } from 'vitest';
import { switchEditingView } from '../src/lib/markdown';
import { ADDITIONAL_TEMPLATES } from '../src/markdownTemplates';
import { prepareResumeWrapping, registerResumeFonts, ResumePdf } from '../src/pdf/ResumePdf';
import { bulletText, createResume, newItem, newSection } from '../src/sample';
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
  for (const template of templates) {
    const form = applyResumeTemplate(base, template.id, 'visual');
    let reference: string[] | undefined;
    for (const document of [form, switchEditingView(form)]) {
      const label = template.id + ' ' + document.editorMode;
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
          expect(body,label).toContain(compact(expected));
        }
        if (reference) expect(pages,label).toEqual(reference);
        reference = pages;
      } finally { await task.destroy(); }
    }
  }
}, 120000);
