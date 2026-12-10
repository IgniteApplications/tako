// The Files tab's viewer (api.md §49.8): the builder's CodeMirror, read only, with line numbers, Cmd+F and a language by
// extension. Loaded with import() when the first file opens; each language pack is its own chunk, loaded on first use.
import { Compartment, EditorState, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, keymap, lineNumbers, type DecorationSet } from '@codemirror/view';
import { syntaxHighlighting } from '@codemirror/language';
import { search, searchKeymap } from '@codemirror/search';
import { classHighlighter } from '@lezer/highlight';
import { takoLanguage, theme } from './takoEditor';
import type { Language } from './files';

/** Each language's pack, loaded the first time a file of it opens (api.md §49.8). `.tako` is the builder's own. */
export function loadLanguage(lang: Language): Promise<Extension> {
  switch (lang) {
    case 'tako': return Promise.resolve(takoLanguage);
    case 'javascript': return import('@codemirror/lang-javascript').then((m) => m.javascript());
    case 'jsx': return import('@codemirror/lang-javascript').then((m) => m.javascript({ jsx: true }));
    case 'typescript': return import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true }));
    case 'tsx': return import('@codemirror/lang-javascript').then((m) => m.javascript({ typescript: true, jsx: true }));
    case 'json': return import('@codemirror/lang-json').then((m) => m.json());
    case 'markdown': return import('@codemirror/lang-markdown').then((m) => m.markdown());
    case 'css': return import('@codemirror/lang-css').then((m) => m.css());
    case 'html': return import('@codemirror/lang-html').then((m) => m.html());
    case 'python': return import('@codemirror/lang-python').then((m) => m.python());
    case 'yaml': return import('@codemirror/lang-yaml').then((m) => m.yaml());
  }
}

// ---- The marked line and match (a search result opened at its line) ----

const setMark = StateEffect.define<{ line: number; from: number; to: number } | null>();
const markLine = Decoration.line({ class: 'cm-filesLine' });
const markMatch = Decoration.mark({ class: 'cm-filesMatch' });
const marks = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(set, tr) {
    for (const e of tr.effects) {
      if (!e.is(setMark)) continue;
      if (e.value === null) return Decoration.none;
      const { line, from, to } = e.value;
      const at = tr.state.doc.line(line);
      const ranges = [markLine.range(at.from)];
      if (to > from) ranges.push(markMatch.range(at.from + from, at.from + to));
      return Decoration.set(ranges);
    }
    return set.map(tr.changes);
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** The marked line has a bar at its left and the match a box around it: both read without colour. */
const viewerTheme = EditorView.theme({
  '.cm-filesLine': { boxShadow: 'inset 3px 0 0 var(--text-muted)', backgroundColor: 'var(--hover)' },
  '.cm-filesMatch': { outline: '1px solid var(--text)', borderRadius: '2px' },
  '.cm-panels': { backgroundColor: 'var(--surface-sunk)', color: 'var(--text)', borderColor: 'var(--line)' },
});

/** A read-only view of `text` in `parent` (api.md §49.8): `EditorState.readOnly` and `EditorView.editable` false, so
 *  nothing can be typed; the content still takes the focus, so Cmd+F works. */
export function createFileView(parent: HTMLElement, text: string, label: string): { view: EditorView; language: Compartment } {
  const language = new Compartment();
  const view = new EditorView({
    parent,
    state: EditorState.create({
      doc: text,
      extensions: [
        lineNumbers(),
        EditorState.readOnly.of(true),
        EditorView.editable.of(false),
        search({ top: true }),
        keymap.of(searchKeymap),
        language.of([]),
        syntaxHighlighting(classHighlighter),
        marks,
        theme,
        viewerTheme,
        EditorView.contentAttributes.of({ tabindex: '0', 'aria-label': label, 'aria-readonly': 'true' }),
      ],
    }),
  });
  return { view, language };
}

/** The view's text replaced by `text` (a file read again or another file), the mark cleared. */
export function showText(view: EditorView, text: string): void {
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, effects: setMark.of(null) });
}

/** `line` (from 1) marked and, unless `scroll` is false, scrolled into view, with columns `from` to `to` of it boxed (a
 *  search match). */
export function showLine(view: EditorView, line: number, from = 0, to = 0, scroll = true): void {
  const n = Math.min(Math.max(line, 1), view.state.doc.lines);
  const len = view.state.doc.line(n).length;
  const a = Math.min(Math.max(from, 0), len);
  const b = Math.min(Math.max(to, a), len);
  const mark = setMark.of({ line: n, from: a, to: b });
  view.dispatch({ effects: scroll ? [mark, EditorView.scrollIntoView(view.state.doc.line(n).from, { y: 'center' })] : [mark] });
}

/** The start of the first line in view, as a document position: where the view is scrolled to. */
export function topOf(view: EditorView): number {
  return view.lineBlockAtHeight(view.scrollDOM.scrollTop - view.documentPadding.top).from;
}

/** The view scrolled so the line holding `pos` is at its top (a Files tab shown again). */
export function scrollToTop(view: EditorView, pos: number): void {
  view.dispatch({ effects: EditorView.scrollIntoView(Math.min(Math.max(pos, 0), view.state.doc.length), { y: 'start' }) });
}

/** The lines marked now, for tests (jsdom draws nothing). */
export function markedLine(state: EditorState): number | null {
  const iter = state.field(marks).iter();
  return iter.value === null ? null : state.doc.lineAt(iter.from).number;
}
