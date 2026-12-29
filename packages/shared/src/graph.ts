import { z } from 'zod';

export const createGraphSchema = z.object({
  title: z.string().trim().min(1, 'Tên đồ thị không được trống').max(120),
  rawInput: z.string().min(1, 'Nội dung đồ thị không được trống').max(5 * 1024 * 1024),
  directed: z.boolean().default(false),
  weighted: z.boolean().default(false),
  originalFilename: z.string().trim().max(255).optional(),
  metadata: z.record(z.unknown()).optional(),
});

export const listGraphsQuerySchema = z.object({
  cursor: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const graphIdParamSchema = z.object({
  id: z.string().uuid('ID đồ thị không hợp lệ'),
});

export const listGraphVerticesQuerySchema = z.object({
  q: z.string().trim().max(120).optional().default(''),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export type CreateGraphInput = z.infer<typeof createGraphSchema>;
export type ListGraphsQuery = z.infer<typeof listGraphsQuerySchema>;
export type ListGraphVerticesQuery = z.infer<typeof listGraphVerticesQuerySchema>;

export interface GraphVertexSuggestionDto {
  id: number;
  label: string;
}

export interface UserGraphSummaryDto {
  id: string;
  graphBlobId: string;
  graphHash: string;
  title: string;
  originalFilename: string | null;
  inputFormat: 'TXT_EDGE_LIST' | 'CSV' | 'JSON';
  directed: boolean;
  weighted: boolean;
  hasNegativeEdge?: boolean;
  vertexCount: number;
  edgeCount: number;
  sizeBytes: number;
  inputAvailable: boolean;
  firstVertexLabel?: string;
  createdAt: string;
  updatedAt: string;
}

export interface UserGraphDetailDto extends UserGraphSummaryDto {
  rawInput: string | null;
  displayLabels?: Record<number, string>;
  metadata: Record<string, unknown> | null;
}
