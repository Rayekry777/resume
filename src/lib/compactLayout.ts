import type { ResumeLayout } from '../model';

/** Never widen a legacy page whose left/right margins inherit the shared value. */
export function compactLayout(layout: ResumeLayout): ResumeLayout {
  const compact = { ...layout };
  compact.fontSize = Math.min(layout.fontSize, 10.5);
  compact.lineHeight = Math.min(layout.lineHeight, 1.35);
  compact.marginTop = Math.min(layout.marginTop, 20);
  compact.marginHorizontal = Math.min(layout.marginHorizontal, 22);
  if (layout.marginLeft !== undefined) compact.marginLeft = Math.min(layout.marginLeft, 22);
  if (layout.marginRight !== undefined) compact.marginRight = Math.min(layout.marginRight, 22);
  if (layout.titleTopGap) compact.titleTopGap = 0;
  compact.sectionGap = Math.min(layout.sectionGap, 4);
  compact.titleGap = Math.min(layout.titleGap, 5);
  return compact;
}

export function sameLayout(a: ResumeLayout, b: ResumeLayout): boolean {
  return (Object.keys({ ...a, ...b }) as (keyof ResumeLayout)[]).every(key => a[key] === b[key]);
}
