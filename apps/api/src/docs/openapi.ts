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
