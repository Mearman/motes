/** The editor's own styles, which follow the app's colours where it sets them and read well in light and dark alike. */
export const EDITOR_STYLES = `
.motes-editor {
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
  overflow: hidden;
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
  overflow: hidden;
}
.motes-blocks-view {
  display: flex;
  flex-direction: column;
  height: 100%;
}
.motes-editor-tools {
  display: flex;
  gap: 0.4rem;
  padding: 0.4rem;
}
.motes-blocks-workspace {
  flex: 1;
  min-height: 26rem;
}
.motes-code-view,
.motes-code-view .cm-editor {
  height: 100%;
  min-height: 28rem;
}
`;
