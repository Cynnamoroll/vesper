import { handleVercelDeploymentWebhook } from '@/lib/webhook-handlers';

export const maxDuration = 60;

export async function POST(request: Request) {
  return handleVercelDeploymentWebhook(request);
}
