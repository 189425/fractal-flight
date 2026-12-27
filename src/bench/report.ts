import type { DeviceInfo } from './device';
import { mean, quantile, type Smoothness, type Spread } from './stats';
import { VIEW_PIXELS, VIEW_SIZE, type ViewTest } from './suite';

export interface ViewResult extends ViewTest {
  readonly label: string;
  /** log2 of the camera's distance to the surface. */
  readonly logDistance: number;
  /** Share of the full width and height it was drawn at. */
  readonly scale: number;
  readonly frames: number;
  /** Milliseconds per frame, converted to the full size. */
  readonly ms: number;
  /** The same for each time it was measured. The lowest counts. */
  readonly rounds: readonly number[];
  /** As measured, at the size drawn. */
  readonly gpuMs: Spread;
  readonly eachMs: number;
  readonly cpuMs: Spread;
  readonly passes: { readonly approach: number; readonly march: number; readonly light: number; readonly blend: number } | null;
}

export interface VariantResult {
  readonly name: string;
  /** What is left of the drawing time with it. */
  readonly share: number;
}

export interface FlightResult extends Smoothness {
  readonly flight: string;
  readonly label: string;
  readonly from: number;
  readonly scale: number;
  readonly gpuMs: Spread;
  readonly cpuMs: Spread;
  /** Every frame: milliseconds on screen, on the GPU and in the page's code, and the resolution. */
  readonly gaps: readonly number[];
  readonly gpu: readonly number[];
  readonly cpu: readonly number[];
  readonly scales: readonly number[];
}

export interface Report {
  readonly format: 'fractal-flight-performance';
  readonly suite: number;
  readonly app: string;
  readonly date: string;
  readonly device: DeviceInfo;
  /** Millions of pixels drawn a second, averaged over all views. */
  readonly score: number;
  readonly compileMs: Readonly<Record<string, number>>;
  readonly views: readonly ViewResult[];
  readonly variants: readonly VariantResult[];
  readonly flights: readonly FlightResult[];
}

/** Frames that long leave time for the browser's own drawing at 60 fps. */
const COMFORTABLE_MS = 12.5;

export const PLACES = { whole: 'whole shape', surface: 'at the surface', deep: 'deep zoom' } as const;

export const deviceName = ({ graphics, adapter }: DeviceInfo): string => {
  // "ANGLE (NVIDIA, NVIDIA GeForce RTX 4070 (0x00002786) Direct3D11 vs_5_0 ps_5_0, D3D11)"
  const inner = /^ANGLE \([^,]*, (.*?)(?: \(0x\w+\))?(?: Direct3D.*)?(?:, [^,]*)?\)$/.exec(graphics)?.[1];
  return inner || graphics || [adapter.vendor, adapter.architecture].filter(Boolean).join(' ') || 'Unknown graphics card';
};

/** What the numbers mean for someone flying, in a sentence or two. */
export function verdict(report: Report): string {
  const { flights, device, views } = report;
  const fps = mean(flights.map((f) => f.fps));
  const scale = mean(flights.map((f) => f.scale));
  const goal = Math.min(60, device.refreshHz);
  const steady = fps > 0.95 * goal;
  const first = steady
    ? scale > 0.97
      ? `Flies at a steady ${fps.toFixed(0)} fps in full resolution.`
      : `Flies at a steady ${fps.toFixed(0)} fps, with moving pictures at ${Math.round(scale * 100)}% of full resolution.`
    : `Averages ${fps.toFixed(0)} fps in flight, short of ${goal.toFixed(0)}, at ${Math.round(scale * 100)}% of full resolution.`;
  const worst = views.reduce((a, b) => (b.ms > a.ms ? b : a));
  const slow = `The most demanding view is ${worst.label}, ${PLACES[worst.place]}.`;
  const cpu = mean(flights.map((f) => f.cpuMs.mean));
  const gpu = mean(flights.map((f) => f.gpuMs.mean));
  return cpu > gpu ? `${first} The processor holds it back more than the graphics card.` : `${first} ${slow}`;
}

/** Views that fit into a frame at 60 fps on this screen without lowering the resolution. */
export function comfortable({ views, device }: Report): number {
  const share = (device.canvas.width * device.canvas.height) / VIEW_PIXELS;
  return views.filter((v) => v.ms * share <= COMFORTABLE_MS).length;
}

/** A frame that takes this many times longer than usual isn't due to the scene. */
const STALL = 4;

/** Says so if the graphics card didn't run at an even speed; empty if it did. */
export function doubts({ views, flights }: Report): string {
  const unsteady = views.filter((v) => Math.max(...v.rounds) > 1.25 * Math.min(...v.rounds)).length;
  const stalled = flights.filter((f) => f.gpuMs.max > STALL * f.gpuMs.median).length;
  const found = [
    unsteady > 1 && `${unsteady} of ${views.length} views took much longer in one round than in the other; the faster one counts.`,
    stalled > 0 && `In ${stalled} of ${flights.length} flights, the graphics card was several times slower for a moment.`,
  ].filter(Boolean);
  if (found.length === 0) return '';
  return [...found, 'It may have slowed down to stay cool, which is common in laptops, or another program was using it.'].join(' ');
}

const table = (head: readonly string[], rows: readonly (readonly string[])[]): string =>
  [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`).join('\n');

export function deviceRows(report: Report): readonly (readonly [string, string])[] {
  const { device: d } = report;
  return [
    ['Graphics', deviceName(d)],
    ['Adapter', [d.adapter.vendor, d.adapter.architecture, d.adapter.device, d.adapter.description].filter(Boolean).join(', ') || 'not given'],
    ['Browser', d.browser],
    ['Screen', `${d.screen.width} × ${d.screen.height} at ${d.screen.pixelRatio}×, ${d.refreshHz.toFixed(0)} Hz`],
    ['Drawing area', `${d.canvas.width} × ${d.canvas.height} pixels`],
    ['Processor threads', String(d.cores)],
    ['Memory', d.memoryGb === null ? 'not given' : `${d.memoryGb} GB or more`],
    ['Power', d.pluggedIn === null ? 'not given' : d.pluggedIn ? 'plugged in' : 'on battery'],
    ['GPU timing', d.gpuTimestamps ? 'measured by the GPU' : 'estimated from outside'],
    ['Compiling', Object.entries(report.compileMs).map(([id, ms]) => `${id} ${ms} ms`).join(', ')],
    ['Version', `${report.app}, test suite ${report.suite}`],
  ];
}

/** The whole report as Markdown, for a message or an issue. */
export function toText(report: Report): string {
  const ms = (x: number): string => x.toFixed(2);
  const { views, flights, variants } = report;
  return [
    `# Fractal Flight performance report`,
    `${deviceName(report.device)}, ${report.date.slice(0, 16).replace('T', ' ')} UTC`,
    verdict(report),
    `Score: ${report.score.toFixed(0)} megapixels per second. ${comfortable(report)} of ${views.length} views fit into 60 fps at full resolution on this screen.`,
    `## Views at ${VIEW_SIZE.join(' × ')}, GPU milliseconds per frame`,
    table(
      ['View', 'Total', 'Approach', 'March', 'Light', 'Blend', '95%', 'CPU', 'Drawn at', 'Frames'],
      views.map((v) => [
        `${v.label}, ${PLACES[v.place]}`,
        ms(v.ms),
        ...(['approach', 'march', 'light', 'blend'] as const).map((p) => (v.passes ? ms(v.passes[p]) : '-')),
        ms(v.gpuMs.p95),
        ms(v.cpuMs.mean),
        `${Math.round(v.scale * 100)}%`,
        String(v.frames),
      ]),
    ),
    ...variants.map((v) => `${v.name}: ${Math.round(100 * (1 - v.share))}% less drawing time at the surface.`),
    ...[doubts(report)].filter(Boolean),
    `## In flight, at ${report.device.canvas.width} × ${report.device.canvas.height}`,
    table(
      ['Flight', 'fps', 'Slowest 1%', 'Late frames', 'Resolution', 'GPU ms', 'CPU ms', 'CPU 95%'],
      flights.map((f) => [
        f.label,
        f.fps.toFixed(1),
        f.low1Fps.toFixed(1),
        `${(100 * f.late).toFixed(1)}%`,
        `${Math.round(100 * f.scale)}%`,
        ms(f.gpuMs.mean),
        ms(f.cpuMs.mean),
        ms(f.cpuMs.p95),
      ]),
    ),
    `## Device`,
    table(['', ''], deviceRows(report)),
  ].join('\n\n');
}

/** Middle of the slowest twentieth and the rest, for the scale of a frame time chart. */
export const chartTop = (flights: readonly FlightResult[], frameMs: number): number =>
  Math.max(2 * frameMs, 1.1 * Math.max(...flights.map((f) => quantile(f.gaps, 0.99))));
