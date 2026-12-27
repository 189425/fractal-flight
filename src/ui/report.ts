import { chartTop, comfortable, deviceName, deviceRows, doubts, PLACES, toText, verdict, type FlightResult, type Report, type ViewResult } from '../bench/report';
import { mean } from '../bench/stats';
import { VIEW_SIZE } from '../bench/suite';
import { download, timestamp } from './save';

export interface ReportActions {
  again(): void;
  close(): void;
}

/** The passes of a frame as far as they mean something to a reader. */
const SHARES = [
  { id: 'march', label: 'Finding the surface', of: (p: Passes): number => p.approach + p.march },
  { id: 'light', label: 'Light and color', of: (p: Passes): number => p.light },
  { id: 'blend', label: 'Combining frames', of: (p: Passes): number => p.blend },
] as const;

type Passes = NonNullable<ViewResult['passes']>;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  ...inside: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const made = document.createElement(tag);
  if (className) made.className = className;
  made.append(...inside);
  return made;
}

/** A small box with a value and what it stands for, next to the pointer. */
class Tip {
  readonly box = el('div', 'tip');

  show(e: PointerEvent, rows: readonly (readonly [string, string, string?])[]): void {
    this.box.replaceChildren(
      ...rows.map(([value, label, key]) => {
        const row = el('div', '', el('strong', '', value), ` ${label}`);
        if (key) row.prepend(el('i', `key ${key}`));
        return row;
      }),
    );
    this.box.classList.add('shown');
    const { width, height } = this.box.getBoundingClientRect();
    const left = Math.min(e.clientX + 14, innerWidth - width - 8);
    const top = e.clientY - height - 12;
    this.box.style.transform = `translate(${left}px, ${top < 8 ? e.clientY + 18 : top}px)`;
  }

  hide(): void {
    this.box.classList.remove('shown');
  }
}

function viewsTable(views: readonly ViewResult[], tip: Tip): HTMLElement {
  const longest = Math.max(...views.map((v) => v.ms));
  const body = el('tbody');
  views.forEach((v, i) => {
    const row = el('tr');
    // The fractal's name once, for its first view.
    if (views[i - 1]?.flight !== v.flight) {
      row.className = 'first';
      const name = el('th', '', v.label);
      name.scope = 'rowgroup';
      name.rowSpan = views.filter((w) => w.flight === v.flight).length;
      row.append(name);
    }
    const bar = el('div', 'bar-line');
    bar.style.width = `${(100 * v.ms) / longest}%`;
    const parts = v.passes ? SHARES.map((s) => ({ ...s, ms: s.of(v.passes!) / v.scale ** 2 })) : [];
    const sum = parts.reduce((total, p) => total + p.ms, 0);
    if (parts.length === 0) bar.append(el('span', 'march'));
    for (const p of parts) {
      const segment = el('span', p.id);
      segment.style.flexGrow = String(p.ms / sum);
      bar.append(segment);
    }
    const cell = el('td', 'plot', bar);
    cell.addEventListener('pointermove', (e) =>
      tip.show(e, [
        [`${v.ms.toFixed(2)} ms`, `${v.label}, ${PLACES[v.place]}`],
        ...parts.map((p) => [`${p.ms.toFixed(2)} ms`, p.label, p.id] as const),
        [v.rounds.map((ms) => ms.toFixed(1)).join(' and '), 'ms in each round'],
      ]),
    );
    cell.addEventListener('pointerleave', () => tip.hide());
    row.append(el('td', 'place', PLACES[v.place]), cell, el('td', 'number', v.ms.toFixed(1)));
    body.append(row);
  });
  return el('table', 'views', body);
}

const svg = <K extends keyof SVGElementTagNameMap>(tag: K, attributes: Record<string, string | number>): SVGElementTagNameMap[K] => {
  const made = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, String(value));
  return made;
};

/** How long each frame of a flight stayed on screen. */
function flightChart(f: FlightResult, top: number, goalMs: number, tip: Tip): HTMLElement {
  const [W, H] = [1000, 100];
  const total = f.gaps.reduce((sum, ms) => sum + ms, 0);
  const y = (ms: number): number => H - (H * Math.min(ms, top)) / top;
  let time = 0;
  const points = f.gaps.map((ms) => [((time += ms) / total) * W, y(ms)] as const);
  const picture = svg('svg', { viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', 'aria-hidden': 'true' });
  const cross = svg('line', { class: 'cross', y1: 0, y2: H, x1: -9, x2: -9 });
  picture.append(
    svg('line', { class: 'base', x1: 0, x2: W, y1: H, y2: H }),
    svg('line', { class: 'goal', x1: 0, x2: W, y1: y(goalMs), y2: y(goalMs) }),
    svg('polyline', { class: 'frames', points: points.map((p) => p.map((n) => n.toFixed(1)).join()).join(' ') }),
    cross,
  );
  const plot = el('div', 'trace', picture);
  plot.addEventListener('pointermove', (e) => {
    const { left, width } = plot.getBoundingClientRect();
    const at = ((e.clientX - left) / width) * W;
    let i = points.findIndex(([x]) => x >= at);
    if (i < 0) i = points.length - 1;
    cross.setAttribute('x1', String(points[i]![0]));
    cross.setAttribute('x2', String(points[i]![0]));
    tip.show(e, [
      [`${f.gaps[i]!.toFixed(1)} ms`, 'on screen', 'march'],
      [`${f.gpu[i]!.toFixed(1)} ms`, 'graphics card'],
      [`${f.cpu[i]!.toFixed(1)} ms`, 'processor'],
      [`${Math.round(100 * f.scales[i]!)}%`, 'resolution'],
      [`${goalMs.toFixed(1)} ms`, 'goal'],
    ]);
  });
  plot.addEventListener('pointerleave', () => {
    tip.hide();
    cross.setAttribute('x1', '-9');
    cross.setAttribute('x2', '-9');
  });
  return plot;
}

function flightsTable(report: Report, tip: Tip): HTMLElement {
  const goal = Math.min(60, report.device.refreshHz);
  const top = chartTop(report.flights, 1000 / goal);
  const head = el('tr');
  for (const title of ['', `Time per frame, 0 to ${top.toFixed(0)} ms`, 'fps', 'Slowest 1%', 'Resolution']) {
    const cell = el('th', '', title);
    cell.scope = 'col';
    head.append(cell);
  }
  const rows = report.flights.map((f) => {
    const name = el('th', '', f.label);
    name.scope = 'row';
    return el(
      'tr',
      'first',
      name,
      el('td', 'plot', flightChart(f, top, 1000 / goal, tip)),
      el('td', 'number', f.fps.toFixed(0)),
      el('td', 'number', f.low1Fps.toFixed(0)),
      el('td', 'number', `${Math.round(100 * f.scale)}%`),
    );
  });
  return el('table', 'flights', el('thead', '', head), el('tbody', '', ...rows));
}

const figure = (value: string, unit: string, label: string): HTMLElement =>
  el('div', 'figure', el('strong', '', value), el('span', 'unit', unit), el('p', '', label));

/** Shows a finished performance test over the view. */
export function showReport(parent: HTMLElement, report: Report, actions: ReportActions): void {
  const { views, flights, variants, device } = report;
  const tip = new Tip();
  const button = (text: string, act: () => void): HTMLButtonElement => {
    const made = el('button', '', text);
    made.type = 'button';
    made.addEventListener('click', act);
    return made;
  };
  const page = el('section', 'report');
  page.setAttribute('role', 'dialog');
  page.setAttribute('aria-label', 'Performance report');
  page.tabIndex = -1;

  const close = (): void => {
    page.remove();
    actions.close();
  };
  const name = `fractal-flight-performance-${timestamp(new Date(report.date))}`;
  const copy = button('Copy as text', () => {
    navigator.clipboard.writeText(toText(report)).then(
      () => (copy.textContent = 'Copied'),
      () => download(new Blob([toText(report)], { type: 'text/markdown' }), `${name}.md`),
    );
    setTimeout(() => (copy.textContent = 'Copy as text'), 2000);
  });
  const buttons = el(
    'div',
    'actions',
    button('Save data file', () => download(new Blob([JSON.stringify(report)], { type: 'application/json' }), `${name}.json`)),
    copy,
    button('Test again', () => {
      page.remove();
      actions.again();
    }),
    button('Close', close),
  );

  const legend = el(
    'p',
    'legend',
    ...(views.some((v) => v.passes) ? SHARES : []).map((s) => el('span', '', el('i', `key ${s.id}`), s.label)),
  );
  const facts = el('dl', 'facts');
  for (const [term, text] of deviceRows(report)) facts.append(el('dt', '', term), el('dd', '', text));

  page.append(
    el('header', '', el('h1', '', 'Performance report'), buttons),
    el('p', 'device', deviceName(device)),
    el('p', 'verdict', verdict(report)),
    el(
      'div',
      'figures',
      figure(report.score.toFixed(0), 'megapixels a second', 'Average over all views. Higher is better.'),
      figure(mean(flights.map((f) => f.fps)).toFixed(0), 'fps', `Average in flight, at ${device.canvas.width} × ${device.canvas.height}.`),
      figure(`${comfortable(report)} of ${views.length}`, 'views', 'Fit into 60 fps at full resolution on this screen.'),
    ),
    el('h2', '', `Time to draw each view at ${VIEW_SIZE.join(' × ')}, in milliseconds`),
    legend,
    viewsTable(views, tip),
    ...variants.map((v) => el('p', 'aside', `${v.name}: ${Math.round(100 * (1 - v.share))}% less time at the surface.`)),
    ...[doubts(report)].filter(Boolean).map((text) => el('p', 'aside', text)),
    el('h2', '', 'In flight on this screen'),
    el('p', 'legend', el('span', '', el('i', 'key goal'), `Goal: ${(1000 / Math.min(60, device.refreshHz)).toFixed(1)} ms`)),
    flightsTable(report, tip),
    el('h2', '', 'This device'),
    facts,
    el('p', 'aside', 'Nothing was sent anywhere. The data file has every frame of the test, for a closer look or to compare devices.'),
    tip.box,
  );
  page.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the flight keys mean nothing here
    if (e.key === 'Escape') close();
  });
  parent.append(page);
  page.focus();
}

/** Shows how far the test is. Returns a function to update it. */
export function showProgress(parent: HTMLElement, stop: () => void): { set(share: number, text: string): void; remove(): void } {
  const text = el('p', '', 'Getting ready');
  const fill = el('i');
  const cancel = el('button', '', 'Stop');
  cancel.type = 'button';
  cancel.addEventListener('click', stop);
  const box = el('div', 'testing', el('div', '', el('strong', '', 'Performance test'), text), cancel, el('div', 'track', fill));
  box.setAttribute('role', 'status');
  parent.append(box);
  return {
    set(share, now) {
      text.textContent = now;
      fill.style.transform = `scaleX(${share.toFixed(3)})`;
    },
    remove: () => box.remove(),
  };
}
