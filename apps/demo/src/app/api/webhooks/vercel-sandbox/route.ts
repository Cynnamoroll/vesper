import { handleVercelSandboxWebhook } from '@/lib/webhook-handlers';

export const maxDuration = 30;

export async function POST(request: Request) {
  return handleVercelSandboxWebhook(request);
}
