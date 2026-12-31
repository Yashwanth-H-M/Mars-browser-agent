import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RefRegistry } from '../refs';
import type { Capture } from '../perception/capture';
import { buildObservation } from '../perception/observe';
import { decodeLayout } from '../perception/outline';
import { digestText, layoutSignal, layoutRole } from '../perception/layout';
import type { LayoutNode } from '../perception/layout';
import { changedSources } from '../interaction/resolve';

const load = (page: string): Capture =>
  JSON.parse(readFileSync(`${__dirname}/payloads/${page}.capture.json`, 'utf8')) as Capture;
const observe = (capture: Capture, registry = new RefRegistry('e')) =>
  buildObservation(capture, registry, { mode: 'all', budget: 30_000 });

describe('tier 2: layout snapshot', () => {
  it('keeps the tool, palette swatch and canvas as separate refs inside focusable drawing containers', () => {
    const capture = load('d-clickables');
    const { documents, strings } = capture.layout![''];
    const { nodes: n, layout } = documents[0];
    const str = (s: string) => strings.push(s) - 1;
    const body = n.nodeName!.findIndex(i => strings[i] === 'BODY');
    const add = (parent: number, cls: string, attrs: string[] = [], tag = 'DIV') => {
      const index = n.nodeName!.push(str(tag)) - 1;
      n.nodeType![index] = 1;
      n.parentIndex![index] = parent;
      n.backendNodeId![index] = 10000 + index;
      n.attributes![index] = ['class', cls, ...attrs].map(str);
      layout.nodeIndex.push(index);
      layout.styles.push([]);
      layout.bounds.push([20, 40, 48, 48]);
      return index;
    };
    const group = (cls: string) => add(body, cls, ['tabindex', '0']);
    add(group('tools'), 'tool', ['title', 'Fill With Color']);
    add(group('palette'), 'swatch color-button', ['data-color', 'rgb(0, 0, 255)']);
    add(group('canvas-area'), 'main-canvas', [], 'CANVAS');
    const result = observe(capture);
    const controls = result.entries.filter(
      e => e.backendNodeId >= 10000 && ['paint-tool', 'paint-color', 'canvas'].includes(e.role),
    );
    expect(controls.map(e => e.role)).toEqual(['paint-tool', 'paint-color', 'canvas']);
    expect(controls.slice(0, 2).map(e => e.name)).toEqual(['Fill With Color', 'rgb(0, 0, 255)']);
    for (const e of controls)
      expect(result.shown.get(e.ref)).toMatchObject({ source: 'layout', print: { role: e.role, name: e.name } });
  });
  it('finds titled drawing tools and palette colors without making arbitrary divs controls', () => {
    const node = {
      tag: 'div',
      attrs: { class: 'tool', title: 'Fill With Color' },
      styles: { cursor: 'default' },
      bounds: [5, 4, 22, 22],
    } as unknown as LayoutNode;
    const tools = { ...node, attrs: { class: 'tools' } };
    expect(layoutSignal(node, tools)).toBe('paint-tool');
    const color = { ...node, attrs: { class: 'swatch color-button', 'data-color': 'rgb(0, 0, 255)' } };
    expect(layoutSignal(color, { ...tools, attrs: { class: 'palette' } })).toBe('paint-color');
    expect(layoutSignal(color, tools)).not.toBe('paint-color');
    expect(
      layoutSignal(
        { ...color, attrs: { ...color.attrs, 'data-color': 'bad' } },
        { ...tools, attrs: { class: 'palette' } },
      ),
    ).not.toBe('paint-color');
  });
  it('decodes documents with tags, bounds, styles and the click-listener flag', () => {
    const docs = decodeLayout(load('d-clickables'));
    const doc = [...docs.values()][0];
    const card = [...doc.byIndex].find(n => n?.attrs.id === 'open-settings')!;
    expect(card.tag).toBe('div');
    expect(card.clickable).toBe(true);
    expect(card.styles.cursor).toBe('pointer');
    expect(card.bounds![2]).toBeGreaterThan(0);
    expect(doc.digest(card.index)).toBe('Open settings ›');
    const scroller = [...doc.byIndex].find(n => n?.attrs.id === 'scroller')!;
    expect(scroller.scrollable).toBe(true);
    // The digest concatenates text nodes as they are; the display text joins them with spaces.
    expect(doc.digest(scroller.index)).toBe('Line 1Line 2Line 3Line 4Line 5Line 6');
    expect(doc.text(scroller.index)).toBe('Line 1 Line 2 Line 3 Line 4 Line 5 Line 6');
  });

  it('gives refs to clickables the accessibility tree misses, and drops their pointer-styled children', () => {
    const lines = observe(load('d-clickables'))
      .body.split('\n')
      .map(l => l.trim());
    expect(lines).toContain('[e1] clickable "Open settings ›"');
    expect(lines).toContain('[e2] clickable (div#icon-only.icon)');
    expect(lines).toContain('[e3] clickable "Filter: open"');
    expect(lines).toContain('[e7] scrollable "Line 1 Line 2 Line 3 Line 4 Line 5 Line 6"');
    // The "›" span inside the card is pointer-styled but inside an actionable ancestor: no ref of its own.
    expect(lines.filter(l => l.includes('›'))).toHaveLength(1);
  });

  it('promotes a checkbox hidden with display: none onto its label, and keeps a visually hidden one', () => {
    const lines = observe(load('d-clickables'))
      .body.split('\n')
      .map(l => l.trim());
    expect(lines).toContain('[e6] checkbox "Newsletter" (unchecked) (hidden input, acted on through its label)');
    expect(lines).toContain('[e4] checkbox "I accept the terms" (unchecked)');
    expect(lines).toContain('[e5] link "terms"');
  });

  it('records layout refs with their tag and text digest, for revalidation', () => {
    const registry = new RefRegistry('e');
    observe(load('d-clickables'), registry);
    const card = registry.get('e1')!;
    expect(card.source).toBe('layout');
    expect([card.print.tag, card.print.text]).toEqual(['div', 'Open settings ›']);
    expect(registry.get('e4')!.source).toBe('ax');
  });

  it('records the other sources of a layout ref’s name: attributes and a field’s labels', () => {
    const registry = new RefRegistry('e');
    observe(load('d-clickables'), registry);
    // aria-label, aria-labelledby, title, then the labels' text digests.
    expect(registry.get('e1')!.print.names).toBe('\u001f\u001f');
    expect(registry.get('e6')!.print.names).toBe('\u001f\u001f\u001fNewsletter');
    expect(changedSources('\u001f\u001f', 'Pay now\u001f\u001f')).toBe('aria-label «Pay now»');
    expect(changedSources('\u001f\u001f\u001fNewsletter', '\u001f\u001f\u001fDelete account')).toBe(
      'label «Delete account»',
    );
  });

  it('falls back to the accessibility tree alone when the layout snapshot is missing, and says so', () => {
    const capture = { ...load('d-clickables'), layout: undefined, layoutError: 'the layout snapshot failed' };
    const o = observe(capture);
    expect(o.body).not.toMatch(/\] clickable /);
    expect(o.notices.join(' ')).toContain('Layout was not captured (the layout snapshot failed)');
  });

  it('defines the text digest once: whitespace collapsed, first 80 characters', () => {
    expect(digestText('  a \n\t b  ')).toBe('a b');
    expect(digestText('x'.repeat(100))).toHaveLength(80);
  });

  it('leaves pages without non-semantic controls as tier 1 printed them', () => {
    const lines = observe(load('form'))
      .body.split('\n')
      .map(l => l.trim());
    expect(lines).toContain('[e3] textbox "Full name" (required) = "Ada Lovelace"');
    expect(lines.some(l => /clickable "Shipping details/.test(l))).toBe(false);
  });

  it('detects and enriches styled MCQ options and hidden radio containers', () => {
    const optionNode: LayoutNode = {
      index: 1,
      backendNodeId: 101,
      parent: 0,
      tag: 'div',
      attrs: { class: 'styledComponents__OptionItem-cujHsv' },
      bounds: [100, 200, 300, 40],
      client: [100, 200, 300, 40],
      styles: { cursor: 'pointer' },
      clickable: false,
      scrollable: false,
      checked: false,
    };
    const parentNode: LayoutNode = {
      index: 0,
      backendNodeId: 100,
      parent: -1,
      tag: 'div',
      attrs: { class: 'styledComponents__OptionList' },
      bounds: [100, 200, 300, 200],
      client: [100, 200, 300, 200],
      styles: { cursor: 'pointer' },
      clickable: false,
      scrollable: false,
      checked: false,
    };
    expect(layoutSignal(optionNode, parentNode)).toBe('pointer cursor');
    expect(layoutRole(optionNode, 'option')).toBe('radio');
  });

  it('detects droppable zones and tooltip hover targets', () => {
    const dropNode: LayoutNode = {
      index: 2,
      backendNodeId: 102,
      parent: 0,
      tag: 'div',
      attrs: { id: 'droppable', class: 'ui-widget-header ui-droppable' },
      bounds: [100, 200, 200, 200],
      client: [100, 200, 200, 200],
      styles: { cursor: 'default' },
      clickable: false,
      scrollable: false,
      checked: false,
    };
    expect(layoutSignal(dropNode, undefined)).toBe('droppable');
    expect(layoutRole(dropNode, 'droppable')).toBe('droppable');

    const tooltipNode: LayoutNode = {
      index: 3,
      backendNodeId: 103,
      parent: 0,
      tag: 'div',
      attrs: { class: 'tooltip', title: 'Hover tooltip' },
      bounds: [100, 200, 100, 40],
      client: [100, 200, 100, 40],
      styles: { cursor: 'default' },
      clickable: false,
      scrollable: false,
      checked: false,
    };
    expect(layoutSignal(tooltipNode, undefined)).toBe('tooltip');
    expect(layoutRole(tooltipNode, 'tooltip')).toBe('tooltip');
    const slider = { ...tooltipNode, attrs: { role: 'slider', tabindex: '0', 'aria-hidden': 'true' } };
    expect(layoutRole(slider, layoutSignal(slider, undefined)!)).toBe('slider');
    const canvas = { ...slider, attrs: {}, tag: 'canvas', bounds: [0, 0, 320, 200] } as LayoutNode;
    expect(layoutSignal(canvas, undefined)).toBe('canvas');
    expect(layoutRole(canvas, 'canvas')).toBe('canvas');
  });
});
