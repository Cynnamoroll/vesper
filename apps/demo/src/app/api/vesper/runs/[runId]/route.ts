import { NextResponse } from 'next/server';
import { getDurableDemoRun } from '@/lib/vesper-demo-engine';

export const maxDuration = 60;

export async function GET(
  _request: Request,
  context: { readonly params: Promise<{ readonly runId: string }> },
) {
  const { runId } = await context.params;
  const run = await getDurableDemoRun(runId);
  if (!run) {
    return NextResponse.json({ error: `Run "${runId}" not found.` }, { status: 404 });
  }
  return NextResponse.json({ run });
}
