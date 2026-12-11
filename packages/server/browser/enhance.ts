// What every page does with JavaScript, beyond what its markup does without it. Every page works without this
// script: each control it needs is rendered `hidden` and shown here, and each string it shows is rendered by the
// server, in the page's language, into a data attribute.
//
// scripts/build-styles.mjs strips the types and serves the result at /assets/script-<digest>.js, as a module.

/** The strings the script shows, rendered on `<body>` by src/pages/layout.ts. */
const TEXT = {
  showPassword: document.body.dataset.textShowPassword ?? "",
  capsLock: document.body.dataset.textCapsLock ?? "",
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
  button.hidden = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // The browser refused, as it may without a user's permission; the text is still there to select.
      return;
    }
    button.dataset.copied = "";
    announce(button.dataset.copiedLabel ?? "");
    clearTimeout(timer);
    timer = setTimeout(() => {
      delete button.dataset.copied;
    }, 2000);
  });
}

// ---- Times -------------------------------------------------------------------------------------------------------

// A time the server wrote in UTC reads as how long ago it was, or as the reader's own time when that is over a
// week away; the title keeps the UTC time the server wrote, which every reader sees the same.
const language = document.documentElement.lang || undefined;
const relative = new Intl.RelativeTimeFormat(language, { numeric: "auto" });
const absolute = new Intl.DateTimeFormat(language, { dateStyle: "medium", timeStyle: "short" });
const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function relativeTime(date: Date): string {
  const seconds = (date.getTime() - Date.now()) / 1000;
  const distance = Math.abs(seconds);
  if (distance < 45) {
    return relative.format(0, "second");
  }
  if (distance < 45 * MINUTE) {
    return relative.format(Math.round(seconds / MINUTE), "minute");
  }
  if (distance < 22 * HOUR) {
    return relative.format(Math.round(seconds / HOUR), "hour");
  }
  if (distance < 6 * DAY) {
    return relative.format(Math.round(seconds / DAY), "day");
  }
  return absolute.format(date);
}

for (const element of document.querySelectorAll<HTMLTimeElement>("time[data-local]")) {
  const date = new Date(element.dateTime);
  if (Number.isNaN(date.getTime())) {
    continue;
  }
  element.title = `${absolute.format(date)}\n${(element.textContent ?? "").trim()}`;
  element.textContent = relativeTime(date);
}

// ---- One-time codes ----------------------------------------------------------------------------------------------

// A code pasted or typed with its spaces or dash is sent as soon as it is six digits. A recovery code has letters,
// so it waits for the button.
for (const input of document.querySelectorAll<HTMLInputElement>("input[data-one-time-code]")) {
  let submitted = "";
  input.addEventListener("input", () => {
    const code = input.value.replace(/[\s-]/g, "");
    if (!/^\d{6}$/.test(code) || code === submitted || input.form === null) {
      return;
    }
    submitted = code;
    input.value = code;
    input.form.requestSubmit();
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

// News such as "Saved" is a banner at the top of the page without the script. With it, the message floats at the
// corner of the window, says itself to screen readers, and closes after five seconds, or when the reader closes it;
// the pointer or focus on it holds it open. The `done` parameter that asked for it leaves the address, so reloading
// the page does not show it again.
const toaster = document.querySelector<HTMLElement>("[data-toaster]");
const TOAST_SECONDS = 5;

function dismiss(toast: HTMLElement): void {
  if (toast.dataset.leaving !== undefined) {
    return;
  }
  toast.dataset.leaving = "";
  const remove = (): void => {
    toast.remove();
  };
  toast.addEventListener("transitionend", remove, { once: true });
  // A transition that never runs, as with reduced motion and no change, still removes it.
  setTimeout(remove, 400);
}

if (toaster !== null) {
  for (const slot of document.querySelectorAll<HTMLElement>("[data-toast]")) {
    const toast = slot.querySelector<HTMLElement>(".toast");
    if (toast === null) {
      continue;
    }
    slot.remove();
    // The toaster is a live region from the start, so a toast added to it says itself once.
    toaster.append(toast);
    const close = toast.querySelector<HTMLButtonElement>("[data-toast-close]");
    if (close !== null) {
      close.hidden = false;
      close.addEventListener("click", () => {
        dismiss(toast);
      });
    }
    let left = TOAST_SECONDS * 1000;
    let started = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => {
      dismiss(toast);
    }, left);
    const hold = (): void => {
      if (timer === undefined) {
        return;
      }
      clearTimeout(timer);
      timer = undefined;
      left -= Date.now() - started;
    };
    const resume = (): void => {
      if (timer !== undefined || toast.matches(":hover, :focus-within")) {
        return;
      }
      started = Date.now();
      timer = setTimeout(
        () => {
          dismiss(toast);
        },
        Math.max(left, 1500),
      );
    };
    toast.addEventListener("pointerenter", hold);
    toast.addEventListener("focusin", hold);
    toast.addEventListener("pointerleave", resume);
    toast.addEventListener("focusout", () => {
      requestAnimationFrame(resume);
    });
  }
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
      opener.closest<HTMLElement>("[popover]:popover-open")?.hidePopover();
      dialog.showModal();
      dialog.addEventListener(
        "close",
        () => {
          opener.focus();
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

// A menu is a popover the browser opens and closes. The script moves through its items with the arrow keys, and
// where the browser cannot anchor a popover to its trigger, places it under the trigger itself.
const canAnchor = CSS.supports("position-area", "block-end");
let invoker: HTMLElement | undefined;

document.addEventListener(
  "click",
  (event) => {
    const trigger = event.target instanceof Element ? event.target.closest<HTMLElement>("[popovertarget]") : null;
    if (trigger !== null) {
      invoker = trigger;
    }
  },
  { capture: true },
);

function menuItems(menu: HTMLElement): HTMLElement[] {
  return [...menu.querySelectorAll<HTMLElement>(".menu-item")].filter((item) => !item.hasAttribute("disabled"));
}

for (const menu of document.querySelectorAll<HTMLElement>("[data-menu]")) {
  menu.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState !== "open" || canAnchor || invoker === undefined) {
      return;
    }
    const box = invoker.getBoundingClientRect();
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

// A filter applies as soon as it changes, so its form's button is not needed.
for (const control of document.querySelectorAll<HTMLSelectElement | HTMLInputElement>("[data-autosubmit]")) {
  control.addEventListener("change", () => {
    control.form?.requestSubmit();
  });
}

for (const element of document.querySelectorAll<HTMLElement>("[data-hide-with-script]")) {
  element.hidden = true;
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

export {};
