import * as Blockly from "blockly/core";

/**
 * Takes the state of being selected off every item of the menus Blockly opens, as they open. Blockly gives it to each item it makes, whether an option of a list, which has it, or an item of a menu, which by WAI-ARIA may not; it makes the items of a menu afresh each time, and changes the state again only on items that can be checked, which a menu's are not.
 * @returns A function that stops watching for menus.
 */
export function correctMenuItems(): () => void {
  const holder = Blockly.WidgetDiv.getDiv();
  if (holder === null) {
    throw new Error("Blockly has made no place for its menus");
  }
  const opened = new MutationObserver(() => {
    for (const item of holder.querySelectorAll('[role="menuitem"][aria-selected]')) {
      item.removeAttribute("aria-selected");
    }
  });
  opened.observe(holder, { childList: true, subtree: true });

  return () => {
    opened.disconnect();
  };
}
