// Turns each `[data-tabs]` block into tabs: without this script every panel shows, one after the other, and
// the tab list stays hidden (styles/site.css). The keys follow the ARIA tabs pattern: the arrows move between
// tabs and show each, Home and End go to the first and the last.

/**
 * Shows one tab's panel and hides the others.
 *
 * @param tabs - The block's tabs, in order.
 * @param chosen - The tab to show.
 * @param focus - Whether to move the focus to it, as the arrow keys do.
 */
export function select(tabs: readonly HTMLElement[], chosen: HTMLElement, focus: boolean): void {
  for (const tab of tabs) {
    const isChosen = tab === chosen;
    tab.setAttribute("aria-selected", String(isChosen));
    tab.tabIndex = isChosen ? 0 : -1;
    const panel = document.getElementById(tab.getAttribute("aria-controls") ?? "");
    if (panel !== null) {
      panel.hidden = !isChosen;
    }
  }
  if (focus) {
    chosen.focus();
  }
}

/** The tab a key moves to from the tab at `index`, or undefined for any other key. */
export function nextIndex(key: string, index: number, count: number): number | undefined {
  switch (key) {
    case "ArrowRight":
    case "ArrowDown":
      return (index + 1) % count;
    case "ArrowLeft":
    case "ArrowUp":
      return (index - 1 + count) % count;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return undefined;
  }
}

/** Sets up every tabs block on the page. */
export function setUpTabs(root: ParentNode): void {
  for (const block of root.querySelectorAll<HTMLElement>("[data-tabs]")) {
    const tabs = [...block.querySelectorAll<HTMLElement>('[role="tab"]')];
    const first = tabs[0];
    if (first === undefined) {
      continue;
    }
    for (const [index, tab] of tabs.entries()) {
      tab.addEventListener("click", () => select(tabs, tab, false));
      tab.addEventListener("keydown", (event) => {
        const next = nextIndex(event.key, index, tabs.length);
        if (next !== undefined) {
          event.preventDefault();
          select(tabs, tabs[next]!, true);
        }
      });
    }
    select(tabs, tabs.find((tab) => tab.getAttribute("aria-selected") === "true") ?? first, false);
    block.classList.add("is-ready");
  }
}
