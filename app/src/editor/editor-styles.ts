/** The editor's own styles, which follow the app's colours where it sets them and read well in light and dark alike. */
export const EDITOR_STYLES = `
/* Blockly layers its toolbox, scrollbars and minimap with z-index; isolating the editor keeps those layers inside it, so nothing of the editor draws over the page's own notices. */
.motes-editor {
  isolation: isolate;
  --motes-editor-height: 36rem;
  display: flex;
  flex-direction: column;
  gap: 0.5rem;
  min-height: 32rem;
  color: var(--text, CanvasText);
}
.motes-editor-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}
.motes-editor-bar [role="tablist"] {
  display: inline-flex;
  border: 1px solid var(--border, GrayText);
  border-radius: 0.4rem;
  /* Clipped rather than hidden, so focusing or scrolling to a block never scrolls the pane itself and slides the workspace under the tools. */
  overflow: clip;
}
.motes-editor-bar [role="tab"],
.motes-editor-tools button,
.motes-editor-bar select {
  font: inherit;
  padding: 0.3rem 0.8rem;
  border: 0;
  background: var(--surface, Canvas);
  color: inherit;
  cursor: pointer;
}
.motes-editor-tools button,
.motes-editor-bar select {
  border: 1px solid var(--border, GrayText);
  border-radius: 0.4rem;
}
.motes-editor-bar [role="tab"][aria-selected="true"] {
  background: var(--accent, Highlight);
  color: var(--accent-text, HighlightText);
}
.motes-editor :focus-visible {
  outline: 2px solid var(--accent, Highlight);
  outline-offset: 2px;
}
.motes-editor-status {
  margin-left: auto;
}
.motes-editor-status[data-problems="true"] {
  color: var(--problem, #9b1c1c);
  font-weight: 600;
}
.motes-editor-panes {
  display: grid;
  grid-template-columns: 1fr;
  gap: 0.5rem;
  flex: 1;
  min-height: 28rem;
}
.motes-editor-panes[data-view="split"] {
  grid-template-columns: 1fr 1fr;
}
.motes-editor-pane[hidden] {
  display: none;
}
.motes-editor-pane {
  min-width: 0;
  min-height: 28rem;
  border: 1px solid var(--border, GrayText);
  border-radius: 0.4rem;
  /* Clipped rather than hidden, so focusing or scrolling to a block never scrolls the pane itself and slides the workspace under the tools. */
  overflow: clip;
}
.motes-blocks-view {
  display: flex;
  flex-direction: column;
  height: var(--motes-editor-height);
}
.motes-editor-tools {
  display: flex;
  gap: 0.4rem;
  padding: 0.4rem;
}
/* Blockly sizes its workspace from this box, so it has a definite height of its own rather than one resolved from a percentage, which some engines leave at zero. The minimap is placed inside it. */
.motes-blocks-workspace {
  position: relative;
  flex: 1 1 0;
  min-height: 0;
  overflow: clip;
}
.motes-blocks-workspace .injectionDiv {
  overflow: clip;
}
.motes-code-view,
.motes-code-view .cm-editor {
  height: var(--motes-editor-height);
}
`;
