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
