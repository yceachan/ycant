import { EditorView, runScopeHandlers, type Panel } from "@codemirror/view";
import {
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import {
  createElement,
  ArrowUp,
  ArrowDown,
  ChevronRight,
  X,
  CaseSensitive,
  WholeWord,
  Regex,
} from "lucide";
import { button } from "./controls";

function panel(view: EditorView): Panel {
  const dom = document.createElement("div");
  dom.className = "find-panel";
  dom.setAttribute("aria-label", "文档内查找");
  const row = dom.appendChild(document.createElement("div"));
  const replaceRow = dom.appendChild(document.createElement("div"));
  function field(label: string) {
    const el = document.createElement("input");
    el.placeholder = label;
    el.setAttribute("aria-label", label);
    el.spellcheck = false;
    el.oninput = commit;
    return el;
  }
  function icon(label: string, shape: typeof X, action: () => void) {
    const el = button("", action);
    el.title = label;
    el.setAttribute("aria-label", label);
    el.append(createElement(shape));
    return el;
  }
  const input = field("查找"),
    replacement = field("替换为");
  input.setAttribute("main-field", "true");
  const expand = icon("显示替换", ChevronRight, () => {
    replaceRow.hidden = !replaceRow.hidden;
    expand.setAttribute("aria-expanded", String(!replaceRow.hidden));
    expand.title = replaceRow.hidden ? "显示替换" : "收起替换";
    expand.setAttribute("aria-label", expand.title);
    (replaceRow.hidden ? input : replacement).focus();
    avoidMatch();
  });
  expand.setAttribute("aria-expanded", "false");
  replaceRow.hidden = true;
  const pressed = (el: HTMLElement) =>
    el.getAttribute("aria-pressed") === "true";
  function option(label: string, shape: typeof X) {
    const el = icon(label, shape, () => {
      el.setAttribute("aria-pressed", String(!pressed(el)));
      commit();
      input.focus();
    });
    return el;
  }
  const matchCase = option("区分大小写", CaseSensitive),
    word = option("全字匹配", WholeWord),
    regex = option("正则表达式", Regex);
  const count = document.createElement("output");
  const prev = icon("上一个 (Shift+Enter)", ArrowUp, () => findPrevious(view));
  const next = icon("下一个 (Enter)", ArrowDown, () => findNext(view));
  const one = button("替换", () => replaceNext(view)),
    all = button("全部替换", () => replaceAll(view));
  row.append(
    expand,
    input,
    matchCase,
    word,
    regex,
    count,
    prev,
    next,
    icon("关闭 (Esc)", X, () => closeSearchPanel(view)),
  );
  replaceRow.append(replacement, one, all);
  function commit() {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: input.value,
          replace: replacement.value,
          caseSensitive: pressed(matchCase),
          wholeWord: pressed(word),
          regexp: pressed(regex),
        }),
      ),
    });
  }
  dom.onkeydown = (e) => {
    if (e.isComposing) return;
    if (runScopeHandlers(view, e, "search-panel")) e.preventDefault();
    else if (
      e.key === "Enter" &&
      (e.target === input || e.target === replacement)
    ) {
      e.preventDefault();
      (e.target === replacement
        ? replaceNext
        : e.shiftKey
          ? findPrevious
          : findNext)(view);
    }
  };
  // The first line cannot scroll any farther down to clear a floating panel.
  function avoidMatch() {
    view.requestMeasure({
      key: dom,
      read() {
        const match = view.dom
          .querySelector(".cm-searchMatch-selected")
          ?.getBoundingClientRect();
        if (!match) return "";
        const box = dom.getBoundingClientRect(),
          top = view.dom.getBoundingClientRect().top;
        if (
          match.right <= box.left ||
          match.top >= top + box.height + 10 ||
          match.bottom <= top
        )
          return "";
        return Math.round(match.bottom - top + 6) + "px";
      },
      write(offset) {
        if (dom.parentElement) dom.parentElement.style.top = offset;
      },
    });
  }
  let query: SearchQuery;
  const matches = new Map<number, { to: number; index: number }>();
  function sync(changed = false) {
    const current = getSearchQuery(view.state);
    if (changed || query !== current) {
      query = current;
      if (input.value !== query.search) input.value = query.search;
      if (replacement.value !== query.replace)
        replacement.value = query.replace;
      matchCase.setAttribute("aria-pressed", String(query.caseSensitive));
      word.setAttribute("aria-pressed", String(query.wholeWord));
      regex.setAttribute("aria-pressed", String(query.regexp));
      matches.clear();
      if (query.valid) {
        const cursor = query.getCursor(view.state);
        for (let step = cursor.next(); !step.done; step = cursor.next()) {
          const { from, to } = step.value;
          matches.set(from, { to, index: matches.size + 1 });
        }
      }
      for (const el of [prev, next, one, all]) el.disabled = !matches.size;
      input.setAttribute(
        "aria-invalid",
        String(!!query.search && !query.valid),
      );
    }
    const { from, to } = view.state.selection.main;
    const hit = matches.get(from),
      index = hit?.to === to ? hit.index : 0;
    count.textContent = !query.search
      ? ""
      : !query.valid
        ? "表达式无效"
        : index
          ? index + "/" + matches.size
          : matches.size + " 项";
  }
  sync();
  return {
    dom,
    top: true,
    mount() {
      input.select();
      avoidMatch();
    },
    update(u) {
      if (u.docChanged || u.selectionSet || getSearchQuery(u.state) !== query) {
        sync(u.docChanged);
        avoidMatch();
      }
    },
  };
}

export const documentSearch = search({
  createPanel: panel,
  scrollToMatch: (range) =>
    EditorView.scrollIntoView(range, { y: "nearest", yMargin: 100 }),
});

export function find(view: EditorView, replace: boolean) {
  const { from, to } = view.state.selection.main;
  openSearchPanel(view);
  // CodeMirror only pre-fills short selections.
  if (to - from > 100) {
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          ...getSearchQuery(view.state),
          search: view.state.sliceDoc(from, to).replaceAll("\n", "\\n"),
        }),
      ),
    });
  }
  const expand = view.dom.querySelector<HTMLButtonElement>(
    ".find-panel [aria-expanded]",
  )!;
  if ((expand.getAttribute("aria-expanded") === "true") !== replace)
    expand.click();
  view.dom.querySelector<HTMLInputElement>("[main-field]")!.select();
}
