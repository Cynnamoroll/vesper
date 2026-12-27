import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  listDurableDemoRuns,
  startDurableDemoRun,
} from '@/lib/vesper-demo-engine';

export const maxDuration = 60;

const createRunSchema = z.object({
  scenario: z.enum(['bug-fix', 'preview-self-heal']).default('bug-fix'),
  prompt: z.string().max(2000).optional(),
  autonomy: z.enum(['off', 'low', 'medium', 'high']).optional(),
  deploymentId: z.string().max(128).optional(),
});

export async function GET() {
  const runs = await listDurableDemoRuns();
  return NextResponse.json({ runs });
}

export async function POST(request: Request) {
  let body: unknown = {};
  try {
    const raw = await request.text();
    body = raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = createRunSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid run request.', issues: parsed.error.issues },
      { status: 400 },
    );
  }

  try {
    const run = await startDurableDemoRun(parsed.data);
    return NextResponse.json({ run }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
