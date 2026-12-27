import { NextResponse } from 'next/server';
import { z } from 'zod';
import { approveDurableDemoRun } from '@/lib/vesper-demo-engine';

export const maxDuration = 60;

const approveSchema = z.object({
  decision: z.enum(['allow', 'deny']),
  actor: z.string().max(120).optional(),
  reason: z.string().max(500).optional(),
});

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly runId: string }> },
) {
  const { runId } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = approveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid approval decision.', issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const run = await approveDurableDemoRun({
      runId,
      decision: parsed.data.decision,
      actor: parsed.data.actor,
      reason: parsed.data.reason,
    });
    return NextResponse.json({ run });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('not found') ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
