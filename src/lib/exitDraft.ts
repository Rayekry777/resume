import type { ResumeDocument } from '../model';
import { validateResumeDocument } from './storage';
import { MAX_MARKDOWN_LENGTH } from './limits';

const legacyKey = (id: string) => 'resume:pending-exit:' + id;
const key = (id: string) => 'resume:exit-draft-v2:' + id;
// Older builds automatically save pending-exit records whose originals are gone.
// Never put a draft awaiting the user's decision in that namespace.
const detachedKey = (id: string) => 'resume:awaiting-decision:' + id;

/** An oversized source is editable but may never pass the persistent storage validator. */
function parseExitRecord(value:string): ResumeDocument {
  const raw = JSON.parse(value);
  if (raw?.editorMode === 'markdown' && typeof raw.markdownSource === 'string' && raw.markdownSource.length > MAX_MARKDOWN_LENGTH) {
    const {markdownSource,...base}=raw;
    return {...validateResumeDocument(base),markdownSource};
  }
  return validateResumeDocument(raw);
}

export function rememberDetachedDraft(document: ResumeDocument): boolean {
  forgetExitDraft(document.id);
  try { sessionStorage.setItem(detachedKey(document.id),JSON.stringify(document)); return true; }
  catch { return false; }
}

export function readDetachedDraft(id: string): ResumeDocument | undefined {
  try {
    const value = sessionStorage.getItem(detachedKey(id));
    if (!value) return;
    const draft = parseExitRecord(value);
    if (draft.id === id && !draft.deletedAt) return draft;
  } catch { /* Storage may be unavailable. */ }
}

export function forgetDetachedDraft(id: string): void {
  forgetExitDraft(id);
  try { sessionStorage.removeItem(detachedKey(id)); } catch { /* Session storage may be unavailable. */ }
}

// Only used while leaving the page. A refresh can cancel a pending IndexedDB
// transaction even after the browser has dispatched its final lifecycle event.
export function rememberExitDraft(document: ResumeDocument): boolean {
  try {
    sessionStorage.setItem(key(document.id), JSON.stringify(document));
    sessionStorage.removeItem(legacyKey(document.id));
    return true;
  }
  catch { return false; /* The ordinary save and browser's unsaved-changes prompt still apply. */ }
}

export function forgetExitDraft(id: string): void {
  try { sessionStorage.removeItem(key(id)); sessionStorage.removeItem(legacyKey(id)); } catch { /* Session storage may be unavailable. */ }
}

export function readExitDraft(id: string, stored?: ResumeDocument): ResumeDocument | undefined {
  try {
    const raw = sessionStorage.getItem(key(id)) ?? sessionStorage.getItem(legacyKey(id));
    if (!raw) return;
    const draft = parseExitRecord(raw);
    if (draft.id !== id || draft.deletedAt) return;
    if (stored) {
      const committed = validateResumeDocument(stored);
      // Validation rebuilds the data in a stable order. A final save may have
      // committed the draft while the browser was already navigating away.
      if (JSON.stringify({ ...committed, updatedAt: draft.updatedAt, revision: draft.revision, deletedAt: undefined }) === JSON.stringify(draft)) {
        forgetExitDraft(id);
        return;
      }
    }
    return draft;
  } catch { return; }
}
