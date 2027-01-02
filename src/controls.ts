export function button(label: string, action: () => void) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = label;
  el.onclick = action;
  return el;
}
export function dialog(title: string) {
  const element = document.createElement("dialog");
  element.setAttribute("aria-label", title);
  const head = element.appendChild(document.createElement("div"));
  head.className = "dialog-heading";
  head.append(
    title,
    button("关闭", () => element.close()),
  );
  element.onclose = () => element.remove();
  document.body.append(element);
  return element;
}
export function choose(title: string, choices: string[]): Promise<string> {
  const box = dialog(title);
  const actions = box.appendChild(document.createElement("div"));
  actions.className = "actions";
  for (const choice of choices)
    actions.append(button(choice, () => box.close(choice)));
  return new Promise((resolve) => {
    box.addEventListener("close", () => resolve(box.returnValue));
    box.showModal();
  });
}
export function promptText(
  title: string,
  value = "",
): Promise<string | undefined> {
  const box = dialog(title);
  const field = box.appendChild(document.createElement("input"));
  field.value = value;
  field.setAttribute("aria-label", title);
  const submit = () => {
    if (field.value.trim()) box.close(field.value.trim());
  };
  field.onkeydown = (e) => {
    if (e.key === "Enter" && !e.isComposing) submit();
  };
  box.append(button("确定", submit));
  return new Promise((resolve) => {
    box.addEventListener("close", () => resolve(box.returnValue || undefined));
    box.showModal();
    field.focus();
    field.select();
  });
}
export function context(event: MouseEvent, items: Record<string, () => void>) {
  event.preventDefault();
  event.stopPropagation();
  const menu = document.createElement("div");
  menu.popover = "manual";
  const events = new AbortController();
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (!menu.contains(e.target as Node)) menu.hidePopover();
    },
    { capture: true, signal: events.signal },
  );
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key === "Escape") menu.hidePopover();
    },
    { signal: events.signal },
  );
  menu.className = "context-menu";
  for (const [label, action] of Object.entries(items)) {
    const [name, shortcut] = label.split("\t");
    const item = button(name, () => {
      menu.hidePopover();
      action();
    });
    if (shortcut)
      item.appendChild(document.createElement("kbd")).textContent = shortcut;
    menu.append(item);
  }
  document.body.append(menu);
  menu.ontoggle = () => {
    if (!menu.matches(":popover-open")) {
      events.abort();
      menu.remove();
    }
  };
  menu.showPopover();
  menu.style.left =
    Math.max(0, Math.min(event.clientX, innerWidth - menu.offsetWidth - 6)) +
    "px";
  menu.style.top =
    Math.max(0, Math.min(event.clientY, innerHeight - menu.offsetHeight - 6)) +
    "px";
}
