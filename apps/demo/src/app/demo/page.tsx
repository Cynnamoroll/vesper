import type { Metadata } from 'next';
import { WorkbenchClient } from '@/components/WorkbenchClient';

export const metadata: Metadata = {
  title: 'Workbench (Interactive Simulator) — Vesper',
  description:
    'Client-side interactive simulator workbench for Vesper durable Factory Droid checkpoints, HITL approvals, and Agent Runs OpenTelemetry trace waterfalls.',
};

export default function DemoPage() {
  return <WorkbenchClient />;
}
