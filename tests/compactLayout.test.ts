import { expect, it } from 'vitest';
import { DEFAULT_LAYOUT } from '../src/model';
import { compactLayout, sameLayout } from '../src/lib/compactLayout';

it('compact layout never increases a smaller setting or widens inherited margins', () => {
  const tight = { ...DEFAULT_LAYOUT, marginTop: 1, marginHorizontal: 12, fontSize: 8, lineHeight: 1.2,
    titleTopGap: 0, sectionGap: 0, titleGap: 0 };
  expect(compactLayout(tight)).toEqual(tight);
  const layout = { ...tight, marginRight: 42, contentIndent: 8, titleTopGap: 3 };
  const compact = compactLayout(layout);
  expect(compact).toEqual({ ...layout, marginRight: 22, titleTopGap: 0 });
  expect(sameLayout(layout, compact)).toBe(false);
  expect(sameLayout(compact, compactLayout(compact))).toBe(true);
});
