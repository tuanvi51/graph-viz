export const ERROR_CODES = {
  VALIDATION_ERROR: 'VALIDATION_ERROR',
  UNAUTHORIZED: 'UNAUTHORIZED',
  TOKEN_REUSE_DETECTED: 'TOKEN_REUSE_DETECTED',
  FORBIDDEN: 'FORBIDDEN',
  NOT_FOUND: 'NOT_FOUND',
  CONFLICT: 'CONFLICT',
  GRAPH_PARSE_ERROR: 'GRAPH_PARSE_ERROR',
  ALGORITHM_NOT_APPLICABLE: 'ALGORITHM_NOT_APPLICABLE',
  QUOTA_EXCEEDED: 'QUOTA_EXCEEDED',
  QUEUE_FULL: 'QUEUE_FULL',
  JOB_NOT_CANCELLABLE: 'JOB_NOT_CANCELLABLE',
  ARTIFACT_EXPIRED: 'ARTIFACT_EXPIRED',
  SERVICE_UNAVAILABLE: 'SERVICE_UNAVAILABLE',
  RATE_LIMITED: 'RATE_LIMITED',
  INTERNAL_ERROR: 'INTERNAL_ERROR',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface ApiSuccessResponse<T, M = Record<string, unknown>> {
  success: true;
  data: T;
  meta?: M;
}

export interface ApiErrorDetail {
  field?: string;
  message: string;
  line?: number | null;
  suggestion?: string;
}

export interface ApiErrorResponse {
  success: false;
  error: {
    code: string;
    message: string;
    details?: ApiErrorDetail[];
    requestId?: string;
  };
}
