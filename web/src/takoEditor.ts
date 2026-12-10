// The Text panel's editor (api.md §16.4a): CodeMirror 6 with line numbers, `.tako` colours, undo, and the server's
// problems as lint markers. Loaded with import() when the Text panel first opens, so the canvas never waits for it.
// Colours are `tok-*` classes and CSS variables only (index.css), so light and dark both work.
import { EditorState, RangeSet, StateEffect, StateField, type Range } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, gutter, keymap, lineNumbers } from '@codemirror/view';
import { StreamLanguage, syntaxHighlighting, type StringStream } from '@codemirror/language';
import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands';
import { lintGutter, setDiagnostics, type Diagnostic } from '@codemirror/lint';
import { classHighlighter } from '@lezer/highlight';
import type { Problem } from './contract';

/** The reserved words (syntax.md §2). */
const KEYWORDS = new Set([
  'pipeline', 'start', 'agent', 'skill', 'stage', 'run', 'gate', 'use', 'loop', 'parallel', 'optional', 'interactive',
  'until', 'max', 'when', 'is', 'not', 'skip', 'conductor',
]);
/** The words a block's or pipeline's own name follows. */
const NAMES_NEXT = new Set(['pipeline', 'stage', 'gate', 'run', 'use']);

interface TakoState { inText: boolean; nameNext: boolean }

/** Up to the closing quote, or the end of the line; `\"`, `\\` and `\n` stay inside. */
function readText(stream: StringStream, state: TakoState): string {
  while (!stream.eol()) {
    const c = stream.next();
    if (c === '\\') stream.next();
    else if (c === '"') {
      state.inText = false;
      break;
    }
  }
  return 'string';
}

/** `.tako` colours (api.md §16.4a): reserved words, the name a block declares, texts over lines, comments, `<-`. */
export const takoLanguage = StreamLanguage.define<TakoState>({
  name: 'tako',
  startState: () => ({ inText: false, nameNext: false }),
  token(stream, state) {
    if (state.inText) return readText(stream, state);
    if (stream.eatSpace()) return null;
    if (stream.peek() === '#') {
      stream.skipToEnd();
      return 'comment';
    }
    if (stream.eat('"')) {
      state.inText = true;
      return readText(stream, state);
    }
    if (stream.match('<-')) return 'operator';
    const word = stream.match(/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*/);
    if (word && typeof word === 'object') {
      if (KEYWORDS.has(word[0])) {
        state.nameNext = NAMES_NEXT.has(word[0]);
        return 'keyword';
      }
      const declares = state.nameNext;
      state.nameNext = false;
      return declares ? 'variableName.definition' : null;
    }
    stream.next();
    state.nameNext = false;
    return null;
  },
});

// ---- While the 409 prompt shows: the lines where the file on disk differs from what was typed (api.md §16.4) ----

const setDiffers = StateEffect.define<number[]>();
/** The typed lines (from 1) that differ from the disk; empty when there is no 409 prompt. */
const differs = StateField.define<number[]>({
  create: () => [],
  update: (lines, tr) => tr.effects.reduce((v, e) => (e.is(setDiffers) ? e.value : v), lines),
});
class DiffersMarker extends GutterMarker {
  override toDOM() {
    const mark = document.createElement('span');
    mark.textContent = '≠';
    mark.title = 'The file on disk differs here';
    return mark;
  }
}
const differsMarker = new DiffersMarker();
const differsLine = Decoration.line({ class: 'cm-takoDiffers' });
/** Each marked line's start, in this text. */
const differsAt = (state: EditorState): number[] =>
  [...new Set(state.field(differs).filter((n) => n <= state.doc.lines).map((n) => state.doc.line(n).from))];
const differsMarks = [
  differs,
  EditorView.decorations.compute([differs, 'doc'], (state) =>
    Decoration.set(differsAt(state).map((from): Range<Decoration> => differsLine.range(from)))),
  gutter({
    class: 'cm-takoDiffersGutter',
    markers: (view) => RangeSet.of(differsAt(view.state).map((from) => differsMarker.range(from))),
  }),
];

/** Marks `lines` (from 1) as differing from the disk; [] clears them. */
export function showDiffers(view: EditorView, lines: readonly number[]): void {
  view.dispatch({ effects: setDiffers.of([...lines]) });
}

/** The lines marked now (tests read the state: jsdom draws nothing). */
export const differsShown = (state: EditorState): readonly number[] => state.field(differs, false) ?? [];

/** Only CSS variables: index.css sets them for light and dark. Shared with the Files tab's viewer (fileEditor.ts). */
export const theme = EditorView.theme({
  '&': { height: '100%', color: 'var(--text)', backgroundColor: 'var(--surface)', fontSize: '13px' },
  '&.cm-focused': { outline: '1px solid var(--accent)' },
  '.cm-scroller': { fontFamily: 'var(--mono)', lineHeight: '1.5' },
  '.cm-selectionLayer .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
    background: 'var(--sel)',
  },
  '.cm-content': { caretColor: 'var(--text)' },
  '.cm-gutters': { backgroundColor: 'var(--surface-sunk)', color: 'var(--text-muted)', borderRight: '1px solid var(--line)' },
  // A problem: "!" in the gutter and the whole line underlined, so it reads without colour too.
  '.cm-lint-marker': { content: 'normal', width: 'auto', height: 'auto' },
  '.cm-lint-marker-error::before': { content: '"!"', color: 'var(--error)', fontWeight: '700' },
  '.cm-lintRange-error': {
    backgroundImage: 'none', textDecoration: 'underline wavy var(--error)', textDecorationSkipInk: 'none', textUnderlineOffset: '3px',
  },
  // A line where the disk differs: a bar at its left and "≠" in its own gutter, so it reads without colour too.
  '.cm-takoDiffers': { backgroundColor: 'var(--need-bg)', boxShadow: 'inset 3px 0 0 var(--need)' },
  '.cm-takoDiffersGutter .cm-gutterElement': { color: 'var(--waiting)', fontWeight: '700', padding: '0 2px' },
  '.cm-tooltip': { backgroundColor: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--line)' },
  '.cm-diagnostic-error': { borderLeft: '4px solid var(--error)' },
});

/** The editor in `parent`, holding `doc`. `changed`: the text after each change; `blur`: the editor lost focus. */
export function createTakoEditor(parent: HTMLElement, doc: string, on: { changed: (text: string) => void; blur: () => void }): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        lineNumbers(),
        lintGutter(),
        differsMarks,
        history(),
        keymap.of([...defaultKeymap, ...historyKeymap]),
        takoLanguage,
        syntaxHighlighting(classHighlighter),
        EditorView.lineWrapping,
        theme,
        EditorView.contentAttributes.of({ 'aria-label': 'Text of the pipeline' }),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) on.changed(u.state.doc.toString());
        }),
        EditorView.domEventHandlers({ blur: () => on.blur() }),
      ],
    }),
  });
}

/** The one change that turns `from` into `to`: what differs between their common start and common end. */
export function textChange(from: string, to: string): { from: number; to: number; insert: string } {
  let start = 0;
  while (start < from.length && start < to.length && from[start] === to[start]) start++;
  let end = 0;
  while (end < from.length - start && end < to.length - start && from[from.length - 1 - end] === to[to.length - 1 - end]) end++;
  return { from: start, to: from.length - end, insert: to.slice(start, to.length - end) };
}

/** Takes the server's text in one transaction, changing only what differs, as its own undo step: undo goes back past it
 *  to what was typed, never half of it. */
export function replaceText(view: EditorView, text: string): void {
  const now = view.state.doc.toString();
  if (now !== text) view.dispatch({ changes: textChange(now, text), annotations: isolateHistory.of('full') });
}

/** The problems with a line in this file, each over its whole line (api.md §16.4a). Lines past the end mark the last. */
export function diagnosticsOf(state: EditorState, problems: readonly Problem[], file: string): Diagnostic[] {
  return problems.flatMap((p) => {
    if (p.line === null || p.file !== file) return [];
    const line = state.doc.line(Math.min(Math.max(p.line, 1), state.doc.lines));
    return [{ from: line.from, to: line.to, severity: 'error' as const, message: p.message, source: p.check }];
  });
}

export function showProblems(view: EditorView, problems: readonly Problem[], file: string): void {
  view.dispatch(setDiagnostics(view.state, diagnosticsOf(view.state, problems, file)));
}

/** The cursor at the start of `line`, in view, and the focus in the editor. */
export function goToLine(view: EditorView, line: number): void {
  const at = view.state.doc.line(Math.min(Math.max(line, 1), view.state.doc.lines));
  view.dispatch({ selection: { anchor: at.from }, scrollIntoView: true });
  view.focus();
}
