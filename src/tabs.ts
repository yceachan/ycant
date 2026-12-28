import { button } from "./controls";

export type Position = {
  code: number[];
  cursor: number;
  scroll: number;
  folds: number[];
};
export type Snapshot = {
  path: string;
  text: string;
  saved: string;
  conflict?: string | null;
  position: Position;
  plain: boolean;
  id: string;
};
export function remember(path: string, position: Position) {
  if (path) localStorage.setItem("place:" + path, JSON.stringify(position));
}
export function place(path: string): Position | undefined {
  if (!path) return;
  const raw = localStorage.getItem("place:" + path);
  if (raw) return JSON.parse(raw);
}

export function tabs(select: (index: number) => void, close: () => void) {
  const host = document.getElementById("tabs")!;
  let current = 0;
  const states: (Snapshot | undefined)[] = [undefined];
  function draw(label: string) {
    host.hidden = states.length === 1;
    if (host.hidden) {
      host.replaceChildren();
      return;
    }
    host.replaceChildren();
    states.forEach((state, i) => {
      const active = i === current;
      const name = active
        ? label
        : (state!.saved !== state!.text || state!.conflict !== undefined
            ? "● "
            : "") + (state!.path.split(/[\\/]/).at(-1) || "未命名");
      const tab = button(name, () => select(i));
      tab.title = state?.path || name;
      if (active) tab.setAttribute("aria-current", "page");
      host.append(tab);
      if (active) {
        const x = button("×", close);
        x.title = "关闭标签页";
        host.append(x);
      }
    });
  }
  return {
    draw,
    has: (id: string) => states.some((s) => s?.id === id),
    find: (path: string) =>
      states.findIndex((s, i) => i !== current && s?.path === path),
    get: (i: number) => states[i],
    get count() {
      return states.length;
    },
    get active() {
      return current;
    },
    dirty: () =>
      states.findIndex(
        (s, i) =>
          i !== current &&
          s &&
          (s.saved !== s.text || s.conflict !== undefined),
      ),
    add(old: Snapshot) {
      states[current] = old;
      current = states.push(undefined) - 1;
    },
    switch(index: number, old: Snapshot) {
      states[current] = old;
      current = index;
      states[index] = undefined;
    },
    remove(index: number) {
      states.splice(current, 1);
      current = index > current ? index - 1 : index;
      states[current] = undefined;
    },
    move(rename: (path: string) => string) {
      for (const state of states) if (state) state.path = rename(state.path);
    },
  };
}
