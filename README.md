# Graph Viz

Ứng dụng trực quan hóa thuật toán đồ thị bằng React và SVG, hỗ trợ mô phỏng tiến/lùi từng bước.

## Thuật toán

Nhánh `demo` chỉ cho chọn và chạy **DFS** và **Hamilton Backtracking**. Mã nguồn 6 thuật toán còn lại vẫn được giữ nhưng không đăng ký vào bộ thực thi.

Nhánh `main` chạy đủ BFS, DFS, Dijkstra, Bellman–Ford, Floyd–Warshall, Kruskal, Prim và Hamilton Backtracking.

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
