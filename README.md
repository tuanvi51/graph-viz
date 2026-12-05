# Graph Viz

Ứng dụng trực quan hóa thuật toán đồ thị bằng React và SVG, hỗ trợ mô phỏng tiến/lùi từng bước.

## Thuật toán

BFS, DFS, Dijkstra, Bellman–Ford, Floyd–Warshall, Kruskal, Prim và Hamilton Backtracking.

## Chạy trên máy

Yêu cầu Node.js và npm tương thích với Vite 6.

```sh
npm ci
npm run dev
```

Mở địa chỉ mà Vite in ra trong terminal.

```sh
npm test
npm run build
npm run preview
```

## Các nhánh

- `main`: bản đầy đủ với 8 thuật toán.
- `demo`: giao diện và bộ thực thi chỉ cho phép DFS và Hamilton; giữ mã nguồn các thuật toán còn lại.

Chuyển bản bằng `git switch main` hoặc `git switch demo`. Khởi động lại Vite sau khi chuyển nhánh; nếu dùng bản build, chạy lại `npm run build`.
