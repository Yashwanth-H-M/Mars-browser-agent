// The probe: the only code that runs in the page. It runs in an isolated world, so the page cannot see or alter it, and
// it never computes accessible names.
//
// `probeMain` must stay self-contained: it is turned into a string with Function.prototype.toString and evaluated
// in the page, so it may not reference anything outside its own body (no imports, no module constants).

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface ProbeState {
  connected: boolean;
  tag: string;
  type: string;
  role: string;
  visible: boolean;
  /** Not disabled, aria-disabled or inert, including through ancestors and fieldsets. */
  enabled: boolean;
  /** An input, textarea or contenteditable that is not read-only (and not disabled). */
  editable: boolean;
  contentEditable: boolean;
  checked: boolean | 'mixed' | null;
  value: string | null;
  inShadow: boolean;
  /** For masking decisions in core. */
  autocomplete: string;
  name: string;
  id: string;
  /** A native select: whether several options can be selected. */
  multiple: boolean;
  /** The element has focus (through shadow roots). */
  focused: boolean;
}

/** Structural facts for the sensitivity classifier; the probe never decides the category. */
export interface FormFacts {
  tag: string;
  type: string;
  /** class and test IDs (data-testid, data-test, data-qa), for the delete vocabulary. */
  classes: string;
  isLink: boolean;
  /** A button with no type or type=submit, or an input of type submit or image, that has a form owner. */
  submitter: boolean;
  /** A field Enter can submit from: an input that takes text, or a select. */
  field: boolean;
  form: null | {
    /** The submitter's method and address (its formmethod and formaction, else the form's). */
    method: string;
    action: string;
    /** role=search, a type=search input, or a single-field form submitted with GET. */
    search: boolean;
    fields: number;
    /** Fields that block implicit submission in Chrome: text, search, url, tel, email, password, number. */
    blockingFields: number;
    hasSubmitButton: boolean;
    /** The button Enter in this element submits through: for a text field the form's default button (its first
     *  submit button in tree order, wherever it sits), for any other control the first one that is not disabled.
     *  `name` is the probe's approximation; the gate adds Chrome's accessible name. */
    defaultButton: null | { name: string; disabled: boolean; accessibleName?: string };
  };
  /** A money amount in the element or its parent (huashu's rule: wider containers gave false positives). */
  money: string;
  /** A place to type text: a textarea, a contenteditable element, or an input that takes text. */
  textEntry: boolean;
  /**
   * A search field: type=search, role searchbox or combobox, inside role=search or a <search> element, or a name,
   * placeholder or label that is search vocabulary.
   */
  searchField: boolean;
  /** An explicit search control or landmark, independent of labels and field count. */
  explicitSearch?: boolean;
  drawingSurface?: boolean;
  localFeedback?: boolean;
  slider?: boolean;
}

/** Where activating an element (or pressing Enter in it) would navigate (policy layer 2). */
export interface NavigationTarget {
  kind: 'link' | 'form';
  url: string;
  method: string;
  newTab: boolean;
}

export interface OptionResult {
  ok: boolean;
  error?: 'NO_SUCH_OPTION' | 'AMBIGUOUS_OPTION';
  /** Every option, for error messages; the controller decides what of it may be printed. */
  options: SelectedOption[];
  /** Labels of the options selected when the events had run (a synchronous change handler included). */
  selected: string[];
  /** The options the request matched, by index and value (their identity), with labels for display. */
  requested?: SelectedOption[];
  /** Requested values that matched more than one option, or none. */
  problem?: string;
}

/** A select option: its index and value identify it; its label is for display. */
export interface SelectedOption {
  index: number;
  value: string;
  label: string;
}

export interface HitVerdict {
  accepted: boolean;
  /** inside: the target or a node inside it; label: a label of the target, off its interactive content;
   *  nested: a separate control inside the target (a button inside a clickable card), which would take the click;
   *  ancestor: an ancestor of the target would receive the click; other: anything else. */
  kind: 'inside' | 'label' | 'nested' | 'ancestor' | 'other';
}

export interface GuardReport {
  /** none: no press reached this document; passed: the press hit the target; cancelled: it did not, and the
   *  sequence was cancelled before any page handler ran. */
  verdict: 'none' | 'passed' | 'cancelled';
  /** What was at the press point, when the guard cancelled. */
  hit: string;
  /** Trusted event types seen while armed, in order (the first 100). */
  seen: string[];
  /** Text mode: keydown and beforeinput events accepted at the target, so the controller can tell that each key or
   *  insertion of a sequence arrived there. Pointer mode: press events (pointerdown, mousedown) accepted. */
  accepted?: number;
  /** Text mode: keyups that arrived elsewhere after their key was accepted (the key's own default action, such as
   *  Tab or a submission, moved focus); they are withheld from the page, and are not a failure. */
  strayKeyups?: number;
}

/** The text guard between two keys of a sequence. */
export interface GuardStep extends GuardReport {
  /** The guard is still installed (it lapses 4 s after the last step). */
  armed: boolean;
  /** Focus is on the target now. */
  focusOk: boolean;
  /** What has focus now. */
  focus: string;
}

export interface ScrollInfo {
  ancestors?: Array<{ id: number; top: number; left: number }>;
  top: number;
  left: number;
  height: number;
  width: number;
  clientHeight: number;
  clientWidth: number;
}

/** Page-level facts for effect evidence version 2. */
export interface PageFacts {
  /** Text of alert and live regions. */
  alerts: string[];
  /** Validation messages of invalid fields. */
  invalid: string[];
  /** Open dialogs and modal layers, described. */
  layers: string[];
}

type CanvasPoint = { x: number; y: number };
export interface ProbeApi {
  paintSelection(el: Element, role: string, name: string): { x: number; y: number; selected: boolean } | null;
  canvasPath(
    el: Element,
    stroke: CanvasPoint[],
    phase: 'check' | 'start' | 'end',
  ): { points: CanvasPoint[]; geometry: string; changed: boolean } | null;
  version: number;
  state(el: Element): ProbeState;
  sliderTrack(
    el: Element,
    requested: number,
  ): {
    min: number;
    max: number;
    now: number;
    step: number | 'any' | null;
    left: number;
    width: number;
    y: number;
    end: number;
    pixelGap: boolean;
  } | null;
  textDigest(el: Element, max?: number): string;
  nameSources(el: Element): string;
  mutations(): number;
  hitAccepts(target: Element, hit: Node): HitVerdict;
  describe(el: Node): string;
  armGuard(target: Element, mode: 'pointer' | 'stroke' | 'text', lifetimeMs?: number, unfocused?: boolean): void;
  armAncestorGuard(lifetimeMs?: number): void;
  armAwayGuard(lifetimeMs?: number): void;
  armDocumentGuard(lifetimeMs?: number): void;
  armBlockGuard(kind: 'pointer' | 'text', lifetimeMs?: number): void;
  stepGuard(lifetimeMs?: number): GuardStep;
  renewGuard(lifetimeMs?: number): boolean;
  readGuard(): GuardReport;
  disarm(): void;
  scrollInfo(el: Element | null, includeAncestors?: boolean): ScrollInfo;
  viewport(): { width: number; height: number };
  selectOption(el: Element, values: string[]): OptionResult;
  selectedOptions(el: Element): SelectedOption[];
  selectContents(el: Element): boolean;
  isEditor?(el: Element): boolean;
  editorValue?(el: Element): string | null;
  watchBlock(el: Element): string;
  blockMutations(): number;
  unwatchBlock?(): void;
  hasText(text: string): boolean;
  hoverFeedback(el: Element): {
    associated: boolean;
    over: boolean;
    visible: boolean;
    status: 'shown' | 'hidden' | null;
  };
  navigationTarget(el: Element, mode: 'activate' | 'enter'): NavigationTarget | null;
  focused(): Element | null;
  activeIn(root: Node): Element | null;
  documentFocused(): boolean;
  formFacts(el: Element): FormFacts;
  defaultButtonOf(el: Element): Element | null;
  approximateName(el: Element): string;
  labelFor(input: Element): Element | null;
  labelPoint(input: Element): { fx: number; fy: number } | null;
  pageFacts(): PageFacts;
  contextOf(container: Element, target: Element): { inside: boolean; text: string; shown: string };
  setNativeValue(el: Element, value: string): string;
  fileInputFacts(el: Element): FileInputFacts;
  fileChunk(el: Element, key: string, chunk: string, offset: number): number;
  discardFiles(el: Element, keys: string[]): void;
  setFiles(el: Element, specs: Array<{ key: string; name: string; mimeType: string }>): FileInfo[];
  fileList(el: Element): FileInfo[];
}

/** A file input, for `upload`. */
export interface FileInputFacts {
  isFileInput: boolean;
  multiple: boolean;
  accept: string;
  disabled: boolean;
}

export interface FileInfo {
  name: string;
  size: number;
  type: string;
}

export function probeMain(): void {
  const g = globalThis as any;
  if (g.__nbProbe) return;

  let mutationCount = 0;
  /** File bytes for `upload`, as base64 chunks by key, until the files are built. */
  const fileChunks = new Map<string, { chunks: string[]; size: number; timer: ReturnType<typeof setTimeout> }>();
  const dropFile = (key: string) => {
    const file = fileChunks.get(key);
    if (file) clearTimeout(file.timer);
    fileChunks.delete(key);
  };
  try {
    new MutationObserver(records => {
      mutationCount += records.length;
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  } catch {
    // A document without a root yet; counting starts with the next document.
  }

  const disabledByAncestor = (el: Element): boolean => {
    for (let node: Element | null = el; node;) {
      if ((node as HTMLElement).inert) return true;
      if (node.getAttribute('aria-disabled') === 'true') return true;
      // A disabled fieldset disables its controls, except those in its first legend.
      if (node.tagName === 'FIELDSET' && node !== el) {
        if ((node as HTMLFieldSetElement).disabled) {
          const legend = node.querySelector(':scope > legend');
          if (!legend || !legend.contains(el)) return true;
        }
      } else if ((node as any).disabled === true && 'disabled' in node) return true;
      const parent: Node | null = node.parentNode;
      node = parent instanceof ShadowRoot ? parent.host : (parent as Element | null);
      if (node && node.nodeType !== 1) node = null;
    }
    return false;
  };

  /** Parent in the composed tree: a shadow root's host, otherwise the parent node. */
  const composedParent = (n: Node): Node | null => {
    const p = n.parentNode;
    return p instanceof ShadowRoot ? p.host : p;
  };
  // Opaque probe-local IDs let the caller compare offsets only on the same composed path.
  const scrollIds = new WeakMap<Element, number>();
  let nextScrollId = 0;
  const INTERACTIVE =
    'a[href], button, input, select, textarea, summary, [contenteditable=""], [contenteditable="true"], [tabindex]';
  /** The top-level container element of a code editor (Ace, Monaco, CodeMirror) */
  const EDITOR_CONTAINER_SEL =
    '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [data-mode-id], [data-editor], [class*="editor-container" i], [class*="code-editor" i], [class*="CodeEditor" i], [role="code"]';
  /** Any element that is part of a code editor, including internal child elements */
  const EDITOR_SEL =
    '.ace_editor, .monaco-editor, .CodeMirror, .cm-editor, [data-mode-id], [data-editor], [class*="editor-container" i], [class*="code-editor" i], [class*="CodeEditor" i], [role="code"], .cm-scroller, .cm-content, .view-lines, [class*="monaco-"], [class*="monaco_"], [class*="CodeMirror"], [class*="cm-"], [class*="ace_"]';
  /** Finds the enclosing editor container for an element, or the element itself if it is the container */
  const editorContainerOf = (el: Element | null): Element | null => {
    if (!el) return null;
    return (
      el.closest(EDITOR_CONTAINER_SEL) ||
      el.closest('[class*="editor" i]') ||
      (el.matches(EDITOR_CONTAINER_SEL) ? el : null)
    );
  };
  /** Extracts full source code text from code editors (Monaco, Ace, CodeMirror, or virtualized lines) */
  const getEditorValue = (el: Element | null): string | null => {
    if (!el) return null;
    const container = editorContainerOf(el) || el.closest(EDITOR_SEL) || el.querySelector(EDITOR_SEL);
    if (!container) return null;

    // 1. Ace Editor
    const ace = (container as any).env?.editor || (el as any).env?.editor;
    if (ace && typeof ace.getValue === 'function') {
      try {
        const val = ace.getValue();
        if (typeof val === 'string' && val.length > 0) return val;
      } catch {
        // fallback
      }
    }

    // 2. Monaco Editor
    try {
      const monaco = (window as any).monaco;
      if (monaco?.editor) {
        if (typeof monaco.editor.getEditors === 'function') {
          const editors = monaco.editor.getEditors();
          if (editors && editors.length > 0) {
            for (const ed of editors) {
              const dom = ed.getDomNode?.();
              if (dom && (dom === container || container.contains(dom) || dom.contains(container))) {
                const val = ed.getValue?.();
                if (typeof val === 'string' && val.length > 0) return val;
              }
            }
            const firstVal = editors[0].getValue?.();
            if (typeof firstVal === 'string' && firstVal.length > 0) return firstVal;
          }
        }
        if (typeof monaco.editor.getModels === 'function') {
          const models = monaco.editor.getModels();
          if (models && models.length > 0) {
            const val = models[0].getValue?.();
            if (typeof val === 'string' && val.length > 0) return val;
          }
        }
      }
    } catch {
      // fallback
    }

    // 3. CodeMirror 5
    const cm5 = (container as any).CodeMirror || (container.querySelector('.CodeMirror') as any)?.CodeMirror;
    if (cm5 && typeof cm5.getValue === 'function') {
      try {
        const val = cm5.getValue();
        if (typeof val === 'string' && val.length > 0) return val;
      } catch {
        // fallback
      }
    }

    // 4. CodeMirror 6
    try {
      const cmView = (container as any).cmView || (container.querySelector('.cm-editor') as any)?.cmView;
      if (cmView?.view?.state?.doc) {
        const docStr = cmView.view.state.doc.toString();
        if (typeof docStr === 'string' && docStr.length > 0) return docStr;
      }
    } catch {
      // fallback
    }

    // 5. DOM line reconstruction (essential fallback for virtualized Monaco, CodeMirror, and Ace)
    const viewLines = container.querySelector('.view-lines, [class*="view-lines" i]');
    if (viewLines) {
      const lineEls = [...viewLines.querySelectorAll('.view-line')];
      if (lineEls.length > 0) {
        const joined = lineEls.map(l => (l as HTMLElement).innerText || '').join('\n');
        if (joined.trim().length > 0) return joined;
      }
      const text = (viewLines as HTMLElement).innerText;
      if (text && text.trim().length > 0) return text;
    }

    const cmContent = container.querySelector('.cm-content');
    if (cmContent) {
      const text = (cmContent as HTMLElement).innerText;
      if (text && text.trim().length > 0) return text;
    }

    const aceLayer = container.querySelector('.ace_text-layer');
    if (aceLayer) {
      const text = (aceLayer as HTMLElement).innerText;
      if (text && text.trim().length > 0) return text;
    }

    const innerPre = container.querySelector('pre, code');
    if (innerPre) {
      const text = (innerPre as HTMLElement).innerText;
      if (text && text.trim().length > 0) return text;
    }

    return null;
  };
  /**
   * A control of its own inside a target: native controls, links and the widget roles that activate. Content of an
   * editing host is text, not a control (Chrome does not follow a link there), and controls inside a shadow tree are
   * parts of their host.
   */
  const NESTED_CONTROL =
    'a[href], button, input:not([type=hidden]), select, textarea, summary, [contenteditable]:not([contenteditable=false]), [role=textbox], [role=combobox], iframe, frame, object, embed, [role=button], [role=link], [role=checkbox], [role=radio], [role=switch], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option]';
  /**
   * A form's own property or attribute. A control named `action`, `method`, `target` or `elements` shadows the
   * property of that name on its form (`form.action` is then the control), so they are read through the prototype.
   */
  const formProp = <K extends 'action' | 'method' | 'target' | 'elements'>(form: HTMLFormElement, name: K) =>
    Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, name)!.get!.call(form) as HTMLFormElement[K];
  const formAttr = (form: HTMLFormElement, name: string) => Element.prototype.getAttribute.call(form, name);
  /** Fields that block implicit submission in Chrome when a form has no submit button (dates and times do not). */
  const BLOCKING = ['text', 'search', 'url', 'tel', 'email', 'password', 'number'];
  const isTextField = (e: Element) =>
    e.tagName === 'INPUT' && BLOCKING.includes((e as HTMLInputElement).type || 'text');
  const isSubmitterEl = (e: Element) =>
    (e.tagName === 'BUTTON' && ((e as HTMLButtonElement).type || 'submit') === 'submit') ||
    (e.tagName === 'INPUT' && ['submit', 'image'].includes((e as HTMLInputElement).type));
  /**
   * A form's submit buttons in tree order. `form.elements` leaves out image buttons, which are submit buttons too
   * (and can be the default button), so they are added from the form's tree.
   */
  const submittersOf = (owner: HTMLFormElement): Element[] => {
    const root = owner.getRootNode() as Document | ShadowRoot;
    const images = [...root.querySelectorAll('input[type=image]')].filter(i => (i as HTMLInputElement).form === owner);
    const all = [...new Set([...(formProp(owner, 'elements') as unknown as Element[]), ...images])].filter(
      isSubmitterEl,
    );
    return all.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  };

  /**
   * The button Enter in `el` submits its form through. In a text field it is the form's default button, its first
   * submit button, and a disabled one means no submission. In any other control (a checkbox, a radio, a select, a
   * date or range field) Chrome clicks the first submit button that is not disabled.
   */
  const enterButtonOf = (el: Element, owner: HTMLFormElement): Element | undefined => {
    const all = submittersOf(owner);
    return isTextField(el) ? all[0] : all.find(b => !b.matches(':disabled'));
  };

  /**
   * Elements whose content is never quoted in a message: a select's or a listbox's options and a textarea's text can be
   * secrets.
   */
  const UNQUOTED = new Set(['SELECT', 'TEXTAREA', 'DATALIST', 'OPTION', 'OPTGROUP', 'SCRIPT', 'STYLE', 'TEMPLATE']);

  /**
   * An element's rendered text for messages and evidence, whitespace collapsed, without the content of selects,
   * textareas and options, as the layout's display text. Stops once it has more than `max` characters.
   */
  const unquoted = (el: Element) => UNQUOTED.has(el.tagName) || el.getAttribute('role') === 'option';
  const shownText = (el: Element, max: number): string => {
    if (unquoted(el)) return '';
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode: n =>
        n.nodeType !== Node.ELEMENT_NODE
          ? NodeFilter.FILTER_ACCEPT
          : unquoted(n as Element) || (n as Element).checkVisibility?.() === false
            ? NodeFilter.FILTER_REJECT
            : NodeFilter.FILTER_SKIP,
    });
    let out = '';
    for (let n = walker.nextNode(); n && out.length <= max * 2; n = walker.nextNode()) out += ` ${n.nodeValue ?? ''}`;
    out = out.replace(/\s+/g, ' ').trim();
    if (out.length > max) {
      let to = max - 1;
      if (to > 0 && to < out.length) {
        const code = out.charCodeAt(to - 1);
        if (code >= 0xd800 && code <= 0xdbff) to--;
      }
      out = `${out.slice(0, to)}…`;
    }
    return typeof out.toWellFormed === 'function' ? out.toWellFormed() : out;
  };

  /** A control that holds a value: a text-like input, a textarea or a select (a button's value is its caption). */
  const holdsValue = (e: Element) =>
    e.tagName === 'TEXTAREA' ||
    e.tagName === 'SELECT' ||
    (e.tagName === 'INPUT' &&
      !['checkbox', 'radio', 'button', 'submit', 'reset', 'image'].includes((e as HTMLInputElement).type));

  /**
   * An approximation of an element's name, for the classifier only: never compared with Chrome's. A control that holds
   * a value is named by its labels, never by what it holds.
   */
  const nameOf = (e: Element) =>
    (
      e.getAttribute('aria-label') ||
      (holdsValue(e)
        ? [...((e as HTMLInputElement).labels ?? [])].map(l => shownText(l, 100)).join(' ')
        : (e as HTMLElement).innerText || (e as HTMLInputElement).value) ||
      e.getAttribute('alt') ||
      e.getAttribute('title') ||
      ''
    ).trim();

  const POINTER_EVENTS = [
    'pointerdown',
    'mousedown',
    'pointerup',
    'mouseup',
    'click',
    'auxclick',
    'dblclick',
    'contextmenu',
  ];
  const PRESSES = ['pointerdown', 'mousedown'];
  const TEXT_EVENTS = ['keydown', 'keypress', 'beforeinput', 'input', 'keyup'];
  let guard: {
    report: GuardReport;
    remove: () => void;
    renew: (lifetimeMs: number) => void;
    /** For the text guard: the element keys must go to, and its chain of shadow roots. */
    text?: { target: Element; roots: ShadowRoot[]; accepts: (hit: Element | null) => boolean };
  } | null = null;
  /** The report of the last guard armed in this world, kept after it is removed so it can still be read. */
  let lastReport: GuardReport = { verdict: 'none', hit: '', seen: [] };

  /** Shadow roots from the document down to the target's own root, so closed roots can be entered. */
  const rootsOf = (el: Element): ShadowRoot[] => {
    const roots: ShadowRoot[] = [];
    for (let root = el.getRootNode(); root instanceof ShadowRoot; root = root.host.getRootNode()) roots.unshift(root);
    return roots;
  };
  /** The element at a point, descending through the target's chain of shadow hosts (closed ones included). */
  const deepElementFromPoint = (x: number, y: number, roots: ShadowRoot[]): Element | null => {
    let el = document.elementFromPoint(x, y);
    for (const root of roots) {
      if (!el || el !== root.host) break;
      el = root.elementFromPoint(x, y) ?? el;
    }
    return el;
  };
  /** The focused element, through the target's chain of shadow roots. */
  const deepActiveElement = (roots: ShadowRoot[]): Element | null => {
    let el = document.activeElement;
    for (const root of roots) {
      if (!el || el !== root.host) break;
      el = root.activeElement ?? el;
    }
    while (el?.shadowRoot?.activeElement) el = el.shadowRoot.activeElement;
    return el;
  };

  const install = (
    types: string[],
    handler: (e: Event) => void,
    lifetimeMs: number,
    report: GuardReport,
    text?: { target: Element; roots: ShadowRoot[]; accepts: (hit: Element | null) => boolean },
  ) => {
    for (const type of types) window.addEventListener(type, handler, true);
    const remove = () => {
      for (const type of types) window.removeEventListener(type, handler, true);
      clearTimeout(timer);
      if (guard?.remove === remove) guard = null;
    };
    // A guard never outlives its action, even if the controller cannot disarm it (a dialog blocks the page). A key
    // sequence renews it before every key, so it lasts as long as the sequence does.
    let timer = setTimeout(remove, lifetimeMs);
    const renew = (ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(remove, ms);
    };
    guard = { report, remove, renew, text };
    lastReport = report;
  };
  const note = (report: GuardReport, type: string) => {
    if (report.seen.length < 100) report.seen.push(type);
  };

  let blockCount = 0;
  let blockObserver: MutationObserver | null = null;
  const BLOCKS =
    'form, dialog, [role=dialog], [role=alertdialog], [role=menu], [role=listbox], article, section, li, tr, table, main, nav';

  const strokes = new WeakMap<HTMLCanvasElement, Uint8ClampedArray[]>();
  const api = {
    version: 1,

    // A stroke is confined to the visible content box of one main-document canvas.
    // Keep sparse 2D samples in this isolated world. Only a change flag leaves it.
    paintSelection(el: Element, role: string, name: string) {
      if (
        el.tagName !== 'DIV' ||
        !el.isConnected ||
        el.getRootNode() !== document ||
        disabledByAncestor(el) ||
        el.closest('form,a,label,button,[contenteditable],[role=link],[role=button],[inert]') ||
        el.querySelector('input,textarea,a,button,iframe,[role=button],[role=link]')
      )
        return null;
      const box = el.getBoundingClientRect();
      const center = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      if (!el.contains(center) || box.width < 4 || box.height < 4) return null;
      let selected = false;
      if (role === 'paint-tool' && el.matches('.tools > .tool[title]') && el.getAttribute('title') === name)
        selected = el.classList.contains('selected');
      else if (
        role === 'paint-color' &&
        el.matches('.palette > .color-button[data-color]') &&
        name &&
        el.getAttribute('data-color') === name
      ) {
        selected = el.closest('.color-box')?.querySelector('.foreground-color')?.getAttribute('data-color') === name;
      } else return null;
      return { x: box.left + box.width / 2, y: box.top + box.height / 2, selected };
    },
    canvasPath(el: Element, stroke: CanvasPoint[], phase: 'check' | 'start' | 'end') {
      if (
        el.tagName !== 'CANVAS' ||
        !el.isConnected ||
        el.getRootNode() !== document ||
        disabledByAncestor(el) ||
        el.closest(
          'form,button,a,label,[contenteditable],[role=button],[role=link],[role=slider],[inert],[aria-disabled=true],[aria-readonly=true],[draggable=true]',
        )
      )
        return null;
      const pad = el as HTMLCanvasElement;
      for (let node: Element | null = pad; node; node = node.parentElement) {
        const style = getComputedStyle(node);
        if (
          style.visibility !== 'visible' ||
          Number(style.opacity) < 0.5 ||
          style.rotate !== 'none' ||
          style.scale !== 'none'
        )
          return null;
        if (style.transform !== 'none') {
          const matrix = new DOMMatrixReadOnly(style.transform);
          if (!matrix.is2D || matrix.a <= 0 || matrix.d <= 0 || matrix.b || matrix.c) return null;
        }
        const label = ['id', 'class', 'aria-label', 'title'].map(key => node.getAttribute(key)).join(' ');
        if (
          /captcha|signature|checkout|payment|verification.code|security.check|sign.here|password|quiz|exam[-_ ]/i.test(
            label,
          )
        )
          return null;
      }
      const box = pad.getBoundingClientRect(),
        style = getComputedStyle(pad);
      const sx = box.width / pad.offsetWidth,
        sy = box.height / pad.offsetHeight;
      const px = parseFloat(style.paddingLeft),
        py = parseFloat(style.paddingTop);
      const left = box.left + (pad.clientLeft + px) * sx,
        top = box.top + (pad.clientTop + py) * sy;
      const w = (pad.clientWidth - px - parseFloat(style.paddingRight)) * sx,
        h = (pad.clientHeight - py - parseFloat(style.paddingBottom)) * sy;
      if (
        !(w >= 32 && h >= 32 && w <= 8192 && h <= 8192 && pad.width >= 4 && pad.height >= 4) ||
        (style.objectFit && style.objectFit !== 'fill')
      )
        return null;
      const points = stroke.map(({ x, y }) => ({
        x: Math.floor(left + (x * w) / 1000),
        y: Math.floor(top + (y * h) / 1000),
      }));
      let length = 0;
      for (const [i, p] of points.entries()) {
        const q = points[i - 1] ?? p;
        if (p.x < left || p.x >= left + w || p.y < top || p.y >= top + h) return null;
        const distance = Math.hypot(p.x - q.x, p.y - q.y);
        length += distance;
        if (length > 10000) return null;
        const steps = Math.max(1, Math.ceil(distance / 5));
        for (let j = 1; j <= steps; j++)
          if (document.elementFromPoint(q.x + ((p.x - q.x) * j) / steps, q.y + ((p.y - q.y) * j) / steps) !== pad)
            return null;
      }
      if (stroke.length === 1 ? !pad.matches('.canvas-area > canvas') : length < 2) return null;
      const geometry = [left, top, w, h, pad.width, pad.height].join(',');
      let changed = false;
      if (phase !== 'check') {
        const before = strokes.get(pad);
        strokes.delete(pad);
        const paint = pad.getContext('2d');
        if (!paint) return null;
        try {
          const samples = points.map(
            p =>
              paint.getImageData(
                Math.max(0, Math.floor(((p.x - left) * pad.width) / w) - 1),
                Math.max(0, Math.floor(((p.y - top) * pad.height) / h) - 1),
                3,
                3,
              ).data,
          );
          if (phase === 'start') {
            strokes.set(pad, samples);
            setTimeout(() => {
              if (strokes.get(pad) === samples) strokes.delete(pad);
            }, 15000);
          } else if (before?.length === samples.length)
            changed = samples.some((pixels, i) => pixels.some((value, k) => value !== before[i][k]));
        } catch {
          return null;
        }
      }
      return { points, geometry, changed };
    },

    // Only a single horizontal thumb demonstrably aligned to its parent.
    // Inspect the actual clipping and hit targets, never infer a track from nearby text.
    sliderTrack(el: Element, requested: number) {
      const track = el.parentElement;
      if (
        !track ||
        !el.matches('div[role=slider], span[role=slider]') ||
        !el.isConnected ||
        el.closest('form, button, a, [contenteditable], [aria-readonly=true], [inert]') ||
        disabledByAncestor(el) ||
        getComputedStyle(el).direction !== 'ltr' ||
        el.getAttribute('aria-orientation') === 'vertical' ||
        track.querySelectorAll('[role=slider]').length !== 1 ||
        track.querySelector('input,select,textarea,button,a,iframe,[role=button],[role=link]')
      )
        return null;
      const [min, max, now] = ['min', 'max', 'now'].map(k => Number(el.getAttribute('aria-value' + k)?.trim() || NaN));
      if (![min, max, now, requested].every(Number.isFinite) || max <= min || now < min || now > max) return null;
      const { left, width } = track.getBoundingClientRect();
      const box = el.getBoundingClientRect(),
        y = box.top + box.height / 2,
        x = box.left + box.width / 2;
      const expected = left + ((now - min) / (max - min)) * width;
      const roots = rootsOf(el);
      if (
        width < box.width * 2 ||
        box.width < 1 ||
        box.height < 1 ||
        Math.abs(expected - x) > 2 ||
        !el.contains(deepElementFromPoint(x, y, roots))
      )
        return null;
      const rawStep = (el.getAttribute('step') ?? el.getAttribute('data-step'))?.trim();
      const step = rawStep == null ? null : rawStep === 'any' ? 'any' : Number(rawStep);
      if (typeof step === 'number' && (!Number.isFinite(step) || step <= 0)) return null;
      // Some widgets read integer clientX. Aim at the nearest pixel only if it
      // projects to the desired tick. Keep subpixel precision for continuous sliders.
      const ideal = left + Math.max(0, Math.min(1, (requested - min) / (max - min))) * width;
      const unit = step ?? ([min, max, now, requested].every(Number.isSafeInteger) ? 1 : 'any');
      const nearest = Math.round(ideal);
      const pixelGap =
        unit !== 'any' &&
        Math.round((((nearest - left) / width) * (max - min)) / unit) !== Math.round((requested - min) / unit);
      const end =
        unit !== 'any' && !pixelGap && nearest > left && nearest < left + width && requested > min && requested < max
          ? nearest
          : ideal;
      for (let i = 1; i <= 8; i++) {
        const hit = deepElementFromPoint(x + ((end - x) * i) / 8, y, roots);
        if (!hit || !track.contains(hit) || hit.closest('[contenteditable], [draggable=true]')) return null;
      }
      return { min, max, now, step, left, width, y, end, pixelGap };
    },

    state(el: Element) {
      const tag = el.tagName.toLowerCase();
      const input = el as HTMLInputElement;
      const type = tag === 'input' ? (input.type || 'text').toLowerCase() : '';
      const textInput =
        tag === 'textarea' ||
        (tag === 'input' &&
          !['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'hidden', 'range', 'color'].includes(
            type,
          ));
      const contentEditable = (el as HTMLElement).isContentEditable === true;
      const enabled = !disabledByAncestor(el);
      const readOnly = textInput && (input.readOnly || el.getAttribute('aria-readonly') === 'true');
      const isEditor = Boolean(editorContainerOf(el) || el.closest(EDITOR_SEL) || el.querySelector(EDITOR_SEL));
      const editable = enabled && ((textInput && !readOnly) || contentEditable || isEditor);
      let checked: boolean | 'mixed' | null = null;
      if (tag === 'input' && (type === 'checkbox' || type === 'radio'))
        checked = input.indeterminate ? 'mixed' : input.checked;
      else if (el.hasAttribute('aria-checked')) {
        const a = el.getAttribute('aria-checked');
        checked = a === 'mixed' ? 'mixed' : a === 'true';
      }
      let value: string | null = null;
      const editorVal = isEditor ? getEditorValue(el) : null;
      if (editorVal !== null) {
        value = editorVal;
      } else if (tag === 'input' || tag === 'textarea' || tag === 'select') {
        value = (el as HTMLInputElement).value;
      } else if (el.getAttribute('role') === 'slider') {
        const now = el.getAttribute('aria-valuenow')?.trim();
        if (now && Number.isFinite(Number(now))) value = String(Number(now));
      } else if (contentEditable) {
        value = (el as HTMLElement).innerText;
      }
      // visibility: hidden counts as not visible; opacity 0 does not (Playwright's rule).
      const visible =
        typeof (el as any).checkVisibility === 'function'
          ? (el as any).checkVisibility({ visibilityProperty: true, checkVisibilityCSS: true })
          : true;
      return {
        connected: el.isConnected,
        tag,
        type,
        role: el.getAttribute('role') ?? '',
        visible,
        enabled,
        editable,
        contentEditable,
        checked,
        value,
        inShadow: el.getRootNode() instanceof ShadowRoot,
        autocomplete: (el.getAttribute('autocomplete') ?? '').toLowerCase(),
        name: el.getAttribute('name') ?? '',
        id: el.id,
        multiple: tag === 'select' && (el as HTMLSelectElement).multiple,
        focused: deepActiveElement(rootsOf(el)) === el,
      };
    },

    /**
     * A native select: each requested value matches an option by value, then by label, then by normalized text. None is
     * NO_SUCH_OPTION, several is AMBIGUOUS_OPTION; both list the options and change nothing. Otherwise the options are
     * selected and input and change are dispatched.
     */
    selectOption(el: Element, values: string[]) {
      const select = el as HTMLSelectElement;
      const options = [...select.options];
      const norm = (t: string) => t.replace(/\s+/g, ' ').trim().toLowerCase();
      const listing = options.map(o => ({ index: o.index, value: o.value, label: o.label }));
      const picked: HTMLOptionElement[] = [];
      for (const value of values) {
        let matches = options.filter(o => o.value === value);
        if (!matches.length) matches = options.filter(o => o.label === value);
        if (!matches.length) matches = options.filter(o => norm(o.text) === norm(value));
        if (!matches.length)
          return { ok: false, error: 'NO_SUCH_OPTION' as const, options: listing, selected: [], problem: value };
        if (matches.length > 1)
          return { ok: false, error: 'AMBIGUOUS_OPTION' as const, options: listing, selected: [], problem: value };
        picked.push(matches[0]);
      }
      if (!select.multiple && picked.length > 1) {
        return {
          ok: false,
          error: 'AMBIGUOUS_OPTION' as const,
          options: listing,
          selected: [],
          problem: values.join(', '),
        };
      }
      // What was asked for is read before the events: a change handler may rewrite the option itself.
      const requested = picked.map(o => ({ index: o.index, value: o.value, label: o.label }));
      for (const o of options) o.selected = picked.includes(o);
      select.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      select.dispatchEvent(new Event('change', { bubbles: true }));
      return {
        ok: true,
        options: listing,
        selected: [...select.selectedOptions].map(o => o.label),
        requested,
      };
    },

    /** Whether the element is a file input, and what it takes. */
    fileInputFacts(el: Element) {
      const input = el as HTMLInputElement;
      const isFileInput = el instanceof HTMLInputElement && input.type === 'file';
      return {
        isFileInput,
        multiple: isFileInput && input.multiple,
        accept: isFileInput ? input.accept : '',
        disabled: isFileInput && input.disabled,
      };
    },

    /** Holds one base64 chunk of a file: a large file arrives in several calls. */
    fileChunk(_el: Element, key: string, chunk: string, offset: number) {
      const previous = offset === 0 ? undefined : fileChunks.get(key);
      dropFile(key);
      if (offset !== (previous?.size ?? 0)) throw new Error('Incomplete file transfer');
      const chunks = previous?.chunks ?? [];
      chunks.push(chunk);
      const size = offset + chunk.length;
      fileChunks.set(key, { chunks, size, timer: setTimeout(() => dropFile(key), 60000) });
      return size;
    },
    discardFiles(_el: Element, keys: string[]) {
      for (const key of keys) dropFile(key);
    },

    /**
     * Builds the files from their chunks, puts them in the input through a DataTransfer and dispatches input and
     * change, as a user's choice would. Returns what the input then holds.
     */
    setFiles(el: Element, specs: Array<{ key: string; name: string; mimeType: string }>) {
      const input = el as HTMLInputElement;
      const transfer = new DataTransfer();
      for (const spec of specs) {
        const staged = fileChunks.get(spec.key);
        if (!staged) throw new Error('Missing file transfer');
        dropFile(spec.key);
        const binary = atob(staged.chunks.join(''));
        const bytes = new Uint8Array(binary.length);
        for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
        transfer.items.add(new File([bytes], spec.name, { type: spec.mimeType }));
      }
      input.files = transfer.files;
      input.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return [...(input.files ?? [])].map(f => ({ name: f.name, size: f.size, type: f.type }));
    },

    /** The files a file input holds, for the read-back. */
    fileList(el: Element) {
      return [...((el as HTMLInputElement).files ?? [])].map(f => ({ name: f.name, size: f.size, type: f.type }));
    },

    /** A select's selected options, by index and value, for the read-back after settle. */
    selectedOptions(el: Element) {
      return [...((el as HTMLSelectElement).selectedOptions ?? [])].map(o => ({
        index: o.index,
        value: o.value,
        label: o.label,
      }));
    },

    /** Counts mutations inside the target's enclosing block (evidence version 1). */
    watchBlock(el: Element) {
      blockObserver?.disconnect();
      blockCount = 0;
      let block: Element | null = el.closest(BLOCKS);
      if (!block) {
        const root = el.getRootNode();
        block = root instanceof ShadowRoot ? root.host : document.body;
      }
      blockObserver = new MutationObserver(records => {
        blockCount += records.length;
      });
      blockObserver.observe(block ?? document.documentElement, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      return api.describe(block ?? document.documentElement);
    },

    blockMutations() {
      return blockCount;
    },

    unwatchBlock() {
      blockObserver?.disconnect();
      blockObserver = null;
    },

    /**
     * Where the element would navigate: the href of the link it is or sits inside (javascript: links do not
     * navigate), the formaction of a submit button with a form owner, or, for Enter in a field, its form's action.
     */
    navigationTarget(el: Element, mode: 'activate' | 'enter') {
      for (let n: Node | null = el; n; n = composedParent(n)) {
        if (n.nodeType !== 1) continue;
        const e = n as HTMLAnchorElement;
        if ((e.tagName === 'A' || e.tagName === 'AREA') && e.hasAttribute('href')) {
          const url = e.href;
          if (url.toLowerCase().startsWith('javascript:')) return null;
          return { kind: 'link' as const, url, method: 'GET', newTab: !!e.target && e.target !== '_self' };
        }
      }
      const control = el as HTMLButtonElement;
      const form = (control as any).form as HTMLFormElement | null | undefined;
      if (!form) return null;
      const submitter = isSubmitterEl(el);
      if (mode === 'activate' && !submitter) return null;
      // Enter in a field submits through the default button, whose formaction, formmethod and formtarget apply.
      const via = (submitter ? el : mode === 'enter' ? enterButtonOf(el, form) : undefined) as
        HTMLButtonElement | undefined;
      // formAction reflects the document URL when the attribute is absent, so read it only when it is set.
      const url = via?.hasAttribute('formaction') ? via.formAction : formProp(form, 'action');
      const method = (via?.getAttribute('formmethod') || formProp(form, 'method') || 'get').toUpperCase();
      const target = via?.getAttribute('formtarget') || formProp(form, 'target');
      return { kind: 'form' as const, url, method, newTab: !!target && target !== '_self' };
    },

    /** The default button of the element's form owner (its first submit button in tree order), for its AX name. */
    defaultButtonOf(el: Element) {
      const owner = (el as any).form as HTMLFormElement | null | undefined;
      return owner ? (enterButtonOf(el, owner) ?? null) : null;
    },

    /**
     * The name the classifier falls back on when Chrome gives the element none because it is left out of the
     * accessibility tree (aria-hidden): hiding a control from accessibility does not hide its name from the gate.
     */
    approximateName(el: Element) {
      return nameOf(el);
    },

    /** Facts the confirmation gate's classifier needs about the element and its form owner. */
    formFacts(el: Element) {
      const tag = el.tagName.toLowerCase();
      const type = ((el as HTMLInputElement).type ?? '').toLowerCase();
      const testIds = ['data-testid', 'data-test', 'data-qa', 'data-test-id']
        .map(a => el.getAttribute(a) ?? '')
        .join(' ');
      const classes = `${typeof el.className === 'string' ? el.className : ''} ${testIds} ${el.id}`.trim();
      const DATES = ['date', 'month', 'week', 'time', 'datetime-local'];
      const owner = (el as any).form as HTMLFormElement | null | undefined;
      const field = (tag === 'input' && [...BLOCKING, ...DATES].includes(type || 'text')) || tag === 'select';
      let form: FormFacts['form'] = null;
      if (owner) {
        const elements = [...formProp(owner, 'elements')] as Element[];
        const fieldEls = elements.filter(
          e =>
            ['INPUT', 'SELECT', 'TEXTAREA'].includes(e.tagName) &&
            !['hidden', 'submit', 'image', 'button', 'reset'].includes((e as HTMLInputElement).type),
        );
        const blocking = elements.filter(isTextField);
        const submitters = submittersOf(owner);
        const first = enterButtonOf(el, owner) as HTMLButtonElement | HTMLInputElement | undefined;
        // The submission's method and address are the submitter's: the element itself when it is a submit button,
        // otherwise the default button, through which Enter submits. Its formmethod and formaction override the
        // form's (a "Continue" button with formmethod="post" in a GET form posts).
        const via = (isSubmitterEl(el) ? el : first) as HTMLButtonElement | HTMLInputElement | undefined;
        const method = (via?.getAttribute('formmethod') || formAttr(owner, 'method') || 'get').toLowerCase();
        const action = via?.hasAttribute('formaction') ? via.formAction : formProp(owner, 'action');
        const search =
          formAttr(owner, 'role') === 'search' ||
          !!owner.closest('[role=search], search') ||
          elements.some(e => e.tagName === 'INPUT' && (e as HTMLInputElement).type === 'search') ||
          // A single-field GET form is a search form, unless its one field is a textarea (a message, not a query).
          (method === 'get' && fieldEls.length === 1 && fieldEls[0].tagName !== 'TEXTAREA');
        form = {
          method,
          action,
          search,
          fields: fieldEls.length,
          blockingFields: blocking.length,
          hasSubmitButton: submitters.length > 0,
          defaultButton: first ? { name: nameOf(first), disabled: first.matches(':disabled') } : null,
        };
      }
      // A money amount: a number with a currency sign before it or a currency code or word after it.
      const findMoney = (text: string): string => {
        const signs = '$€£¥￥₹₩';
        const codes = ['USD', 'EUR', 'GBP', 'JPY', 'CNY', 'RMB', '元', '円'];
        const number = '\\d[\\d.,]*';
        const before = new RegExp(`[${signs}]\\s?${number}`);
        const after = new RegExp(`${number}\\s?(?:${codes.join('|')})`, 'i');
        return (before.exec(text) ?? after.exec(text))?.[0] ?? '';
      };
      let money = '';
      // Only the element and its parent: a wider container picks up amounts that belong to something else.
      for (const box of [el, el.parentElement]) {
        if (!money && box) money = findMoney(((box as HTMLElement).innerText ?? '').trim());
      }
      const html = el as HTMLElement;
      const textEntry =
        tag === 'textarea' ||
        html.isContentEditable === true ||
        (tag === 'input' && [...BLOCKING, ''].includes(type) && type !== 'password');
      const role = (el.getAttribute('role') ?? '').toLowerCase();
      const words = [el.getAttribute('name'), el.getAttribute('placeholder'), el.getAttribute('aria-label'), el.id]
        .filter(Boolean)
        .join(' ');
      const searchField =
        type === 'search' ||
        role === 'searchbox' ||
        role === 'combobox' ||
        !!el.closest('[role=search], search') ||
        /\b(search|query|find|lookup)\b|^q$|搜索|查找|検索/i.test(words);
      return {
        tag,
        type,
        classes,
        textEntry,
        searchField,
        explicitSearch: type === 'search' || role === 'searchbox' || !!el.closest('[role=search], search'),
        slider:
          role === 'slider' && (tag === 'div' || tag === 'span') && !el.closest('form, a, button, [contenteditable]'),
        drawingSurface:
          (tag === 'canvas' || tag === 'div') &&
          el.matches('.canvas-area > canvas,.tools > .tool[title],.palette > .color-button[data-color]') &&
          !el.closest('form,a,button,dialog,[role=dialog],[contenteditable],[inert]') &&
          !!document.querySelector('.canvas-area > canvas') &&
          !!document.querySelector('.tools > .tool[title]') &&
          !!document.querySelector('.palette > .color-button[data-color]'),
        localFeedback:
          tag === 'button' &&
          type === 'button' &&
          !owner &&
          !el.closest('a, form, [role=form], dialog, [role=dialog], [contenteditable]') &&
          !el.matches('[form],[formaction],[popovertarget],[commandfor],[onclick],[ondblclick],[oncontextmenu]') &&
          el.parentElement?.querySelectorAll('button,a,input,select,textarea,[role=button],[role=link]').length === 1 &&
          !!el.parentElement.querySelector(':scope > output, :scope > [role=status], :scope > .status'),
        isLink: !!el.closest('a[href], area[href]'),
        submitter: isSubmitterEl(el) && !!owner,
        field,
        form,
        money,
      };
    },

    /** The first rendered label of a checkbox or radio (a wrapping label, or one whose for names it). */
    labelFor(input: Element) {
      const labels = [...((input as HTMLInputElement).labels ?? [])];
      const found = labels.find(l => l.getClientRects().length > 0 && l.getBoundingClientRect().width > 0);
      if (found) return found;
      let p = input.parentElement;
      while (p && p !== (input.ownerDocument || document).body) {
        if (p.getClientRects().length > 0 && p.getBoundingClientRect().width > 0) return p;
        p = p.parentElement;
      }
      return null;
    },

    /**
     * A point in the label, as fractions of its box, where a click activates the input: the hit rule must accept
     * it, so it is never on a link, button or other control inside the label.
     */
    labelPoint(input: Element) {
      const label = api.labelFor(input);
      if (!label) return null;
      const r = label.getBoundingClientRect();
      const roots = rootsOf(label);
      for (const fy of [0.5, 0.3, 0.7]) {
        for (const fx of [0.5, 0.1, 0.2, 0.3, 0.4, 0.6, 0.7, 0.8, 0.9, 0.05, 0.95]) {
          const hit = deepElementFromPoint(r.left + fx * r.width, r.top + fy * r.height, roots);
          if (hit && api.hitAccepts(input, hit).accepted) return { fx, fy };
        }
      }
      return null;
    },

    /** Alert and live-region text, validation messages and open dialogs or modal layers (evidence version 2). */
    pageFacts() {
      const text = (el: Element) => shownText(el, 120);
      const visible = (el: Element) => (el as HTMLElement).getClientRects().length > 0;
      const alerts = [
        ...document.querySelectorAll('[role=alert], [role=status], [aria-live=assertive], [aria-live=polite], output'),
      ]
        .filter(visible)
        .map(text)
        .filter(Boolean);
      const invalid = [...document.querySelectorAll(':invalid')]
        .filter(el => 'validationMessage' in el && (el as HTMLInputElement).validationMessage && el.tagName !== 'FORM')
        .map(el => (el as HTMLInputElement).validationMessage);
      const layers = [
        ...document.querySelectorAll('dialog[open], [role=dialog], [role=alertdialog], [aria-modal=true]'),
      ]
        .filter(visible)
        .map(
          el =>
            `${el.getAttribute('role') ?? el.tagName.toLowerCase()} "${el.getAttribute('aria-label') ?? shownText(el, 60)}"`,
        );
      return { alerts, invalid, layers };
    },

    /**
     * The record context check: is the target still inside the container, and what is the container's text: its digest,
     * compared and never printed, and the text a message may quote (`shownText`).
     */
    contextOf(container: Element, target: Element) {
      let inside = false;
      for (let n: Node | null = target; n; n = composedParent(n)) if (n === container) inside = true;
      return { inside, text: api.textDigest(container, 2000), shown: shownText(container, 80) };
    },

    /** The focused element of this document, through open and closed shadow roots it can reach. */
    focused() {
      let a: Element | null = document.activeElement;
      while (a && a.shadowRoot && a.shadowRoot.activeElement) a = a.shadowRoot.activeElement;
      return a;
    },

    /** This document has focus and no element in it does (keys go to the body). */
    documentFocused() {
      const active = document.activeElement;
      return document.hasFocus() && (!active || active === document.body || active === document.documentElement);
    },

    /** The focused element inside a shadow root, closed ones included (the controller resolves the root). */
    activeIn(root: Node) {
      return (root as ShadowRoot).activeElement ?? null;
    },

    /** Only the target's own description or local tooltip/status can establish a reveal.
     * Never return page strings. Text may exist in the DOM even while fully transparent. */
    hoverFeedback(el: Element) {
      const visible = (node: Element) => {
        if (
          !node.isConnected ||
          node.closest('[hidden],[aria-hidden=true]') ||
          !node.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
        )
          return false;
        const b = node.getBoundingClientRect();
        return b.width > 0 && b.height > 0 && b.right > 0 && b.bottom > 0 && b.left < innerWidth && b.top < innerHeight;
      };
      const tips = new Set<Element>();
      const selector = '[role=tooltip],.tooltip,.tooltiptext,.tooltip-text,.tooltip-content,[data-tooltip-content]';
      for (const id of (el.getAttribute('aria-describedby') || '').split(/\s+/).slice(0, 8)) {
        const node = id && el.ownerDocument.getElementById(id);
        if (node && node.matches(selector)) tips.add(node);
      }
      // Do not assert an association using a page-wide status, another control or an enclosing wrapper.
      let status: 'shown' | 'hidden' | null = null;
      let box = el.parentElement;
      for (
        let i = 0;
        i < 2 && box && box !== document.body && box !== document.documentElement;
        i++, box = box.parentElement
      ) {
        const controls = box.querySelectorAll('button,a[href],input,select,textarea,[role=button],[data-tooltip]');
        if (Array.from(controls).some(other => other !== el && !other.contains(el) && !el.contains(other))) break;
        if (!tips.size) for (const node of box.querySelectorAll(selector)) if (!node.contains(el)) tips.add(node);
        for (const node of box.querySelectorAll('output,[role=status],.status,[aria-live]')) {
          if (!visible(node)) continue;
          const msg = /^(?:status\s*:\s*)?tool\s*tip\s+(visible|shown|hidden)\b/i.exec(
            (node as HTMLElement).innerText?.trim() || '',
          );
          if (msg) status = msg[1].toLowerCase() === 'hidden' ? 'hidden' : 'shown';
        }
        if (status) break;
      }
      return {
        associated:
          tips.size > 0 || !!status || el.matches('[data-tooltip],[data-toggle=tooltip],[data-bs-toggle=tooltip]'),
        over: el.isConnected && el.matches(':hover') && visible(el),
        visible:
          tips.size === 1 && Array.from(tips).some(node => visible(node) && !!(node as HTMLElement).innerText?.trim()),
        status,
      };
    },

    /** Whether the page's visible text contains `text` (whitespace collapsed). */
    hasText(text: string) {
      const norm = (t: string) => t.replace(/\s+/g, ' ').trim();
      return norm(document.body?.innerText ?? '').includes(norm(text));
    },

    isEditor(el: Element) {
      return Boolean(editorContainerOf(el) || el.closest(EDITOR_SEL) || el.querySelector(EDITOR_SEL));
    },

    editorValue(el: Element) {
      return getEditorValue(el);
    },

    /** Selects the whole content of a focused field or editor, so the next insertion replaces it. */
    selectContents(el: Element) {
      const container = editorContainerOf(el) || el.closest(EDITOR_SEL) || el.querySelector(EDITOR_SEL);
      if (container) {
        const monaco = (window as any).monaco;
        if (monaco?.editor) {
          try {
            const editors = monaco.editor.getEditors?.() ?? [];
            for (const ed of editors) {
              const dom = ed.getDomNode?.();
              if (dom && (dom === container || container.contains(dom) || dom.contains(container))) {
                ed.focus?.();
                const model = ed.getModel?.();
                if (model) {
                  ed.setSelection?.(model.getFullModelRange?.());
                  return true;
                }
              }
            }
          } catch {
            // fallback
          }
        }
        const ace = (container as any).env?.editor || (el as any).env?.editor;
        if (ace && typeof ace.selectAll === 'function') {
          try {
            ace.selectAll();
            return true;
          } catch {
            // fallback
          }
        }
        const input = (container as Element).querySelector('textarea, [contenteditable="true"]') ?? el;
        try {
          (input as HTMLElement).focus?.();
          document.execCommand('selectAll');
          return true;
        } catch {
          // fallback
        }
      }
      const tag = el.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') {
        try {
          (el as HTMLInputElement).select();
          return true;
        } catch {
          return false;
        }
      }
      const selection = (el.getRootNode() as Document).getSelection?.() ?? document.getSelection();
      if (!selection) return false;
      const range = document.createRange();
      range.selectNodeContents(el);
      selection.removeAllRanges();
      selection.addRange(range);
      return true;
    },

    /** Date, time, colour and range inputs: the native prototype value setter, then input and change. */
    setNativeValue(el: Element, value: string) {
      const proto = Object.getPrototypeOf(el);
      const setter =
        Object.getOwnPropertyDescriptor(proto, 'value')?.set ??
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
      return (el as HTMLInputElement).value;
    },

    /**
     * The text digest: descendant text nodes in tree order, excluding shadow trees and frame content, whitespace
     * collapsed, first `max` characters (80 by default).
     */
    textDigest(el: Element, max = 80) {
      let out = '';
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      // Whitespace is collapsed as text is added, and reading stops once more than `max` characters are held: the
      // same steps as the capture's digest (`digestOf` in layout.ts), so indentation cannot make the two differ.
      for (let n = walker.nextNode(); n && out.length <= max; n = walker.nextNode())
        out = (out + (n.nodeValue ?? '')).replace(/\s+/g, ' ').trimStart();
      return out.trim().slice(0, max);
    },

    /**
     * What a layout ref's name can come from besides its text: its `aria-label`, `aria-labelledby` and `title`
     * attributes as written, and the text digests of a field's labels, sorted. One definition, shared with capture
     * (`nameSources` in layout.ts); fields separated by U+001F.
     */
    nameSources(el: Element) {
      const attrs = ['aria-label', 'aria-labelledby', 'title'].map(a => el.getAttribute(a) ?? '');
      const labelled = ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName)
        ? [...((el as HTMLInputElement).labels ?? [])].map(l => api.textDigest(l)).sort()
        : [];
      return [...attrs, ...labelled].join('\u001f');
    },

    mutations() {
      return mutationCount;
    },

    /** The hit rule: whether a hit-test result counts as a hit on the target. */
    hitAccepts(target: Element, hit: Node) {
      // A hit inside the target is accepted unless it is on a separate control inside it: that control would take
      // the click, and nobody classified it.
      let nested: Element | null = null;
      for (let n: Node | null = hit; n; n = composedParent(n)) {
        if (n === target) {
          return nested ? { accepted: false, kind: 'nested' as const } : { accepted: true, kind: 'inside' as const };
        }
        if (n.nodeType === 1) {
          const el = n as Element;
          if (!nested && el.matches(NESTED_CONTROL)) nested = el;
        }
      }
      // A label whose control is the target activates it, unless the hit is on interactive content in the label.
      for (let n: Node | null = hit; n; n = composedParent(n)) {
        if (n.nodeType !== 1) continue;
        const el = n as Element;
        if (el.tagName === 'LABEL') {
          if ((el as HTMLLabelElement).control === target) return { accepted: true, kind: 'label' as const };
          break;
        }
        if (el.matches(INTERACTIVE) || el.matches(NESTED_CONTROL)) break;
      }
      for (let n: Node | null = target; n; n = composedParent(n)) {
        if (n === hit) return { accepted: false, kind: 'ancestor' as const };
      }
      return { accepted: false, kind: 'other' as const };
    },

    /**
     * The dispatch-time guard. Listens on the window in the capture phase; when the trusted press arrives it re-applies
     * the hit rule at the event's coordinates. A failed check cancels the press and every later event of the sequence,
     * so no page handler runs and no default action happens.
     * In text mode it checks that every key and insertion of the sequence goes to the target, since a page handler
     * can move focus between two keys. Keys go to the element that has focus, so only the target itself is accepted:
     * a control inside it (a button in an editor) is another element, which nothing classified.
     */
    armGuard(target: Element, mode: 'pointer' | 'stroke' | 'text', lifetimeMs = 4000, unfocused = false) {
      guard?.remove();
      const roots = rootsOf(target);
      // No descendant inherits text authority, including when the guard starts on the body.
      const accepts = (hit: Element | null) =>
        hit === target || (unfocused && (!hit || hit === document.documentElement));
      const report: GuardReport =
        mode === 'text'
          ? { verdict: 'none', hit: '', seen: [], accepted: 0, strayKeyups: 0 }
          : { verdict: 'none', hit: '', seen: [], accepted: 0 };
      const cancel = (e: Event) => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      const handler = (e: Event) => {
        if (!e.isTrusted) return;
        note(report, e.type);
        if (report.verdict === 'cancelled') return cancel(e);
        let hit: Element | null = null;
        if (mode !== 'text') {
          if (mode === 'pointer' && !PRESSES.includes(e.type)) return;
          const m = e as MouseEvent;
          hit = deepElementFromPoint(m.clientX, m.clientY, roots);
        } else {
          hit = deepActiveElement(roots);
        }
        const accepted =
          mode === 'stroke'
            ? hit === target && e.composedPath()[0] === target
            : mode === 'pointer'
              ? !!hit && api.hitAccepts(target, hit).accepted
              : accepts(hit);
        if (accepted) {
          report.verdict = 'passed';
          // Keys and insertions the target took, or, for the pointer, presses (each press is checked).
          if (
            mode === 'pointer' ||
            (mode === 'stroke' && PRESSES.includes(e.type)) ||
            e.type === 'keydown' ||
            e.type === 'beforeinput'
          )
            report.accepted!++;
          return;
        }
        // A keyup elsewhere follows a key the target accepted, whose default action moved focus (Tab, a
        // submission): withheld from the page, but not a failure. Any other event elsewhere cancels the sequence.
        if (mode === 'text' && e.type === 'keyup') {
          report.strayKeyups!++;
          return cancel(e);
        }
        report.verdict = 'cancelled';
        report.hit = hit ? api.describe(hit) : 'nothing';
        cancel(e);
      };
      install(
        mode === 'stroke'
          ? [...POINTER_EVENTS, 'pointermove', 'mousemove']
          : mode === 'pointer'
            ? POINTER_EVENTS
            : TEXT_EVENTS,
        handler,
        lifetimeMs,
        report,
        mode === 'text' ? { target, roots, accepts } : undefined,
      );
    },

    /**
     * The text guard for keys sent with nothing focused: they go to the body, and must keep going there; a page that
     * moves focus to a control gets none of them.
     */
    armDocumentGuard(lifetimeMs = 4000) {
      api.armGuard(document.body ?? document.documentElement, 'text', lifetimeMs, true);
    },

    /**
     * In every frame other than the target's, during a key sequence: a correctly routed key never arrives here, so
     * any key or insertion is cancelled (a stray keyup is withheld, as in the text guard). Focus moved by the page into
     * another frame, out-of-process ones included, then gets none of the text.
     */
    armAwayGuard(lifetimeMs = 4000) {
      guard?.remove();
      const report: GuardReport = { verdict: 'none', hit: '', seen: [], strayKeyups: 0 };
      const handler = (e: Event) => {
        if (!e.isTrusted) return;
        note(report, e.type);
        if (report.verdict === 'none' && e.type !== 'keyup') {
          report.verdict = 'cancelled';
          report.hit = document.activeElement ? api.describe(document.activeElement) : 'nothing';
        }
        if (report.verdict !== 'cancelled') report.strayKeyups!++;
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      install(TEXT_EVENTS, handler, lifetimeMs, report);
    },

    /**
     * Withholds every trusted event of a kind from the page: for the release of a key or a mouse button that has to be
     * sent, so the browser does not keep it down, but must not take effect. A release is what activates (a click, Space
     * on a button), and no handler and no default action runs for a cancelled one.
     */
    armBlockGuard(kind: 'pointer' | 'text', lifetimeMs = 4000) {
      guard?.remove();
      const report: GuardReport = { verdict: 'cancelled', hit: 'withheld', seen: [] };
      const handler = (e: Event) => {
        if (!e.isTrusted) return;
        note(report, e.type);
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      install(kind === 'pointer' ? [...POINTER_EVENTS, 'drop', 'dragend'] : TEXT_EVENTS, handler, lifetimeMs, report);
    },

    /** Between two keys of a sequence: renews the text guard and says where focus is now. */
    stepGuard(lifetimeMs = 4000) {
      const g = guard;
      const copy = (r: GuardReport) => ({ ...r, seen: [...r.seen] });
      if (!g?.text) return { ...copy(lastReport), armed: false, focusOk: false, focus: '' };
      g.renew(lifetimeMs);
      const hit = deepActiveElement(g.text.roots);
      const focusOk = g.text.accepts(hit);
      return { ...copy(g.report), armed: true, focusOk, focus: hit ? api.describe(hit) : 'nothing' };
    },

    /** Renews whatever guard is armed in this world; false when none is. */
    renewGuard(lifetimeMs = 4000) {
      if (!guard) return false;
      guard.renew(lifetimeMs);
      return true;
    },

    /** In an ancestor frame of the target: a correctly routed press never arrives here, so any press is cancelled. */
    armAncestorGuard(lifetimeMs = 4000) {
      guard?.remove();
      const report: GuardReport = { verdict: 'none', hit: '', seen: [] };
      const handler = (e: Event) => {
        if (!e.isTrusted) return;
        note(report, e.type);
        if (report.verdict === 'none' && PRESSES.includes(e.type)) {
          report.verdict = 'cancelled';
          const m = e as MouseEvent;
          const hit = document.elementFromPoint(m.clientX, m.clientY);
          report.hit = hit ? api.describe(hit) : 'nothing';
        }
        if (report.verdict === 'cancelled') {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
      };
      install(POINTER_EVENTS, handler, lifetimeMs, report);
    },

    readGuard() {
      return { ...lastReport, seen: [...lastReport.seen] };
    },

    disarm() {
      guard?.remove();
    },

    /** The frame's viewport in CSS pixels, scrollbars included (the layout viewport leaves them out). */
    viewport() {
      return { width: window.innerWidth, height: window.innerHeight };
    },

    /** Scroll offsets and sizes of an element, or of the document when el is null. */
    scrollInfo(el: Element | null, includeAncestors = false) {
      const e = (el ?? document.scrollingElement ?? document.documentElement) as Element;
      const info: ScrollInfo = {
        top: e.scrollTop,
        left: e.scrollLeft,
        height: e.scrollHeight,
        width: e.scrollWidth,
        clientHeight: e.clientHeight,
        clientWidth: e.clientWidth,
      };
      if (includeAncestors && el) {
        info.ancestors = [];
        let node: Node | null = el.assignedSlot ?? composedParent(el);
        while (node?.nodeType === 1) {
          const parent = node as Element;
          let id = scrollIds.get(parent);
          if (id === undefined) {
            id = ++nextScrollId;
            scrollIds.set(parent, id);
          }
          info.ancestors.push({ id, top: parent.scrollTop, left: parent.scrollLeft });
          node = parent.assignedSlot ?? composedParent(parent);
        }
      }
      return info;
    },

    /** A short description of an element for messages: tag, id, classes, role and text (`shownText`). */
    describe(node: Node) {
      const el = (node.nodeType === 1 ? node : node.parentElement) as Element | null;
      if (!el) return node.nodeName.toLowerCase();
      let out = el.tagName.toLowerCase();
      if (el.id) out += `#${el.id}`;
      const classes = typeof el.className === 'string' ? el.className.trim().split(/\s+/).filter(Boolean) : [];
      if (classes.length) out += `.${classes.slice(0, 3).join('.')}`;
      const role = el.getAttribute('role');
      if (role) out += `[role=${role}]`;
      const text = shownText(el, 60);
      if (text) out += ` "${text}"`;
      return out;
    },
  };

  Object.defineProperty(g, '__nbProbe', { value: api, enumerable: false, configurable: false, writable: false });
}
