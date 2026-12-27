import {
  createFactoryClient,
  createWorkstream,
  getMessages,
  listHomeWorkstreams,
  listWorkstreams,
  type CreateWorkstream201ResponseBody,
  type CreateWorkstreamRequestBody,
  type GetMessages200ResponseBody,
  type ListHomeWorkstreams200ResponseBody,
  type ListWorkstreams200ResponseBody,
} from '@factory/droid-sdk/api';
import { defineTool, type ToolContext } from 'eve/tools';
import { z } from 'zod';

/**
 * Injectable subset of `@factory/droid-sdk/api` workstream operations so
 * callers and tests can run deterministically without live network requests.
 */
export interface FactoryWorkstreamApiClient {
  createWorkstream(params: {
    readonly body: CreateWorkstreamRequestBody;
    readonly orgId?: string;
  }): Promise<CreateWorkstream201ResponseBody>;
  listWorkstreams(params?: {
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<ListWorkstreams200ResponseBody>;
  listHomeWorkstreams(params?: {
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<ListHomeWorkstreams200ResponseBody>;
  getMessages(params: {
    readonly sessionId: string;
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<GetMessages200ResponseBody>;
}

export interface CreateFactoryWorkstreamBridgeOptions {
  readonly apiKey?: string | (() => string | undefined | Promise<string | undefined>);
  readonly baseUrl?: string;
  readonly orgId?: string;
  readonly client?: FactoryWorkstreamApiClient;
}

export interface StartWorkstreamInput {
  readonly title: string;
  readonly brief: string;
  readonly target:
    | { readonly kind: 'environment'; readonly environmentId: string }
    | { readonly kind: 'computer'; readonly computerId: string };
  readonly orgId?: string;
}

export interface FactoryWorkstreamBridge {
  startWorkstream(
    input: StartWorkstreamInput,
  ): Promise<CreateWorkstream201ResponseBody & { readonly title: string }>;
  listWorkstreams(params?: {
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<ListWorkstreams200ResponseBody>;
  listHomeWorkstreams(params?: {
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<ListHomeWorkstreams200ResponseBody>;
  readWorkstreamMessages(params: {
    readonly sessionId: string;
    readonly limit?: number;
    readonly cursor?: string;
    readonly orgId?: string;
  }): Promise<GetMessages200ResponseBody>;
}

function formatFactoryApiError(operation: string, error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }
  const detail =
    typeof error === 'object' && error !== null
      ? JSON.stringify(error)
      : String(error);
  return new Error(`Factory API ${operation} failed: ${detail}`);
}

function createDefaultWorkstreamApiClient(
  options: CreateFactoryWorkstreamBridgeOptions,
): FactoryWorkstreamApiClient {
  const sdkClient = createFactoryClient({
    apiKey: options.apiKey ?? (() => process.env.FACTORY_API_KEY),
    ...(options.baseUrl ? { baseUrl: options.baseUrl } : {}),
  });

  const buildHeaders = (orgId?: string) => {
    const resolvedOrgId = orgId ?? options.orgId;
    return resolvedOrgId ? { 'X-Factory-Org-Id': resolvedOrgId } : undefined;
  };

  return {
    async createWorkstream({ body, orgId }) {
      const headers = buildHeaders(orgId);
      const res = await createWorkstream({
        client: sdkClient,
        body,
        ...(headers ? { headers } : {}),
      });
      if (res.error || !res.data) {
        throw formatFactoryApiError('createWorkstream', res.error ?? 'empty response');
      }
      return res.data;
    },

    async listWorkstreams(params = {}) {
      const headers = buildHeaders(params.orgId);
      const res = await listWorkstreams({
        client: sdkClient,
        query: {
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(params.cursor ? { cursor: params.cursor } : {}),
        },
        ...(headers ? { headers } : {}),
      });
      if (res.error || !res.data) {
        throw formatFactoryApiError('listWorkstreams', res.error ?? 'empty response');
      }
      return res.data;
    },

    async listHomeWorkstreams(params = {}) {
      const headers = buildHeaders(params.orgId);
      const res = await listHomeWorkstreams({
        client: sdkClient,
        query: {
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(params.cursor ? { cursor: params.cursor } : {}),
        },
        ...(headers ? { headers } : {}),
      });
      if (res.error || !res.data) {
        throw formatFactoryApiError('listHomeWorkstreams', res.error ?? 'empty response');
      }
      return res.data;
    },

    async getMessages(params) {
      const headers = buildHeaders(params.orgId);
      const res = await getMessages({
        client: sdkClient,
        path: { sessionId: params.sessionId },
        query: {
          ...(params.limit !== undefined ? { limit: params.limit } : {}),
          ...(params.cursor ? { cursor: params.cursor } : {}),
        },
        ...(headers ? { headers } : {}),
      });
      if (res.error || !res.data) {
        throw formatFactoryApiError('getMessages', res.error ?? 'empty response');
      }
      return res.data;
    },
  };
}

/**
 * Creates a typed bidirectional bridge between Vercel `eve` workflows and
 * Factory Workstreams (`@factory/droid-sdk/api`).
 */
export function createFactoryWorkstreamBridge(
  options: CreateFactoryWorkstreamBridgeOptions = {},
): FactoryWorkstreamBridge {
  const api = options.client ?? createDefaultWorkstreamApiClient(options);

  return {
    async startWorkstream(input) {
      const body: CreateWorkstreamRequestBody =
        input.target.kind === 'environment'
          ? {
              target: {
                kind: 'environment',
                environmentId: input.target.environmentId,
              },
              title: input.title,
              brief: input.brief,
            }
          : {
              target: {
                kind: 'computer',
                computerId: input.target.computerId,
              },
              title: input.title,
              brief: input.brief,
            };

      const created = await api.createWorkstream({
        body,
        ...(input.orgId ? { orgId: input.orgId } : {}),
      });

      return {
        ...created,
        title: input.title,
      };
    },

    listWorkstreams(params) {
      return api.listWorkstreams(params);
    },

    listHomeWorkstreams(params) {
      return api.listHomeWorkstreams(params);
    },

    readWorkstreamMessages(params) {
      return api.getMessages(params);
    },
  };
}

const workstreamTargetSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('environment'),
    environmentId: z.string().min(1),
  }),
  z.object({
    kind: z.literal('computer'),
    computerId: z.string().min(1),
  }),
]);

export const workstreamHandoffInputSchema = z.discriminatedUnion('action', [
  z.object({
    action: z.literal('create'),
    title: z.string().min(1),
    brief: z.string().min(1),
    target: workstreamTargetSchema,
    orgId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('list'),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).optional(),
    orgId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('home'),
    limit: z.number().int().min(1).max(50).optional(),
    cursor: z.string().min(1).optional(),
    orgId: z.string().min(1).optional(),
  }),
  z.object({
    action: z.literal('messages'),
    sessionId: z.string().min(1),
    limit: z.number().int().min(1).max(100).optional(),
    cursor: z.string().min(1).optional(),
    orgId: z.string().min(1).optional(),
  }),
]);

export type WorkstreamHandoffInput = z.infer<typeof workstreamHandoffInputSchema>;

export type WorkstreamHandoffOutput =
  | ({ readonly action: 'create' } & CreateWorkstream201ResponseBody & {
      readonly title: string;
    })
  | ({ readonly action: 'list' } & ListWorkstreams200ResponseBody)
  | ({ readonly action: 'home' } & ListHomeWorkstreams200ResponseBody)
  | ({ readonly action: 'messages'; readonly sessionId: string } & GetMessages200ResponseBody);

export interface WorkstreamHandoffToolDependencies {
  readonly bridge?: FactoryWorkstreamBridge;
  readonly client?: FactoryWorkstreamApiClient;
  readonly apiKey?: string | (() => string | undefined | Promise<string | undefined>);
  readonly baseUrl?: string;
  readonly orgId?: string;
}

/**
 * Creates the `workstream_handoff` `eve` tool enabling durable `eve` workflows
 * to launch Factory Workstreams (`createWorkstream`), inspect inbox attention
 * (`listHomeWorkstreams`), list active workstreams (`listWorkstreams`), and
 * follow orchestrator transcripts (`getMessages`).
 */
export function createWorkstreamHandoffTool(
  deps: WorkstreamHandoffToolDependencies = {},
) {
  const bridge =
    deps.bridge ??
    createFactoryWorkstreamBridge({
      client: deps.client,
      apiKey: deps.apiKey,
      baseUrl: deps.baseUrl,
      orgId: deps.orgId,
    });

  const tool = defineTool({
    title: 'Factory Workstream Handoff',
    description:
      'Launches or inspects multi-agent Factory Workstreams via @factory/droid-sdk/api (createWorkstream, listWorkstreams, listHomeWorkstreams, getMessages) for bidirectional Factory Workstreams <-> Vercel eve handoffs.',
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: true,
    },
    inputSchema: workstreamHandoffInputSchema,
    async execute(
      input: WorkstreamHandoffInput,
      _ctx: ToolContext,
    ): Promise<WorkstreamHandoffOutput> {
      switch (input.action) {
        case 'create': {
          const result = await bridge.startWorkstream({
            title: input.title,
            brief: input.brief,
            target: input.target,
            ...(input.orgId ? { orgId: input.orgId } : {}),
          });
          return { action: 'create', ...result };
        }
        case 'list': {
          const result = await bridge.listWorkstreams({
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.orgId ? { orgId: input.orgId } : {}),
          });
          return { action: 'list', ...result };
        }
        case 'home': {
          const result = await bridge.listHomeWorkstreams({
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.orgId ? { orgId: input.orgId } : {}),
          });
          return { action: 'home', ...result };
        }
        case 'messages': {
          const result = await bridge.readWorkstreamMessages({
            sessionId: input.sessionId,
            ...(input.limit !== undefined ? { limit: input.limit } : {}),
            ...(input.cursor ? { cursor: input.cursor } : {}),
            ...(input.orgId ? { orgId: input.orgId } : {}),
          });
          return { action: 'messages', sessionId: input.sessionId, ...result };
        }
      }
    },
  });

  return tool as Omit<typeof tool, 'execute'> & {
    execute(input: WorkstreamHandoffInput, ctx: ToolContext): Promise<WorkstreamHandoffOutput>;
  };
}

export const workstreamHandoffTool = createWorkstreamHandoffTool();

export default workstreamHandoffTool;
