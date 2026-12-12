// What every page does with JavaScript, beyond what its markup does without it. Every page works without this
// script: each control it needs is rendered `hidden` and shown here, and each string it shows is rendered by the
// server, in the page's language, into a data attribute.
//
// scripts/build-styles.mjs strips the types and serves the result at /assets/script-<digest>.js, as a module.

/** The strings the script shows, rendered on `<body>` by src/pages/layout.ts. */
const TEXT = {
  showPassword: document.body.dataset.textShowPassword ?? "",
  capsLock: document.body.dataset.textCapsLock ?? "",
  saved: document.body.dataset.textSaved ?? "",
};

/** Says something to screen readers without moving focus. */
function announce(message: string): void {
  const announcer = document.querySelector<HTMLElement>("[data-announcer]");
  if (announcer === null) {
    return;
  }
  // Emptied first, so the same message twice is announced twice.
  announcer.textContent = "";
  requestAnimationFrame(() => {
    announcer.textContent = message;
  });
}

/** Whether a key press is meant for a field rather than for the page. */
function isTyping(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select") !== null)
  );
}

// ---- Page navigation ---------------------------------------------------------------------------------------------

async function centerCurrentTabs(): Promise<void> {
  const tabBars = document.querySelectorAll<HTMLElement>(".tabs");
  for (const tabs of tabBars) {
    tabs.dataset.scrollTabs = "";
  }
  // Center against the final label widths, and leave any scrolling the reader already did in place.
  await document.fonts.ready;
  for (const tabs of tabBars) {
    const current = tabs.querySelector("[aria-current='page']");
    if (current === null || tabs.scrollLeft !== 0 || tabs.scrollWidth <= tabs.clientWidth) {
      continue;
    }
    const bar = tabs.getBoundingClientRect();
    const tab = current.getBoundingClientRect();
    const left = tab.left + tab.width / 2 - (bar.left + bar.width / 2);
    tabs.scrollBy({ left, behavior: "instant" });
  }
}

void centerCurrentTabs();

// The browser scrolls to the fragment. Give keyboard and screen reader users the same starting point.
let fragment = location.hash.slice(1);
try {
  fragment = decodeURIComponent(fragment);
} catch {
  // A malformed escape can still be part of a literal fragment.
}
const heading = document.getElementById(fragment);
if (heading?.matches("h2.section-title") === true) {
  heading.tabIndex = -1;
  heading.focus({ preventScroll: true });
} else {
  // A form sent back with mistakes starts at the first field to fix, so keyboard and screen reader users hear it.
  document.querySelector<HTMLElement>("main [aria-invalid='true']")?.focus();
}

// A result of a POST can name the page to GET on reload while keeping this response on screen.
const path = document.querySelector<HTMLElement>("[data-replace-url]")?.dataset.replaceUrl;
if (path?.startsWith("/") === true && !path.startsWith("//") && !/[\s\\]/.test(path)) {
  const url = new URL(path, location.origin);
  if (url.origin === location.origin) {
    history.replaceState(history.state, "", url);
  }
}

// ---- A form on its way -------------------------------------------------------------------------------------------

// A form that posts shows a spinner on the button that sent it and takes no second submission, so a slow network
// never sends a sign-in or a change twice. The button stays enabled: a disabled button leaves its name and value out
// of the form, and the consent page tells its buttons apart by them. `data-busy="off"` opts a form out.
let sent = new WeakSet<HTMLFormElement>();

document.addEventListener("submit", (event) => {
  const form = event.target;
  if (!(form instanceof HTMLFormElement) || form.method !== "post" || form.dataset.busy === "off") {
    return;
  }
  if (sent.has(form)) {
    event.preventDefault();
    return;
  }
  if (event.defaultPrevented) {
    return;
  }
  sent.add(form);
  const button = event.submitter ?? form.querySelector("button:not([type]), button[type='submit']");
  button?.setAttribute("aria-busy", "true");
  rememberSave(form, button);
  // A password shown while typing is hidden again, so the page the browser keeps for Back does not show it.
  for (const reveal of form.querySelectorAll<HTMLButtonElement>("button[data-reveal]")) {
    setRevealed(reveal, false);
  }
});

// Back and Forward can show the page as it was left, mid-submission.
window.addEventListener("pageshow", (event) => {
  if (!event.persisted) {
    return;
  }
  sent = new WeakSet();
  for (const button of document.querySelectorAll("[aria-busy='true']")) {
    button.removeAttribute("aria-busy");
  }
});

// ---- Saved -------------------------------------------------------------------------------------------------------

// A form's main button that saved something says so for a moment once the page comes back with its success notice:
// a check and "Saved" in place of its icon and label, at the same width. The page itself does not change, so without
// the script the notice alone says it.
const SAVE_KEY = "symbolon:saved";

function rememberSave(form: HTMLFormElement, button: Element | null): void {
  if (
    !(button instanceof HTMLButtonElement) ||
    !button.matches(".btn.primary") ||
    button.closest("dialog, [data-save-bar]") !== null
  ) {
    return;
  }
  const index = [...form.querySelectorAll(".btn.primary")].indexOf(button);
  try {
    sessionStorage.setItem(
      SAVE_KEY,
      JSON.stringify({ action: form.getAttribute("action") ?? "", index, at: Date.now() }),
    );
  } catch {
    // Storage may be off; the notice still says it.
  }
}

function showSaved(button: HTMLElement): void {
  const label = button.querySelector<HTMLElement>(":scope > span:not([class])");
  const text = label?.textContent ?? "";
  button.style.setProperty("min-width", `${button.getBoundingClientRect().width}px`);
  button.dataset.saved = "";
  if (label !== null && TEXT.saved !== "") {
    label.textContent = TEXT.saved;
  }
  setTimeout(() => {
    delete button.dataset.saved;
    if (label !== null) {
      label.textContent = text;
    }
    button.style.removeProperty("min-width");
  }, 1800);
}

{
  let remembered: string | null = null;
  try {
    remembered = sessionStorage.getItem(SAVE_KEY);
    sessionStorage.removeItem(SAVE_KEY);
  } catch {
    // Storage may be off.
  }
  const hasSucceeded = document.querySelector("[data-toast] .alert.success") !== null;
  if (remembered !== null && hasSucceeded) {
    try {
      const { action, index, at } = JSON.parse(remembered) as { action: string; index: number; at: number };
      const form = [...document.forms].find((each) => each.getAttribute("action") === action);
      const button = form?.querySelectorAll<HTMLElement>(".btn.primary")[index];
      if (Date.now() - at < 15_000 && button !== undefined && button.checkVisibility()) {
        showSaved(button);
      }
    } catch {
      // Something else wrote the key; nothing to show.
    }
  }
}

// ---- Password fields ---------------------------------------------------------------------------------------------

function setRevealed(button: HTMLButtonElement, isRevealed: boolean): void {
  const input = document.getElementById(button.dataset.reveal ?? "");
  if (input instanceof HTMLInputElement) {
    input.type = isRevealed ? "text" : "password";
  }
  button.setAttribute("aria-pressed", String(isRevealed));
}

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-reveal]")) {
  button.setAttribute("aria-label", TEXT.showPassword);
  button.setAttribute("aria-pressed", "false");
  button.hidden = false;
  // Pressing the button leaves focus, and the caret, in the field.
  button.addEventListener("pointerdown", (event) => {
    event.preventDefault();
  });
  button.addEventListener("click", () => {
    setRevealed(button, button.getAttribute("aria-pressed") !== "true");
  });
}

for (const hint of document.querySelectorAll<HTMLElement>("[data-caps-lock-for]")) {
  const input = document.getElementById(hint.dataset.capsLockFor ?? "");
  if (!(input instanceof HTMLInputElement)) {
    continue;
  }
  const update = (event: KeyboardEvent): void => {
    const text = event.getModifierState("CapsLock") ? TEXT.capsLock : "";
    if (hint.textContent !== text) {
      hint.textContent = text;
    }
  };
  input.addEventListener("keydown", update);
  input.addEventListener("keyup", update);
  input.addEventListener("blur", () => {
    hint.textContent = "";
  });
}

// ---- Copy buttons ------------------------------------------------------------------------------------------------

for (const button of document.querySelectorAll<HTMLButtonElement>("button[data-copy]")) {
  const text = button.dataset.copy ?? "";
  // The clipboard is there only in a secure context: HTTPS, or localhost.
  if (text === "" || typeof navigator.clipboard?.writeText !== "function") {
    continue;
  }
  const label = button.querySelector<HTMLElement>(".copy-icons + span");
  const copied = button.dataset.copiedLabel ?? "";
  const failed = button.dataset.copyFailedLabel ?? document.body.dataset.textCopyFailed ?? "";
  if (label !== null) {
    // Both labels occupy the same grid cell. Keep the button's name stable and announce only the result.
    const original = document.createElement("span");
    original.textContent = label.textContent;
    const success = document.createElement("span");
    success.textContent = copied;
    success.setAttribute("aria-hidden", "true");
    label.replaceChildren(original, success);
  }
  const failure = document.createElement("span");
  failure.className = "copy-failure";
  failure.textContent = failed;
  failure.setAttribute("aria-hidden", "true");
  button.append(failure);
  button.hidden = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", async () => {
    let succeeded = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // Clipboard permission can be denied. The original value stays available for manual selection.
      succeeded = false;
    }
    button.toggleAttribute("data-copied", succeeded);
    button.toggleAttribute("data-copy-failed", !succeeded);
    announce(succeeded ? copied : failed);
    clearTimeout(timer);
    timer = setTimeout(() => {
      delete button.dataset.copied;
      delete button.dataset.copyFailed;
    }, 1500);
  });
}

// ---- Times -------------------------------------------------------------------------------------------------------

// A time reads as how far it is from now, such as "4 days ago" or "in 7 days", as the server wrote it, and stays
// current while the page is open. Its tooltip gains the reader's own time above the UTC time the server wrote, which
// every reader sees the same. The steps are relativeTime's in src/admin/layout.ts.
const language = document.documentElement.lang || undefined;
const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function relativeTime(date: Date): string {
  const delta = (date.getTime() - Date.now()) / 1000;
  const distance = Math.abs(delta);
  if (distance < 45) {
    return relative.format(0, "second");
  }
  if (distance < 45 * MINUTE) {
    return relative.format(Math.round(delta / MINUTE), "minute");
  }
  if (distance < 22 * HOUR) {
    return relative.format(Math.round(delta / HOUR), "hour");
  }
  if (distance < 26 * DAY) {
    return relative.format(Math.round(delta / DAY), "day");
  }
  if (distance < 320 * DAY) {
    return relative.format(Math.round(delta / (30.4 * DAY)), "month");
  }
  return relative.format(Math.round(delta / (365 * DAY)), "year");
}

const times: [HTMLTimeElement, Date][] = [];
for (const element of document.querySelectorAll<HTMLTimeElement>("time[data-local]")) {
  const date = new Date(element.dateTime);
  if (Number.isNaN(date.getTime())) {
    continue;
  }
  element.title = `${absolute.format(date)}\n${element.title}`;
  times.push([element, date]);
}

function updateTimes(): void {
  for (const [element, date] of times) {
    const text = relativeTime(date);
    if (element.textContent !== text) {
      element.textContent = text;
    }
  }
}

updateTimes();
if (times.length > 0) {
  setInterval(updateTimes, 30_000);
}

// ---- One-time codes ----------------------------------------------------------------------------------------------

// A code pasted or typed with its spaces or dash is sent as soon as it is six digits. A recovery code has letters,
// so it waits for the button.
//
// A code a password manager fills in as the page appears would leave while the page's own transition still runs,
// which aborts it with an error in the console; the code waits for that transition to finish first.
let reveal: ViewTransition | undefined;
window.addEventListener("pagereveal", (event) => {
  reveal = (event as PageRevealEvent).viewTransition ?? undefined;
});

async function revealed(): Promise<void> {
  const active = reveal ?? (document as Document & { activeViewTransition?: ViewTransition }).activeViewTransition;
  if (active === undefined || active === null) {
    return;
  }
  // `finished` settles once the transition is over, even when it is skipped; it does not reject.
  await active.finished;
}

for (const input of document.querySelectorAll<HTMLInputElement>("input[data-one-time-code]")) {
  let submitted = "";
  input.addEventListener("input", async () => {
    const code = input.value.replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(code) || code === submitted || input.form === null) {
      return;
    }
    submitted = code;
    input.value = code;
    const form = input.form;
    await revealed();
    form.requestSubmit();
  });
}

// ---- Keyboard shortcuts ------------------------------------------------------------------------------------------

// `/` goes to a listing's search field, as on most sites with one.
const search = document.querySelector<HTMLInputElement>("input[data-shortcut='/']");
if (search !== null) {
  for (const hint of document.querySelectorAll<HTMLElement>("[data-shortcut-hint]")) {
    hint.hidden = false;
  }
  document.addEventListener("keydown", (event) => {
    if (event.key !== "/" || event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) {
      return;
    }
    if (isTyping(event.target)) {
      return;
    }
    event.preventDefault();
    search.focus();
    search.select();
  });
}

// ---- Toasts ------------------------------------------------------------------------------------------------------

// A redirect to the section that was saved reports success in that form's bar. Leave other notices alone.
const savedBar = heading?.closest("form")?.querySelector<HTMLElement>("[data-save-bar]");
const confirmation = document.querySelector<HTMLElement>("[data-toast] .alert.success")?.closest("[data-toast]");
if (savedBar && confirmation) {
  confirmation.remove();
  savedBar.classList.add("is-saved");
  announce(TEXT.saved);
}

const TOAST_DURATION = 4000;
const TOAST_LIMIT = 3;
const SWIPE_DISTANCE = 45;
const SWIPE_SPEED = 0.11;

// Keep the translated card under the pointer, even when the pointer leaves its original bounds.
function swipeToast(toast: HTMLElement, dismiss: () => void): void {
  toast.addEventListener("pointerdown", (start) => {
    if (
      !start.isPrimary ||
      start.button !== 0 ||
      (start.target instanceof Element && start.target.closest("button, a"))
    ) {
      return;
    }
    toast.setPointerCapture(start.pointerId);
    delete toast.dataset.returning;
    toast.dataset.dragging = "";
    const move = (event: PointerEvent): void => {
      if (event.pointerId !== start.pointerId) {
        return;
      }
      const x = Math.max(0, event.clientX - start.clientX);
      const y = start.pointerType === "touch" ? Math.max(0, event.clientY - start.clientY) : 0;
      toast.style.setProperty("--drag", x >= y ? `${x}px 0` : `0 ${y}px`);
    };
    const finish = (event: PointerEvent): void => {
      if (event.pointerId !== start.pointerId) {
        return;
      }
      toast.removeEventListener("pointermove", move);
      toast.removeEventListener("pointerup", finish);
      toast.removeEventListener("lostpointercapture", finish);
      delete toast.dataset.dragging;
      toast.style.removeProperty("--drag");
      const x = event.clientX - start.clientX;
      const y = start.pointerType === "touch" ? event.clientY - start.clientY : 0;
      const distance = Math.max(x, y);
      const speed = distance / Math.max(1, event.timeStamp - start.timeStamp);
      if (event.type === "pointerup" && (distance >= SWIPE_DISTANCE || speed > SWIPE_SPEED)) {
        if (x >= y) {
          toast.dataset.right = "";
        }
        dismiss();
      } else {
        toast.dataset.returning = "";
        setTimeout(() => delete toast.dataset.returning, 250);
      }
    };
    toast.addEventListener("pointermove", move);
    toast.addEventListener("pointerup", finish);
    toast.addEventListener("lostpointercapture", finish);
  });
}

function showToasts(toaster: HTMLElement): void {
  const pending: HTMLElement[] = [];
  for (const slot of document.querySelectorAll<HTMLElement>("[data-toast]")) {
    const toast = slot.querySelector<HTMLElement>(".toast");
    if (toast !== null && !pending.some((other) => other.isEqualNode(toast))) {
      pending.unshift(toast);
    }
    slot.remove();
  }
  if (pending.length === 0) {
    return;
  }
  toaster.setAttribute("aria-atomic", "false");
  const timers = new Map<HTMLElement, (paused: boolean) => void>();
  let hovering = false;
  let pressing = false;
  function update(): void {
    const expanded = hovering || pressing || toaster.matches(":focus-within");
    toaster.toggleAttribute("data-expanded", expanded);
    let offset = 0;
    let depth = 0;
    for (const [toast, pause] of timers) {
      const face = toast.querySelector<HTMLElement>(".toast-face");
      const size = (face?.offsetHeight ?? 0) + 2;
      if (depth === 0) {
        toaster.style.setProperty("--front-height", `${size}px`);
      }
      toast.style.setProperty("--height", `${size}px`);
      toast.style.setProperty("--offset", `${offset}px`);
      toast.style.setProperty("--depth", String(depth));
      toast.toggleAttribute("data-front", depth === 0);
      const close = toast.querySelector<HTMLButtonElement>("[data-toast-close]");
      if (close !== null) {
        close.tabIndex = expanded || depth === 0 ? 0 : -1;
      }
      pause(expanded || document.hidden);
      offset += size + 14;
      depth++;
    }
  }
  const observer = new ResizeObserver(update);
  function addToast(toast: HTMLElement): void {
    const face = document.createElement("div");
    face.className = "toast-face";
    face.append(...toast.childNodes);
    toast.append(face);
    const close = toast.querySelector<HTMLButtonElement>("[data-toast-close]");
    if (close !== null) {
      close.hidden = false;
      close.addEventListener("click", dismiss);
    }
    let left = TOAST_DURATION;
    let started = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    function dismiss(): void {
      if (!timers.delete(toast)) {
        return;
      }
      clearTimeout(timer);
      observer.unobserve(face);
      toast.dataset.leaving = "";
      toast.inert = true;
      const remove = (): void => {
        if (!toast.isConnected) {
          return;
        }
        toast.remove();
        const next = pending.shift();
        if (next !== undefined) {
          addToast(next);
          update();
        }
      };
      toast.addEventListener("transitionend", (event) => {
        if (event.target === toast && event.propertyName === "opacity") {
          remove();
        }
      });
      setTimeout(remove, 400);
      update();
    }
    swipeToast(toast, dismiss);
    timers.set(toast, (paused) => {
      if (paused && timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
        left -= performance.now() - started;
      } else if (!paused && timer === undefined) {
        started = performance.now();
        timer = setTimeout(dismiss, left);
      }
    });
    toaster.append(toast);
    observer.observe(face);
  }
  // The newest banner is the front card. Do not reinsert cards on expansion or dismissal: this is a live region.
  for (const toast of pending.splice(0, TOAST_LIMIT)) {
    addToast(toast);
  }
  toaster.addEventListener("pointerenter", (event) => {
    hovering = event.pointerType !== "touch";
    update();
  });
  toaster.addEventListener("pointerleave", () => {
    hovering = false;
    update();
  });
  toaster.addEventListener("pointerdown", () => {
    pressing = true;
    update();
  });
  const release = (): void => {
    if (pressing) {
      pressing = false;
      update();
    }
  };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  toaster.addEventListener("focusin", update);
  toaster.addEventListener("focusout", () => requestAnimationFrame(update));
  document.addEventListener("visibilitychange", update);
  const bars = new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target instanceof HTMLElement) {
        toaster.style.setProperty("--bar-height", `${target.offsetHeight}px`);
      }
    }
  });
  for (const bar of document.querySelectorAll("[data-save-bar]")) {
    bars.observe(bar);
  }
  update();
}

const toaster = document.querySelector<HTMLElement>("[data-toaster]");
if (toaster !== null) {
  showToasts(toaster);
  const address = new URL(location.href);
  if (address.searchParams.has("done")) {
    address.searchParams.delete("done");
    history.replaceState(history.state, "", address);
  }
}

// ---- Dialogs -----------------------------------------------------------------------------------------------------

// A link with `data-dialog` leads to a page that does what the dialog does; with the script it opens the dialog in
// place instead. Closing it, with its buttons, Escape or a click on the backdrop, returns focus to the link.
document.addEventListener("click", (event) => {
  if (!(event.target instanceof Element)) {
    return;
  }
  const opener = event.target.closest<HTMLElement>("[data-dialog]");
  if (opener !== null && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.button === 0) {
    const dialog = document.getElementById(opener.dataset.dialog ?? "");
    if (dialog instanceof HTMLDialogElement) {
      event.preventDefault();
      // A menu the link sat in closes first, so the dialog is not under it.
      const popover = opener.closest<HTMLElement>("[popover]:popover-open");
      const returnFocus = popover?.previousElementSibling;
      popover?.hidePopover();
      dialog.showModal();
      // A dialog that confirms something destructive opens on Cancel, so a stray Enter does not confirm it.
      const cancel = dialog.querySelector<HTMLElement>("[data-dialog-cancel]");
      if (cancel !== null && dialog.querySelector(".btn.destructive:not(.ghost)") !== null) {
        cancel.focus();
      }
      dialog.addEventListener(
        "close",
        () => {
          if (returnFocus instanceof HTMLButtonElement && returnFocus.popoverTargetElement === popover) {
            returnFocus.focus();
          } else {
            opener.focus();
          }
        },
        { once: true },
      );
      return;
    }
  }
  const closer = event.target.closest("[data-dialog-close]");
  if (closer !== null) {
    closer.closest("dialog")?.close();
    return;
  }
  // A click on the backdrop lands on the dialog itself, outside its panel.
  if (event.target instanceof HTMLDialogElement && event.target.open) {
    const box = event.target.getBoundingClientRect();
    const isOutside =
      event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (isOutside) {
      event.target.close();
    }
  }
});

// ---- Menus -------------------------------------------------------------------------------------------------------

// A menu is a popover the browser opens and closes. The script moves through its items with the arrow keys, puts
// focus on the first item when Enter or Space opened it, and where the browser cannot anchor a popover to its
// trigger, places it under the trigger itself.
const canAnchor = CSS.supports("position-area", "block-end");
let invoker: HTMLElement | undefined;
let isKeyboardOpen = false;

document.addEventListener(
  "click",
  (event) => {
    const trigger = event.target instanceof Element ? event.target.closest<HTMLElement>("[popovertarget]") : null;
    if (trigger !== null) {
      invoker = trigger;
      // A click from Enter or Space, or from the script, counts no presses of a pointer.
      isKeyboardOpen = event.detail === 0;
    }
  },
  { capture: true },
);

function menuItems(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(".menu-item")].filter((item) => !item.hasAttribute("disabled"));
}

for (const menu of document.querySelectorAll<HTMLElement>("[data-menu]")) {
  menu.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open" || invoker === undefined) {
      return;
    }
    const box = invoker.getBoundingClientRect();
    // Anchor positioning may flip either edge to keep the menu in view.
    requestAnimationFrame(() => {
      const bounds = menu.getBoundingClientRect();
      const side = Math.abs(bounds.left - box.left) < Math.abs(bounds.right - box.right) ? "left" : "right";
      menu.style.transformOrigin = `${side} ${bounds.top < box.top ? "bottom" : "top"}`;
    });
    if (canAnchor) {
      return;
    }
    const isEnd = !menu.classList.contains("menu-start") && box.left > window.innerWidth / 2;
    menu.style.setProperty("top", `${box.bottom}px`);
    if (isEnd) {
      menu.style.setProperty("right", `${window.innerWidth - box.right}px`);
      menu.style.setProperty("left", "auto");
    } else {
      menu.style.setProperty("left", `${box.left}px`);
      menu.style.setProperty("right", "auto");
    }
  });
  menu.addEventListener("toggle", (event) => {
    if ((event as ToggleEvent).newState === "open" && isKeyboardOpen) {
      menuItems(menu)[0]?.focus();
    }
  });
  menu.addEventListener("keydown", (event) => {
    const items = menuItems(menu);
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next =
      event.key === "ArrowDown"
        ? items[(index + 1) % items.length]
        : event.key === "ArrowUp"
          ? items[(index - 1 + items.length) % items.length]
          : event.key === "Home"
            ? items[0]
            : event.key === "End"
              ? items.at(-1)
              : undefined;
    if (next !== undefined) {
      event.preventDefault();
      next.focus();
    }
  });
}

// Down from a menu's trigger goes into the menu, opening it.
document.addEventListener("keydown", (event) => {
  if (event.key !== "ArrowDown" || !(event.target instanceof HTMLElement)) {
    return;
  }
  const menu = document.getElementById(event.target.getAttribute("popovertarget") ?? "");
  if (menu === null || !menu.hasAttribute("data-menu")) {
    return;
  }
  event.preventDefault();
  // A click opens it as the trigger's own popover, so the browser anchors it there and returns focus on close.
  if (!menu.matches(":popover-open")) {
    event.target.click();
  }
  menuItems(menu)[0]?.focus();
});

// ---- Help tooltips -----------------------------------------------------------------------------------------------

// The stylesheet opens a tooltip on hover and focus; Escape closes it in place, until both pointer and focus leave
// (WCAG 1.4.13), as the package's tooltip guide describes.
for (const tooltip of document.querySelectorAll<HTMLElement>(".tooltip")) {
  let isPointerInside = false;
  tooltip.addEventListener("pointerenter", () => {
    isPointerInside = true;
  });
  tooltip.addEventListener("pointerleave", () => {
    isPointerInside = false;
    if (!tooltip.contains(document.activeElement)) {
      tooltip.removeAttribute("data-state");
    }
  });
  tooltip.addEventListener("focusout", (event) => {
    if (!tooltip.contains(event.relatedTarget as Node | null) && !isPointerInside) {
      tooltip.removeAttribute("data-state");
    }
  });
}

document.addEventListener("keydown", (event) => {
  if (event.key !== "Escape") {
    return;
  }
  for (const tooltip of document.querySelectorAll<HTMLElement>(".tooltip:hover, .tooltip:focus-within")) {
    tooltip.dataset["state"] = "closed";
  }
});

// ---- Copy fields and filters -------------------------------------------------------------------------------------

// A value to copy selects itself whole when clicked, so it can be copied by hand too.
for (const input of document.querySelectorAll<HTMLInputElement>("input[data-select-all]")) {
  input.addEventListener("focus", () => {
    input.select();
  });
  input.addEventListener("pointerup", (event) => {
    event.preventDefault();
    input.select();
  });
}

// A select filter applies as soon as it changes.
for (const control of document.querySelectorAll<HTMLSelectElement | HTMLInputElement>("[data-autosubmit]")) {
  control.addEventListener("change", () => {
    control.form?.requestSubmit();
  });
}

// ---- The menu on narrow screens ----------------------------------------------------------------------------------

// On a wide screen the menu is the sidebar, so one left open on a narrow screen closes as the window widens.
const menu = document.getElementById("sidebar-menu");
if (menu !== null) {
  const wide = matchMedia("(width >= 48rem)");
  wide.addEventListener("change", () => {
    if (wide.matches && menu.matches(":popover-open")) {
      menu.hidePopover();
    }
  });
}

// ---- Save bar (src/admin/save-bar.ts) ----------------------------------------------------------------------------
// Owned with the admin settings forms. Without the script the bar is the form's Save in the flow, at its end.

// The bar floats above the bottom edge and shows only while its form differs from what the page loaded, with a
// Discard that puts the form back. A page that comes back from saving shows it once more, then lets it slide away.
function formState(form: HTMLFormElement): string {
  return JSON.stringify([...new FormData(form)].filter(([name]) => name !== "csrf"));
}

for (const bar of document.querySelectorAll<HTMLElement>("[data-save-bar]")) {
  const form = bar.closest("form");
  if (form === null) {
    continue;
  }
  const loaded = formState(form);
  // A form sent back with errors needs attention even before another edit.
  let needsSave = form.querySelector("[aria-invalid='true']") !== null;
  const warn = (event: BeforeUnloadEvent): void => {
    event.preventDefault();
    event.returnValue = true;
  };
  const clearWarning = (): void => {
    window.removeEventListener("beforeunload", warn);
  };
  const update = (): void => {
    const dirty = needsSave || formState(form) !== loaded;
    if (dirty) {
      bar.classList.remove("is-saved");
      window.addEventListener("beforeunload", warn);
    } else {
      clearWarning();
    }
    const visible = dirty || bar.classList.contains("is-saved");
    if (visible) {
      bar.dataset.shown = "";
    }
    bar.classList.toggle("is-dirty", visible);
  };
  bar.classList.add("is-live");
  update();
  form.addEventListener("input", update);
  form.addEventListener("change", update);
  document.addEventListener("submit", (event) => {
    if (event.target === form && !event.defaultPrevented) {
      clearWarning();
    }
  });
  form.addEventListener("reset", () => {
    needsSave = false;
    clearWarning();
    // The fields change after the event.
    setTimeout(() => {
      form.dispatchEvent(new Event("symbolon:reset"));
      update();
    });
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) {
      update();
    }
  });
  if (bar.classList.contains("is-saved")) {
    setTimeout(() => {
      if (bar.classList.contains("is-saved")) {
        bar.classList.remove("is-dirty");
        // Keep the saved text in place through the exit. An edit during it immediately restores the controls.
        setTimeout(() => bar.classList.remove("is-saved"), 200);
      }
    }, 1600);
  }
}

// ---- End of the save bar section ---------------------------------------------------------------------------------

// ---- Branding preview and editor (src/admin/settings.ts) --------------------------------------------------------

const HEX_ACCENT = /^#[0-9a-f]{6}$/i;

for (const preview of document.querySelectorAll<HTMLElement>("[data-brand-preview]")) {
  const form = preview.closest("form");
  if (form === null) {
    continue;
  }
  const name = form.querySelector<HTMLInputElement>("#field-name");
  const accent = form.querySelector<HTMLInputElement>("#field-accent");
  const label = preview.querySelector("figcaption");
  const sampleName = preview.querySelector(".brand-preview-name");
  const sampleAccent = preview.querySelector(".brand-preview-swatch > rect");
  if (name === null || accent === null || label === null || sampleName === null || sampleAccent === null) {
    continue;
  }
  label.textContent = preview.dataset.previewLabel ?? label.textContent;
  const update = (): void => {
    sampleName.textContent = name.value.trim() || preview.dataset.previewDefaultName || "";
    const color = accent.value.trim();
    const valid = HEX_ACCENT.test(color);
    if (valid) {
      sampleAccent.setAttribute("fill", color);
    } else {
      sampleAccent.removeAttribute("fill");
    }
    sampleAccent.toggleAttribute("data-preview-default", color === "" && preview.dataset.previewSavedAccent !== "");
  };
  update();
  form.addEventListener("input", update);
  form.addEventListener("symbolon:reset", update);
}

// The accent's color picker, beside its text field: each sets the other.
for (const swatch of document.querySelectorAll<HTMLInputElement>("input[data-accent-swatch]")) {
  const text = document.getElementById(swatch.dataset.accentSwatch ?? "");
  if (!(text instanceof HTMLInputElement)) {
    continue;
  }
  const row = document.createElement("div");
  row.className = "accent-input";
  text.before(row);
  row.append(swatch, text);
  swatch.hidden = false;
  const fromText = (): void => {
    const typed = text.value.trim().toLowerCase();
    swatch.value = HEX_ACCENT.test(typed) ? typed : swatch.defaultValue;
  };
  fromText();
  text.addEventListener("input", fromText);
  text.form?.addEventListener("symbolon:reset", fromText);
  swatch.addEventListener("input", () => {
    text.value = swatch.value;
    text.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

// The logo's drop zone: an image dropped on it is the one sent, and the chosen file's name shows under it.
for (const zone of document.querySelectorAll<HTMLElement>("[data-logo-drop]")) {
  const input = zone.querySelector<HTMLInputElement>("input[type='file']");
  const name = zone.querySelector<HTMLElement>("[data-logo-file]");
  if (input === null) {
    continue;
  }
  const showName = (): void => {
    const file = input.files?.[0];
    if (name !== null) {
      name.textContent = file === undefined ? "" : (name.dataset.logoFileText ?? "{name}").replace("{name}", file.name);
    }
  };
  input.addEventListener("change", showName);
  zone.addEventListener("dragover", (event) => {
    event.preventDefault();
    zone.classList.add("is-over");
  });
  zone.addEventListener("dragleave", () => {
    zone.classList.remove("is-over");
  });
  zone.addEventListener("drop", (event) => {
    event.preventDefault();
    zone.classList.remove("is-over");
    const files = event.dataTransfer?.files;
    if (files !== undefined && files.length > 0) {
      input.files = files;
      showName();
    }
  });
}

// ---- End of the branding preview and editor section -------------------------------------------------------------

export {};
