import { useState } from 'react';
import { compactLayout, sameLayout } from '../lib/compactLayout';
import type { ResumeDocument, ResumeLayout } from '../model';
import { usePdfInput } from '../pdf/usePdfInput';

type Trial = { source: ResumeDocument; candidate: ResumeDocument; pages: number };
type Undo = { template: string; original: ResumeLayout; compact: ResumeLayout };

export function useCompactPreview(
  resume: ResumeDocument, stale: boolean, changeLayout: (layout: ResumeLayout) => void,
) {
  const source = usePdfInput(resume)!;
  const [trial, setTrial] = useState<Trial | null>(null);
  const [undo, setUndo] = useState<Undo | null>(null);
  // Keep a preview through autosave, discard it immediately on a real edit.
  if (trial && (source !== trial.source || stale)) setTrial(null);
  if (undo && (undo.template !== source.templateId || !sameLayout(source.layout, undo.compact))) setUndo(null);

  function preview(pages: number) {
    const layout = compactLayout(source.layout);
    if (sameLayout(layout, source.layout)) return false;
    setTrial({ source, candidate: { ...source, layout }, pages });
    return true;
  }
  function apply(pages: number) {
    if (!trial || !pages || pages > trial.pages) return;
    setUndo({ template: source.templateId, original: source.layout, compact: trial.candidate.layout });
    changeLayout(trial.candidate.layout);
    setTrial(null);
  }
  function revert() {
    if (undo) changeLayout(undo.original);
    setUndo(null);
  }
  return { trial, preview, apply, cancel: () => setTrial(null), canRevert: !!undo, revert };
}
