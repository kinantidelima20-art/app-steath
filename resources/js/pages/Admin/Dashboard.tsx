import { Cpu, HardDrive, Memory } from '@phosphor-icons/react';
import { Head, Link, usePoll } from '@inertiajs/react';
import { useState } from 'react';

import AdminShell, { formatTime, StatusBadge, type AdminUser } from '../../components/admin-shell';
import { MetricCard, ResourceChart, type HostPoint } from '../../components/admin-metrics';
import { Card, Empty, Row, Table, Td, Th } from '../../components/admin-ui';
import { Stat, statusLabel } from '../../components/ui';

const RANGES = [
    { value: '5m', label: '5 menit', minutes: 5 },
    { value: '15m', label: '15 menit', minutes: 15 },
    { value: '1h', label: '1 jam', minutes: 60 },
] as const;
type Range = (typeof RANGES)[number]['value'];

const gb = (megabytes: number) => (megabytes / 1024).toFixed(1);
const signed = (value: number, digits: number, suffix: string) =>
    `${value >= 0 ? '+' : ''}${value.toFixed(digits)}${suffix}`;
const tabClass = (active: boolean) =>
    `rounded px-2.5 py-1 text-[11.5px] font-medium transition-colors ${
        active ? 'bg-kumo-base text-kumo-strong shadow-xs' : 'text-kumo-subtle hover:text-kumo-strong'
    }`;

interface RecentDeployment {
    id: string;
    serviceName: string;
    status: string;
    createdAt: string;
}

interface NodeSummary {
    id: string;
    name: string;
    status: string;
    lastSeenAt: string | null;
}

interface RecentIncident {
    id: string;
    title: string;
    severity: string;
    status: string;
    startedAt: string;
}

interface Operations {
    activeDeployments: number;
    queuedJobs: number;
    runningJobs: number;
    failedJobs: number;
}

export default function AdminDashboard({
    user,
    counts,
    recent_deployments,
    jobs,
    operations,
    host_history,
    recent_incidents,
    nodes,
}: {
    user: AdminUser;
    counts: Record<string, number>;
    recent_deployments: RecentDeployment[];
    jobs: Record<string, number>;
    operations: Operations;
    host_history: HostPoint[];
    recent_incidents: RecentIncident[];
    nodes: NodeSummary[];
}) {
    const [range, setRange] = useState<Range>('1h');
    const [metric, setMetric] = useState<'cpu' | 'memory'>('cpu');

    const current = host_history.length > 0 ? host_history[host_history.length - 1] : null;
    const rangeMeta = RANGES.find((option) => option.value === range) ?? RANGES[2];
    const cutoff = Date.now() - rangeMeta.minutes * 60_000;
    const windowPoints = host_history.filter((point) => new Date(point.capturedAt).getTime() >= cutoff);
    const baseline = windowPoints[0];
    const cpuHistory = windowPoints.map((point) => point.cpuPercent);
    const memoryHistory = windowPoints.map((point) => point.memoryUsedMb / 1024);
    const storageHistory = windowPoints.map((point) => point.storageUsedMb / 1024);
    const chartValues = metric === 'cpu' ? cpuHistory : memoryHistory;
    const chartLabels = windowPoints.map((point) =>
        new Date(point.capturedAt).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }),
    );
    const chartFormat =
        metric === 'cpu' ? (value: number) => `${Math.round(value)}%` : (value: number) => value.toFixed(1);

    const cpuDelta = current && baseline ? current.cpuPercent - baseline.cpuPercent : null;
    const memoryDelta =
        current && baseline && baseline.memoryUsedMb > 0
            ? ((current.memoryUsedMb - baseline.memoryUsedMb) / baseline.memoryUsedMb) * 100
            : null;
    const storageDelta =
        current && baseline && baseline.storageUsedMb > 0
            ? ((current.storageUsedMb - baseline.storageUsedMb) / baseline.storageUsedMb) * 100
            : null;

    usePoll(20000, {
        only: ['counts', 'recent_deployments', 'jobs', 'operations', 'host_history', 'recent_incidents', 'nodes'],
    });
    const platformTotals: Array<[string, number]> = [
        ['User', counts.users ?? 0],
        ['Organization', counts.organizations ?? 0],
        ['Project', counts.projects ?? 0],
        ['Service', counts.services ?? 0],
        ['Database', counts.databases ?? 0],
        ['Bucket', counts.buckets ?? 0],
        ['Deployment', counts.deployments ?? 0],
        ['Backup', counts.backups ?? 0],
    ];

    return (
        <>
            <Head title="Admin" />

            <AdminShell user={user} title="Platform admin" description="Ringkasan seluruh platform.">
                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    <MetricCard
                        icon={Cpu}
                        label="CPU"
                        value={current ? `${Math.round(current.cpuPercent)}%` : '—'}
                        change={cpuDelta !== null ? signed(cpuDelta, 1, '%') : undefined}
                        hint={`sejak awal ${rangeMeta.label}`}
                        changeTone="danger"
                        history={cpuHistory}
                        sparkTone="brand"
                    />
                    <MetricCard
                        icon={Memory}
                        label="Memori"
                        value={current ? gb(current.memoryUsedMb) : '—'}
                        unit="GB"
                        hint={current ? `dari ${gb(current.memoryTotalMb)} GB` : undefined}
                        change={memoryDelta !== null ? signed(memoryDelta, 1, '%') : undefined}
                        changeTone="success"
                        history={memoryHistory}
                        sparkTone="info"
                    />
                    <MetricCard
                        icon={HardDrive}
                        label="Storage"
                        value={current ? gb(current.storageUsedMb) : '—'}
                        unit="GB"
                        hint={current ? `dari ${gb(current.storageTotalMb)} GB` : undefined}
                        change={storageDelta !== null ? signed(storageDelta, 1, '%') : undefined}
                        history={storageHistory}
                    />
                </section>

                <Card title="Resource Usage" description="CPU dan memori host dari sampel Node Agent.">
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-kumo-hairline px-4 py-3">
                        <div className="inline-flex rounded-md bg-kumo-elevated p-0.5 ring ring-kumo-hairline">
                            {(['cpu', 'memory'] as const).map((option) => (
                                <button
                                    key={option}
                                    type="button"
                                    onClick={() => setMetric(option)}
                                    className={tabClass(metric === option)}
                                >
                                    {option === 'cpu' ? 'CPU' : 'Memori'}
                                </button>
                            ))}
                        </div>
                        <div className="inline-flex rounded-md bg-kumo-elevated p-0.5 ring ring-kumo-hairline">
                            {RANGES.map((option) => (
                                <button
                                    key={option.value}
                                    type="button"
                                    onClick={() => setRange(option.value)}
                                    className={tabClass(range === option.value)}
                                >
                                    {option.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="p-4">
                        <ResourceChart
                            values={chartValues}
                            labels={chartLabels}
                            format={chartFormat}
                            tone={metric === 'cpu' ? 'brand' : 'info'}
                        />
                    </div>
                </Card>

                <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat
                        label="Deployment aktif"
                        value={operations.activeDeployments}
                        hint="Sedang antre, dibangun, atau dideploy."
                    />
                    <Stat label="Job berjalan" value={operations.runningJobs} hint="Worker yang sedang mengeksekusi." />
                    <Stat label="Job gagal" value={operations.failedJobs} hint="Perlu ditinjau." />
                    <Stat label="Job antre" value={operations.queuedJobs} hint="Menunggu worker." />
                </section>

                <details className="mt-4 rounded-lg bg-kumo-base shadow-xs ring ring-kumo-line">
                    <summary className="cursor-pointer px-4 py-3 text-[13px] font-semibold text-kumo-default">
                        Ringkasan platform
                    </summary>
                    <Table>
                        <thead>
                            <tr>
                                <Th>Metrik</Th>
                                <Th>Jumlah</Th>
                            </tr>
                        </thead>
                        <tbody>
                            {platformTotals.map(([label, value]) => (
                                <tr key={label}>
                                    <Td>{label}</Td>
                                    <Td className="tabular-nums">{value.toLocaleString('id-ID')}</Td>
                                </tr>
                            ))}
                        </tbody>
                    </Table>
                </details>

                <div className="mt-6 grid gap-4 lg:grid-cols-[1.4fr_1fr]">
                    <Card title="Antrean Job" description="Status seluruh Job worker.">
                        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-4">
                            {['queued', 'running', 'succeeded', 'failed'].map((status) => (
                                <div
                                    key={status}
                                    className="rounded-lg bg-kumo-elevated px-3 py-2.5 ring ring-kumo-hairline"
                                >
                                    <p className="text-[10.5px] tracking-wide text-kumo-subtle uppercase">
                                        {statusLabel(status)}
                                    </p>
                                    <p className="mt-0.5 text-[18px] font-semibold tabular-nums">
                                        {(jobs[status] ?? 0).toLocaleString('id-ID')}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </Card>

                    <Card
                        title="Node"
                        description="Agent yang menjalankan container."
                        actions={
                            <Link
                                href="/admin/infrastructure"
                                className="text-[11.5px] text-kumo-subtle hover:text-kumo-strong"
                            >
                                Detail →
                            </Link>
                        }
                    >
                        {nodes.length === 0 ? (
                            <Empty hint="Jalankan Node Agent agar daftar Node terisi.">Belum ada Node.</Empty>
                        ) : (
                            nodes.map((node) => (
                                <Row key={node.id}>
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-[13px] text-kumo-strong">{node.name}</p>
                                        <p className="text-[11.5px] text-kumo-subtle">
                                            Terakhir terlihat {formatTime(node.lastSeenAt)}
                                        </p>
                                    </div>
                                    <StatusBadge status={node.status} />
                                </Row>
                            ))
                        )}
                    </Card>
                </div>

                <div className="mt-4">
                    <Card
                        title="Deployment terbaru"
                        actions={
                            <Link href="/admin/runs" className="text-[11.5px] text-kumo-subtle hover:text-kumo-strong">
                                Semua run →
                            </Link>
                        }
                    >
                        {recent_deployments.length === 0 ? (
                            <Empty hint="Deploy Service pertama agar riwayat Deployment muncul di sini.">
                                Belum ada Deployment.
                            </Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Service</Th>
                                        <Th>Status</Th>
                                        <Th>Dibuat</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recent_deployments.map((deployment) => (
                                        <tr key={deployment.id}>
                                            <Td>{deployment.serviceName}</Td>
                                            <Td>
                                                <StatusBadge status={deployment.status} />
                                            </Td>
                                            <Td className="text-kumo-subtle">{formatTime(deployment.createdAt)}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                        )}
                    </Card>
                </div>

                <div className="mt-4">
                    <Card
                        title="Insiden terbaru"
                        description="Lima insiden terakhir yang dicatat operator."
                        actions={
                            <Link
                                href="/admin/incidents"
                                className="text-[11.5px] text-kumo-subtle hover:text-kumo-strong"
                            >
                                Semua insiden →
                            </Link>
                        }
                    >
                        {recent_incidents.length === 0 ? (
                            <Empty hint="Insiden yang dicatat operator muncul di sini.">Belum ada insiden.</Empty>
                        ) : (
                            <Table>
                                <thead>
                                    <tr>
                                        <Th>Insiden</Th>
                                        <Th>Severity</Th>
                                        <Th>Status</Th>
                                        <Th>Mulai</Th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {recent_incidents.map((incident) => (
                                        <tr key={incident.id}>
                                            <Td>{incident.title}</Td>
                                            <Td className="capitalize">{incident.severity}</Td>
                                            <Td>
                                                <StatusBadge status={incident.status} />
                                            </Td>
                                            <Td className="text-kumo-subtle">{formatTime(incident.startedAt)}</Td>
                                        </tr>
                                    ))}
                                </tbody>
                            </Table>
                        )}
                    </Card>
                </div>
            </AdminShell>
        </>
    );
}
