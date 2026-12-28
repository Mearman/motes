import re
def sub(p, pairs):
    s=open(p).read()
    for a,b in pairs:
        assert s.count(a)>=1,(p,a); s=s.replace(a,b,1)
    open(p,'w').write(s)
sub('app/src/theme/code-theme.ts',[('LIGHT_DEEPEN = 0.2','LIGHT_DEEPEN = 0'),('found: workbench.codeMark','found: vars.colors.yellow.lightHover')])
sub('app/src/theme/theme.ts',[('RED_WORDS_DARKEN = 0.15','RED_WORDS_DARKEN = 0'),('[WORKBENCH.switchEdge]: "var(--mantine-color-moss-4)"','[WORKBENCH.switchEdge]: `var(${WORKBENCH.switchRaised})`'),('[WORKBENCH.switchEdge]: "var(--mantine-color-moss-7)"','[WORKBENCH.switchEdge]: `var(${WORKBENCH.switchRaised})`')])
sub('app/src/workbench/copy-text.ts',[('} catch {','} catch (error) {'),('`The ${what} was not copied, because the browser keeps this page from the clipboard. It is here to select and copy.`,\n      text,','`The ${what} was not copied: ${String(error)}`,')])
sub('app/src/document-editor/code-problems.ts',[('message: atLine(text, start, message)','message'),('part === undefined ? message : `${FAILED_PARTS[part]}. ${message}`','part === undefined ? message : message')])
