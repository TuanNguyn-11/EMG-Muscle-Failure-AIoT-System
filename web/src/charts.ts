import uPlot from 'uplot';
import 'uplot/dist/uPlot.min.css';

export const WINDOW_S = 10;

const css = (name: string) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export interface ChartSpec {
  color: string;                                   // tên biến CSS, ví dụ --color-emg
  yRange: (min: number, max: number) => [number, number];
  ySplits?: (min: number, max: number) => number[]; // vạch trục y cố định, ít và tròn số
  fill?: boolean;                                  // tô vùng mờ dưới đường (biểu đồ vùng)
  showX?: boolean;                                 // chỉ biểu đồ dưới cùng hiện trục thời gian
  onHover?: (p: { x: number; y: number } | null) => void; // crosshair đồng bộ → đọc giá trị
}

/** #RRGGBB + alpha → rgba() */
const alpha = (hex: string, a: number) => {
  const n = parseInt(hex.replace('#', ''), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
};

/** Một biểu đồ thời gian chạy theo cửa sổ [xMax − 10 s, xMax], tự co theo khung chứa. */
export class StreamChart {
  private readonly u: uPlot;
  private xMax = WINDOW_S;
  private windowSec = WINDOW_S;

  constructor(el: HTMLElement, spec: ChartSpec) {
    const muted = css('--color-muted-foreground');
    const grid = { stroke: 'rgba(11,30,58,0.06)', width: 1 }; // lưới chìm: navy rất mờ
    const axis = { stroke: muted, grid, ticks: { show: false }, font: '12px "Fira Code", monospace', gap: 4 };
    const color = css(spec.color);
    const fill = spec.fill
      ? (u: uPlot) => {
          const g = u.ctx.createLinearGradient(0, u.bbox.top, 0, u.bbox.top + u.bbox.height);
          g.addColorStop(0, alpha(color, 0.2));
          g.addColorStop(1, alpha(color, 0));
          return g;
        }
      : undefined;
    const series: uPlot.Series[] = [{}, { stroke: color, width: 2, fill, points: { show: false } }];

    const xAxis: uPlot.Axis = spec.showX
      ? { ...axis, size: 26, values: (_u, ticks) => ticks.map((t) => `${t.toFixed(0)}s`) }
      : { show: false };
    const yAxis: uPlot.Axis = {
      ...axis, size: 44, grid: { ...grid, show: true },
      ...(spec.ySplits && { splits: (u: uPlot) => spec.ySplits!(u.scales.y!.min ?? 0, u.scales.y!.max ?? 0) }),
    };

    this.u = new uPlot(
      {
        width: el.clientWidth || 300,
        height: el.clientHeight || 120,
        legend: { show: false },
        cursor: {
          sync: { key: 'signals' },                    // một crosshair chạy qua mọi biểu đồ
          y: false,
          drag: { x: false, y: false },
          points: { size: 8, width: 2, fill: css('--color-white') },
        },
        scales: {
          x: { time: false, range: () => [this.xMax - this.windowSec, this.xMax] },
          y: { range: (_u, min, max) => spec.yRange(min ?? 0, max ?? 0) },
        },
        axes: [xAxis, yAxis],
        series,
        hooks: {
          setCursor: [(u) => {
            const i = u.cursor.idx;
            const x = i == null ? undefined : u.data[0][i];
            const y = i == null ? undefined : u.data[1]![i];
            spec.onHover?.(x == null || y == null ? null : { x, y });
          }],
        },
      },
      [[], []],
      el,
    );
    new ResizeObserver(() => this.u.setSize({ width: el.clientWidth, height: el.clientHeight })).observe(el);
  }

  draw(data: [number[], number[]], xMax: number, windowSec = WINDOW_S): void {
    this.windowSec = windowSec;
    this.xMax = Math.max(windowSec, xMax);
    this.u.setData(data);
  }
}
