import { handleVesperChatWebhook } from '@/lib/chat-bot';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { readonly params: Promise<{ readonly platform: string }> },
) {
  const { platform } = await context.params;
  return handleVesperChatWebhook(platform, request);
}
