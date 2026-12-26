import { z } from 'zod';
import { zodToJsonSchema } from 'zod-to-json-schema';
import {
  CACHE_SCOPES, JOB_STATUSES, registerSchema, loginSchema, changePasswordSchema,
  createGraphSchema, listGraphsQuerySchema, graphIdParamSchema, createJobSchema,
  listJobsQuerySchema, jobIdParamSchema, downloadFormatSchema, pairQuerySchema,
} from '@prj/shared';
export const openApiSpec = {
  openapi: '3.0.3',
  info: {
    title: 'Graph Algorithm Visualizer API',
    version: '2.0.0',
    description:
      'REST API cho xác thực, lưu trữ đồ thị đa định dạng, chạy thuật toán nền qua worker_threads, cache chuẩn tắc và tải kết quả.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: {
      bearerAuth: {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'JWT',
      },
    },
  },
  paths: {
    '/health': {
      get: { summary: 'Kiểm tra trạng thái API, PostgreSQL và hàng đợi worker', responses: { '200': { description: 'OK' } } },
    },
    '/auth/register': {
      post: { summary: 'Đăng ký tài khoản mới', responses: { '201': { description: 'Created' }, '409': { description: 'Email đã tồn tại' } } },
    },
    '/auth/login': {
      post: { summary: 'Đăng nhập và cấp cặp Access/Refresh token', responses: { '200': { description: 'OK' } } },
    },
    '/auth/refresh': {
      post: { summary: 'Đổi cặp token mới (rotation + reuse detection)', responses: { '200': { description: 'OK' } } },
    },
    '/auth/logout': {
      post: { summary: 'Thu hồi phiên hiện tại', responses: { '200': { description: 'OK' } } },
    },
    '/auth/change-password': {
      post: { summary: 'Đổi mật khẩu và thu hồi toàn bộ phiên cũ', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/auth/me': {
      get: { summary: 'Lấy thông tin tài khoản và mức sử dụng quota', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/graphs': {
      post: { summary: 'Lưu đồ thị từ văn bản', security: [{ bearerAuth: [] }], responses: { '201': { description: 'Created' } } },
      get: { summary: 'Danh sách đồ thị đã lưu (cursor pagination)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/graphs/upload': {
      post: {
        summary: 'Tải file đồ thị lớn (multipart/form-data streaming: TXT, CSV, JSON)',
        security: [{ bearerAuth: [] }],
        responses: { '201': { description: 'Created' }, '413': { description: 'File quá lớn' }, '429': { description: 'Vượt quota dung lượng' } },
      },
    },
    '/graphs/{id}': {
      get: { summary: 'Lấy chi tiết đồ thị', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
      delete: { summary: 'Xóa mềm đồ thị của user', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/jobs': {
      post: {
        summary: 'Chạy thuật toán (hỗ trợ Idempotency-Key, Cache Hit trả 200, Cache Miss trả 202)',
        description: 'Với thuật toán DFS ở chế độ path, params.target là bắt buộc.',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'Cache Hit' }, '202': { description: 'Accepted' }, '409': { description: 'Idempotency conflict' } },
      },
      get: { summary: 'Lịch sử chạy thuật toán của user', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/jobs/{id}': {
      get: { summary: 'Chi tiết tác vụ + summaryJson + previewSubgraph', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/jobs/{id}/cancel': {
      post: { summary: 'Hủy tác vụ PENDING hoặc RUNNING (phối hợp coalescing)', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
    '/jobs/{id}/download': {
      get: {
        summary: 'Tải file kết quả (?format=json|txt|csv), tự khôi phục nhãn gốc',
        security: [{ bearerAuth: [] }],
        responses: { '200': { description: 'OK' }, '410': { description: 'Artifact hết hạn' } },
      },
    },
    '/jobs/{id}/events': {
      get: { summary: 'Server-Sent Events (SSE) theo dõi tiến trình tác vụ', security: [{ bearerAuth: [] }], responses: { '200': { description: 'SSE stream' } } },
    },
    '/jobs/{id}/pair': {
      get: { summary: 'Truy vấn tức thì đường đi ngắn nhất cặp (u, v) từ tác vụ Floyd-Warshall', security: [{ bearerAuth: [] }], responses: { '200': { description: 'OK' } } },
    },
  },
};

const str = z.string();
const num = z.number();
const bool = z.boolean();
const record = z.record(z.unknown());
const user = z.object({ id: str, name: str, email: str, role: z.enum(['USER','ADMIN']), createdAt: str,
  quota: z.object({ usedStorageBytes: num, maxStorageBytes: num, activeJobs: num, maxConcurrentJobs: num }).optional() });
const session = z.object({ user, accessToken: str });
const graph = z.object({ id: str, graphBlobId: str, graphHash: str, title: str, originalFilename: str.nullable(),
  inputFormat: z.enum(['TXT_EDGE_LIST','CSV','JSON']), directed: bool, weighted: bool, hasNegativeEdge: bool.optional(), vertexCount: num,
  edgeCount: num, sizeBytes: num, inputAvailable: bool, firstVertexLabel: str.optional(), createdAt: str, updatedAt: str });
const graphDetail = graph.extend({ rawInput: str.nullable(), metadata: record.nullable(), displayLabels: z.record(str).optional() });
const preview = z.object({ n: num, edgeCount: num, directed: bool, weighted: bool, displayLabels: z.record(str), rawInput: str });
const job = z.object({ id: str, graphBlobId: str, userGraphId: str.nullable(), graphTitle: str.nullable(),
  requestedAlgorithmId: str, resolvedAlgorithmId: str, params: record, status: z.enum(JOB_STATUSES),
  cacheHit: bool, cacheScope: z.enum(CACHE_SCOPES), cacheId: str.nullable(), summaryJson: record.nullable(),
  previewSubgraph: preview.nullable(), artifactAvailable: bool, artifactExpiresAt: str.nullable(),
  errorCode: str.nullable(), errorMessage: str.nullable(), createdAt: str, startedAt: str.nullable(), completedAt: str.nullable() });
const pair = z.object({ u: num, v: num, uLabel: str, vLabel: str, ok: bool, status: str,
  pathVertices: num.array(), pathVerticesLabeled: str.array().optional(), pathEdgeIds: str.array(), costLabel: str });
const error = z.object({ success: z.literal(false), error: z.object({ code: str, message: str, requestId: str.optional(),
  details: z.array(z.object({ field: str.optional(), line: num.nullable().optional(), message: str, suggestion: str.optional() })).optional() }) });

function schema(value: z.ZodTypeAny) {
  return zodToJsonSchema(value, { target: 'openApi3', $refStrategy: 'none' });
}
function json(value: z.ZodTypeAny) {
  return { 'application/json': { schema: schema(value) } };
}
function parameters(object: z.AnyZodObject, location: 'path' | 'query') {
  return Object.entries(object.shape as Record<string, z.ZodTypeAny>).map(([name, value]) => ({
    name, in: location, required: location === 'path' || !value.isOptional(), schema: schema(value),
  }));
}
type Contract = { body?: z.ZodTypeAny; data?: z.ZodTypeAny; query?: z.AnyZodObject; paged?: boolean };
const contracts: Record<string, Contract> = {
  'get /health': { data: z.object({ status: str, uptimeSeconds: num, database: str, timestamp: str, queue: record.optional() }) },
  'post /auth/register': { body: registerSchema, data: session },
  'post /auth/login': { body: loginSchema, data: session },
  'post /auth/refresh': { data: session },
  'post /auth/logout': { data: z.object({ loggedOut: bool }) },
  'post /auth/change-password': { body: changePasswordSchema, data: z.object({ passwordChanged: bool }) },
  'get /auth/me': { data: z.object({ user }) },
  'post /graphs': { body: createGraphSchema, data: z.object({ graph }) },
  'post /graphs/upload': { data: z.object({ graph }) },
  'get /graphs': { query: listGraphsQuerySchema, data: z.object({ graphs: graph.array() }), paged: true },
  'get /graphs/{id}': { data: z.object({ graph: graphDetail }) },
  'delete /graphs/{id}': { data: z.object({ deleted: bool }) },
  'post /jobs': { body: createJobSchema, data: z.object({ job }) },
  'get /jobs': { query: listJobsQuerySchema, data: z.object({ jobs: job.array() }), paged: true },
  'get /jobs/{id}': { data: z.object({ job }) },
  'post /jobs/{id}/cancel': { data: z.object({ job }) },
  'get /jobs/{id}/pair': { query: pairQuerySchema, data: z.object({ pair }) },
  'get /jobs/{id}/download': { query: downloadFormatSchema },
  'get /jobs/{id}/events': {},
};
for (const [path, methods] of Object.entries(openApiSpec.paths)) {
  for (const [method, operation] of Object.entries(methods)) {
    const contract = contracts[method + ' ' + path];
    const params = path.includes('{id}') ? parameters(path.startsWith('/jobs') ? jobIdParamSchema : graphIdParamSchema, 'path') : [];
    if (contract.query) params.push(...parameters(contract.query, 'query'));
    Object.assign(operation, { parameters: params });
    if (method === 'post' && path === '/jobs') Object.assign(operation, { parameters: [...params,
      { in: 'header', name: 'Idempotency-Key', required: false, schema: schema(str.min(1).max(128)) }] });
    if (contract.body) Object.assign(operation, { requestBody: { required: true, content: json(contract.body) } });
    if (path === '/graphs/upload') Object.assign(operation, { requestBody: { required: true, content: {
      'multipart/form-data': { schema: { type: 'object', required: ['file'], properties: {
        file: { type: 'string', format: 'binary' }, title: schema(str), inputFormat: schema(z.enum(['JSON','CSV','TXT_EDGE_LIST'])),
        weighted: schema(bool), directed: schema(bool), zeroIndexed: schema(bool),
      } } },
    } } });
    for (const [status, response] of Object.entries(operation.responses as Record<string, { description: string }>)) {
      if (Number(status) >= 400) Object.assign(response, { content: json(error) });
      else if (contract.data) {
        const success = z.object({ success: z.literal(true), data: contract.data });
        Object.assign(response, { content: json(contract.paged ? success.extend({ meta: z.object({ nextCursor: str.nullable() }) }) : success) });
      } else if (path.endsWith('/events')) Object.assign(response, { content: { 'text/event-stream': { schema: schema(str) } } });
      else Object.assign(response, { content: { 'application/json': { schema: schema(record) }, 'text/plain': { schema: schema(str) }, 'text/csv': { schema: schema(str) } } });
    }
    Object.assign(operation.responses, { default: { description: 'API error', content: json(error) } });
  }
}
