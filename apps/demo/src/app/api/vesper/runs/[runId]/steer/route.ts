import { NextResponse } from 'next/server';
import { z } from 'zod';
import { steerDurableDemoRun } from '@/lib/vesper-demo-engine';

export const maxDuration = 60;

const steerSchema = z.object({
  message: z.string().min(1).max(1000),
  author: z.string().max(120).optional(),
  channel: z.enum(['web', 'slack', 'github', 'linear']).default('web'),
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

  const parsed = steerSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid steering message.', issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const run = await steerDurableDemoRun({
      runId,
      message: parsed.data.message,
      author: parsed.data.author,
      channel: parsed.data.channel,
    });
    return NextResponse.json({ run });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes('not found') ? 404 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
