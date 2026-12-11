import { LIMITS } from '../config/limits.js';

/**
 * Tạo trạng thái mô phỏng ban đầu ở bước 0.
 * Phân tách rõ trạng thái tồn tại lâu (persistent) và highlight tạm thời của riêng bước hiện tại (active).
 */
export function createInitialSimState(n = 0) {
  return {
    n,
    persistentVertices: {},
    persistentEdges: {},
    activeVertices: [],
    activeEdges: [],
    dimOthers: false,
    dist: null,
    prev: null,
    queue: null,
    stack: null,
    dsu: null,
    round: null,
    floydPivot: null,
    floydHighlight: null,
    floydUpdates: null,
    totalCostLabel: null,
    textKey: 'step.init',
    textParams: {},
  };
}

/**
 * Sao chép sâu trạng thái mô phỏng để lưu snapshot độc lập, không dùng chung tham chiếu.
 */
export function cloneSimState(state) {
  return {
    n: state.n,
    persistentVertices: { ...state.persistentVertices },
    persistentEdges: { ...state.persistentEdges },
    activeVertices: [...state.activeVertices],
    activeEdges: [...state.activeEdges],
    dimOthers: state.dimOthers,
    dist: state.dist ? { ...state.dist } : null,
    prev: state.prev ? { ...state.prev } : null,
    queue: state.queue ? [...state.queue] : null,
    stack: state.stack ? [...state.stack] : null,
    dsu: state.dsu ? { ...state.dsu } : null,
    round: state.round,
    floydPivot: state.floydPivot,
    floydHighlight: state.floydHighlight ? { ...state.floydHighlight } : null,
    floydUpdates: state.floydUpdates ? { ...state.floydUpdates } : null,
    totalCostLabel: state.totalCostLabel,
    textKey: state.textKey,
    textParams: state.textParams ? { ...state.textParams } : {},
  };
}

/**
 * Reducer thuần áp dụng một sự kiện thuật toán lên trạng thái mô phỏng.
 * Dùng chung cho cả chạy tiến từng bước và dựng lại lịch sử từ snapshot khi tua lùi.
 * @param {object} state
 * @param {object} event
 */
export function applyEvent(state, event) {
  if (!event) return state;
  const next = cloneSimState(state);

  // Highlight tạm thời chỉ thuộc bước hiện tại
  next.activeVertices = Array.isArray(event.vertices) ? [...event.vertices] : [];
  next.activeEdges = Array.isArray(event.edges) ? [...event.edges] : [];
  if (event.dimOthers !== undefined) {
    next.dimOthers = Boolean(event.dimOthers);
  }

  if (event.clearPersistent) {
    next.persistentVertices = {};
    next.persistentEdges = {};
  }

  if (event.vertexStates) {
    for (const [vKey, st] of Object.entries(event.vertexStates)) {
      if (st === null) {
        delete next.persistentVertices[vKey];
      } else {
        next.persistentVertices[vKey] = st;
      }
    }
  }

  if (event.edgeStates) {
    for (const [eKey, st] of Object.entries(event.edgeStates)) {
      if (st === null) {
        delete next.persistentEdges[eKey];
      } else {
        next.persistentEdges[eKey] = st;
      }
    }
  }

  const d = event.delta;
  if (d) {
    if (d.distPatch) {
      next.dist = { ...(next.dist || {}), ...d.distPatch };
    }
    if (d.prevPatch) {
      next.prev = { ...(next.prev || {}), ...d.prevPatch };
    }
    if (d.queue !== undefined) {
      next.queue = d.queue ? [...d.queue] : null;
    }
    if (d.stack !== undefined) {
      next.stack = d.stack ? [...d.stack] : null;
    }
    if (d.dsuPatch) {
      next.dsu = { ...(next.dsu || {}), ...d.dsuPatch };
    }
    if (d.round !== undefined) {
      next.round = d.round;
    }
    if (d.floydPivot !== undefined) {
      next.floydPivot = d.floydPivot;
    }
    if (d.floydHighlight !== undefined) {
      next.floydHighlight = d.floydHighlight ? { ...d.floydHighlight } : null;
    }
    if (d.floydCell) {
      next.floydUpdates = {
        ...(next.floydUpdates || {}),
        [`${d.floydCell.i},${d.floydCell.j}`]: d.floydCell.val,
      };
    }
    if (d.totalCostLabel !== undefined) {
      next.totalCostLabel = d.totalCostLabel;
    }
  }

  if (event.textKey) {
    next.textKey = event.textKey;
    next.textParams = event.textParams ? { ...event.textParams } : {};
  }

  return next;
}

function estimateBytes(obj) {
  try {
    return JSON.stringify(obj).length * 2;
  } catch {
    return 256;
  }
}

/**
 * Bộ lưu trữ lịch sử mô phỏng theo cơ chế Snapshot (mỗi K bước) + Delta.
 * Kiểm soát cả số sự kiện tối đa lẫn dung lượng ước lượng (tính cả snapshot).
 */
export class SimulationHistoryStore {
  constructor(n, options = {}) {
    this.n = n;
    this.snapshotInterval = options.snapshotInterval ?? LIMITS.SNAPSHOT_INTERVAL;
    this.maxEvents = options.maxEvents ?? LIMITS.MAX_HISTORY_EVENTS;
    this.maxBytes = options.maxBytes ?? LIMITS.MAX_HISTORY_BYTES;

    this.events = [];
    this.snapshots = new Map();
    const initial = createInitialSimState(n);
    this.snapshots.set(0, initial);
    this.latestState = initial;
    this.estimatedBytes = estimateBytes(initial);
    this.truncated = false;
  }

  get length() {
    return this.events.length;
  }

  appendEvents(chunk) {
    if (!Array.isArray(chunk) || chunk.length === 0 || this.truncated) {
      return 0;
    }
    let added = 0;
    for (const ev of chunk) {
      const evBytes = estimateBytes(ev);
      const nextStep = this.events.length + 1;
      const willSnapshot = nextStep % this.snapshotInterval === 0;
      const candidateState = applyEvent(this.latestState, ev);
      const snapBytes = willSnapshot ? estimateBytes(candidateState) : 0;

      if (nextStep > this.maxEvents || this.estimatedBytes + evBytes + snapBytes > this.maxBytes) {
        this.truncated = true;
        break;
      }

      this.events.push(ev);
      this.latestState = candidateState;
      this.estimatedBytes += evBytes + snapBytes;
      if (willSnapshot) {
        this.snapshots.set(nextStep, cloneSimState(candidateState));
      }
      added += 1;
    }
    return added;
  }

  /**
   * Dựng lại chính xác trạng thái tại bước stepIndex (0 <= stepIndex <= length).
   */
  getStateAt(stepIndex) {
    const target = Math.max(0, Math.min(stepIndex, this.events.length));
    let snapIdx = target - (target % this.snapshotInterval);
    while (snapIdx > 0 && !this.snapshots.has(snapIdx)) {
      snapIdx -= this.snapshotInterval;
    }
    let state = cloneSimState(this.snapshots.get(snapIdx) || this.snapshots.get(0));
    for (let i = snapIdx; i < target; i++) {
      state = applyEvent(state, this.events[i]);
    }
    return state;
  }
}

/**
 * Tạo lớp hiển thị ngữ nghĩa tổng kết trực tiếp từ `result` (độc lập với lịch sử mô phỏng).
 */
export function buildResultSemanticOverlay(result) {
  if (!result) return null;
  const persistentVertices = {};
  const persistentEdges = {};

  if (Array.isArray(result.visitedVertices)) {
    for (const v of result.visitedVertices) persistentVertices[v] = 'visited';
  }
  if (Array.isArray(result.affectedVertices)) {
    for (const v of result.affectedVertices) persistentVertices[v] = 'negative_cycle';
  }
  if (Array.isArray(result.cycleVertices)) {
    const st = result.status === 'NEGATIVE_CYCLE' ? 'negative_cycle' : 'cycle';
    for (const v of result.cycleVertices) persistentVertices[v] = st;
  }
  if (Array.isArray(result.cycleEdgeIds)) {
    const st = result.status === 'NEGATIVE_CYCLE' ? 'negative_cycle' : 'cycle';
    for (const eid of result.cycleEdgeIds) persistentEdges[eid] = st;
  }
  if (Array.isArray(result.pathVertices)) {
    for (const v of result.pathVertices) persistentVertices[v] = 'selected';
  }
  if (Array.isArray(result.pathEdgeIds)) {
    for (const eid of result.pathEdgeIds) persistentEdges[eid] = 'selected';
  }
  if (Array.isArray(result.treeEdgeIds)) {
    for (const eid of result.treeEdgeIds) persistentEdges[eid] = 'selected';
    if (Array.isArray(result.treeVertices)) {
      for (const v of result.treeVertices) persistentVertices[v] = 'selected';
    }
  }

  const hasHighlight =
    Object.keys(persistentVertices).length > 0 || Object.keys(persistentEdges).length > 0;

  return {
    persistentVertices,
    persistentEdges,
    activeVertices: [],
    activeEdges: [],
    dimOthers: Boolean(hasHighlight && result.focusResult),
  };
}
