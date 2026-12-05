import type { Icon } from '@phosphor-icons/react';

/** One retained host sample, as the Control Plane sends it to the admin page. */
export interface HostPoint {
    capturedAt: string;
    cpuPercent: number;
    memoryUsedMb: number;
    memoryTotalMb: number;
    storageUsedMb: number;
    storageTotalMb: number;
}

const sparkToneClass = {
    brand: 'text-kumo-brand',
    info: 'text-kumo-info',
    neutral: 'text-kumo-subtle',
} as const;

export type SparkTone = keyof typeof sparkToneClass;

/** Mini line used inside a metric card; the values are already scaled by the caller. */
export function Sparkline({ values, tone = 'neutral' }: { values: number[]; tone?: SparkTone }) {
    if (values.length < 2) {
        return <span className="block h-7 w-24" aria-hidden="true" />;
    }

    const width = 96;
    const height = 28;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const span = max - min || 1;
    const points = values
        .map((value, index) => {
            const x = (index / (values.length - 1)) * width;
            const y = height - 2 - ((value - min) / span) * (height - 4);

            return `${x.toFixed(1)},${y.toFixed(1)}`;
        })
        .join(' ');

    return (
        <svg
            viewBox={`0 0 ${width} ${height}`}
            className={`h-7 w-24 shrink-0 ${sparkToneClass[tone]}`}
            aria-hidden="true"
            preserveAspectRatio="none"
        >
            <polyline
                points={points}
                fill="none"
                stroke="currentColor"
                strokeWidth={1.5}
                strokeLinecap="round"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
            />
        </svg>
    );
}

/** Compact resource card: icon, label, current value, delta, and a sparkline. */
export function MetricCard({
    icon: Icon,
    label,
    value,
    unit,
    hint,
    change,
    changeTone = 'neutral',
    history,
    sparkTone = 'neutral',
}: {
    icon: Icon;
    label: string;
    value: string;
    unit?: string;
    hint?: string;
    change?: string;
    changeTone?: 'danger' | 'success' | 'neutral';
    history: number[];
    sparkTone?: SparkTone;
}) {
    const changeClass =
        changeTone === 'danger'
            ? 'text-kumo-danger'
            : changeTone === 'success'
              ? 'text-kumo-success'
              : 'text-kumo-subtle';

    return (
        <article className="rounded-lg bg-kumo-base p-3.5 shadow-xs ring ring-kumo-line">
            <header className="flex items-center gap-2">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-kumo-control text-kumo-subtle ring ring-kumo-hairline">
                    <Icon size={13} />
                </span>
                <h3 className="truncate text-[11.5px] font-medium text-kumo-subtle">{label}</h3>
            </header>

            <div className="mt-2.5 flex items-end justify-between gap-2">
                <p className="flex min-w-0 items-baseline gap-1">
                    <span className="truncate text-[22px] leading-none font-semibold tracking-tight text-kumo-strong tabular-nums">
                        {value}
                    </span>
                    {unit && <span className="shrink-0 text-[11.5px] font-medium text-kumo-subtle">{unit}</span>}
                </p>
                <Sparkline values={history} tone={sparkTone} />
            </div>

            <p className="mt-1.5 truncate text-[11px] text-kumo-subtle">
                {change && <span className={`font-medium ${changeClass}`}>{change}</span>}
                {change && hint ? ' · ' : null}
                {hint}
            </p>
        </article>
    );
}

/**
 * Host resource line chart. Rendered as plain SVG so the admin bundle does not
 * need a charting dependency; axis labels are HTML so they keep their aspect
 * ratio while the plot stretches to the card width.
 */
export function ResourceChart({
    values,
    labels,
    format,
    tone = 'brand',
}: {
    values: number[];
    labels: string[];
    format: (value: number) => string;
    tone?: 'brand' | 'info';
}) {
    if (values.length < 2) {
        return (
            <div className="flex h-[220px] items-center justify-center text-[12.5px] text-kumo-subtle">
                Belum ada sampel pada rentang ini.
            </div>
        );
    }

    const width = 640;
    const height = 200;
    const min = Math.min(...values);
    const max = Math.max(...values);
    const pad = (max - min) * 0.1 || 1;
    const lo = min - pad;
    const hi = max + pad;
    const span = hi - lo || 1;
    const x = (index: number) => (index / (values.length - 1)) * width;
    const y = (value: number) => (1 - (value - lo) / span) * height;
    const line = values
        .map((value, index) => `${index === 0 ? 'M' : 'L'}${x(index).toFixed(1)},${y(value).toFixed(1)}`)
        .join(' ');
    const area = `${line} L${width},${height} L0,${height} Z`;
    const middle = Math.floor((labels.length - 1) / 2);

    return (
        <div className={tone === 'brand' ? 'text-kumo-brand' : 'text-kumo-info'}>
            <div className="flex gap-2">
                <div className="flex h-[200px] w-12 shrink-0 flex-col justify-between text-right text-[10px] text-kumo-subtle tabular-nums">
                    <span>{format(hi)}</span>
                    <span>{format(lo + span / 2)}</span>
                    <span>{format(lo)}</span>
                </div>
                <svg
                    viewBox={`0 0 ${width} ${height}`}
                    className="h-[200px] min-w-0 flex-1"
                    role="img"
                    aria-label="Grafik metrik host"
                    preserveAspectRatio="none"
                >
                    {[0, 0.5, 1].map((ratio) => (
                        <line
                            key={ratio}
                            x1={0}
                            x2={width}
                            y1={height * ratio}
                            y2={height * ratio}
                            stroke="currentColor"
                            strokeOpacity={0.12}
                            strokeWidth={1}
                            vectorEffect="non-scaling-stroke"
                        />
                    ))}
                    <path d={area} fill="currentColor" fillOpacity={0.1} />
                    <path
                        d={line}
                        fill="none"
                        stroke="currentColor"
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        vectorEffect="non-scaling-stroke"
                    />
                </svg>
            </div>
            <div className="mt-1 flex justify-between pl-14 text-[10px] text-kumo-subtle tabular-nums">
                <span>{labels[0]}</span>
                <span>{labels[middle]}</span>
                <span>{labels[labels.length - 1]}</span>
            </div>
        </div>
    );
}
