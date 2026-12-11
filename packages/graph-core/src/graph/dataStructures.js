/**
 * Lazy Binary Min-Heap dùng chung cho Dijkstra và Prim.
 * Không cần thao tác decrease-key phức tạp; cho phép đẩy bản ghi mới và bỏ qua bản ghi cũ khi pop.
 */
export class MinHeap {
  constructor(compareFn = (a, b) => a.key - b.key) {
    this.items = [];
    this.compare = compareFn;
  }

  get size() {
    return this.items.length;
  }

  isEmpty() {
    return this.items.length === 0;
  }

  push(item) {
    this.items.push(item);
    this._siftUp(this.items.length - 1);
  }

  pop() {
    if (this.items.length === 0) return undefined;
    const top = this.items[0];
    const last = this.items.pop();
    if (this.items.length > 0) {
      this.items[0] = last;
      this._siftDown(0);
    }
    return top;
  }

  _siftUp(idx) {
    let i = idx;
    while (i > 0) {
      const parent = (i - 1) >> 1;
      if (this.compare(this.items[i], this.items[parent]) < 0) {
        const tmp = this.items[i];
        this.items[i] = this.items[parent];
        this.items[parent] = tmp;
        i = parent;
      } else {
        break;
      }
    }
  }

  _siftDown(idx) {
    let i = idx;
    const len = this.items.length;
    while (true) {
      const left = i * 2 + 1;
      const right = left + 1;
      let smallest = i;

      if (left < len && this.compare(this.items[left], this.items[smallest]) < 0) {
        smallest = left;
      }
      if (right < len && this.compare(this.items[right], this.items[smallest]) < 0) {
        smallest = right;
      }
      if (smallest === i) break;

      const tmp = this.items[i];
      this.items[i] = this.items[smallest];
      this.items[smallest] = tmp;
      i = smallest;
    }
  }
}

/**
 * Cấu trúc Disjoint Set Union (Union-Find) với nén đường đi (path compression)
 * và gộp theo hạng (union by rank) dùng cho thuật toán Kruskal.
 */
export class DisjointSet {
  constructor(n) {
    this.n = n;
    this.parent = new Int32Array(n + 1);
    this.rank = new Int32Array(n + 1);
    for (let i = 1; i <= n; i++) {
      this.parent[i] = i;
    }
  }

  find(x) {
    let root = x;
    while (this.parent[root] !== root) {
      root = this.parent[root];
    }
    let cur = x;
    while (cur !== root) {
      const next = this.parent[cur];
      this.parent[cur] = root;
      cur = next;
    }
    return root;
  }

  union(a, b) {
    let ra = this.find(a);
    let rb = this.find(b);
    if (ra === rb) return false;

    if (this.rank[ra] < this.rank[rb]) {
      const tmp = ra;
      ra = rb;
      rb = tmp;
    }
    this.parent[rb] = ra;
    if (this.rank[ra] === this.rank[rb]) {
      this.rank[ra] += 1;
    }
    return true;
  }
}
