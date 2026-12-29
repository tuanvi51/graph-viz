import { LIMITS } from '../limits.js';
import { formatWeightUnits, parseStrictInt, parseWeightUnits } from './fixedPoint.js';

let edgeSequence = 0;

export function normalizeVertexLabel(value, preserveCase = false) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return (preserveCase ? trimmed : trimmed.toLowerCase()) || null;
  }
  return null;
}

/**
 * Tạo ID cạnh duy nhất độc lập với số dòng và trọng số.
 * @returns {string}
 */
export function createEdgeId() {
  edgeSequence += 1;
  return `e_${edgeSequence}`;
}

/**
 * Tạo khóa chuẩn tắc để đối chiếu loại trùng và tái sử dụng ID trong cùng tài liệu.
 * @param {boolean} directed
 * @param {boolean} weighted
 * @param {number} u
 * @param {number} v
 * @param {number} weightUnits
 * @returns {string}
 */
export function buildCanonicalEdgeKey(directed, weighted, u, v, weightUnits) {
  const pair = directed
    ? `${u}>${v}`
    : `${Math.min(u, v)}-${Math.max(u, v)}`;
  return weighted ? `${pair}:${weightUnits}` : pair;
}

/**
 * Chuẩn hóa danh sách cạnh (loại trùng một lần, giữ lần đầu, sinh báo cáo loại trùng)
 * và tái sử dụng ID nếu khớp khóa chuẩn tắc với đồ thị trước đó trong cùng phiên.
 * @param {{
 *   n: number,
 *   directed: boolean,
 *   weighted: boolean,
 *   rawEdges: Array<{ id?: string, u: number, v: number, weightUnits: number, weightLabel?: string, sourceLine?: number }>,
 *   prevGraph?: object | null,
 *   graphRevision?: number,
 *   inputRevision?: number,
 *   rawInput?: string
 * }} input
 */
export function normalizeGraphData(input) {
  const {
    n,
    directed,
    weighted,
    rawEdges,
    prevGraph = null,
    graphRevision = 1,
    inputRevision = 1,
    rawInput = '',
  } = input;

  const canReuseIds =
    prevGraph &&
    prevGraph.directed === directed &&
    prevGraph.weighted === weighted &&
    Array.isArray(prevGraph.edges);

  const reusableIds = new Map();
  if (canReuseIds) {
    for (const oldEdge of prevGraph.edges) {
      const key = buildCanonicalEdgeKey(directed, weighted, oldEdge.u, oldEdge.v, oldEdge.weightUnits);
      reusableIds.set(key, oldEdge.id);
    }
  }

  const seenKeys = new Set();
  const edges = [];
  const dropped = [];
  const removedLoopLines = [];
  const usedIds = new Set();

  for (const item of rawEdges) {
    if (item.u === item.v) { removedLoopLines.push(item.sourceLine); continue; }
    const weightUnits = weighted ? item.weightUnits : LIMITS.WEIGHT_SCALE;
    const weightLabel = weighted ? (item.weightLabel ?? formatWeightUnits(weightUnits)) : '1';
    const key = buildCanonicalEdgeKey(directed, weighted, item.u, item.v, weightUnits);

    if (seenKeys.has(key)) {
      dropped.push({
        sourceLine: item.sourceLine ?? null,
        u: item.u,
        v: item.v,
        weightLabel,
      });
      continue;
    }
    seenKeys.add(key);

    let id = item.id;
    if (!id && reusableIds.has(key)) {
      id = reusableIds.get(key);
    }
    if (!id || usedIds.has(id)) {
      id = createEdgeId();
    }
    usedIds.add(id);

    const edge = {
      id,
      u: item.u,
      v: item.v,
      weightUnits,
      weightLabel,
    };
    if (item.sourceLine !== undefined && item.sourceLine !== null) {
      edge.sourceLine = item.sourceLine;
    }
    edges.push(edge);
  }

  const normalizationReport = {
    inputEdgeCount: rawEdges.length,
    keptEdgeCount: edges.length,
    droppedCount: dropped.length,
    droppedLines: dropped.map((d) => d.sourceLine).filter((x) => x !== null),
    dropped,
    removedLoopCount: removedLoopLines.length,
    removedLoopLines,
  };

  const graph = {
    n,
    directed: Boolean(directed),
    weighted: Boolean(weighted),
    weightScale: LIMITS.WEIGHT_SCALE,
    edges,
    graphRevision,
    inputRevision,
    rawInput,
    normalizationReport,
  };

  graph.adj = buildAdjacency(graph);
  return graph;
}

/**
 * Dựng danh sách kề ổn định (có edgeId) cho đồ thị đã chuẩn hóa.
 * Đỉnh đánh số 1..n.
 * @param {{ n: number, directed: boolean, edges: Array }} graph
 */
export function buildAdjacency(graph) {
  const adj = Array.from({ length: graph.n + 1 }, () => []);
  for (const edge of graph.edges) {
    adj[edge.u].push({
      edgeId: edge.id,
      from: edge.u,
      to: edge.v,
      weightUnits: edge.weightUnits,
      weightLabel: edge.weightLabel,
      isSelfLoop: edge.u === edge.v,
    });
    if (!graph.directed && edge.u !== edge.v) {
      adj[edge.v].push({
        edgeId: edge.id,
        from: edge.v,
        to: edge.u,
        weightUnits: edge.weightUnits,
        weightLabel: edge.weightLabel,
        isSelfLoop: false,
      });
    }
  }
  return adj;
}

/**
 * Parse văn bản đầu vào (n m và danh sách cạnh), kiểm tra chặt từng dòng và chuẩn hóa đồ thị.
 * Bỏ qua dòng trống và dòng chú thích bắt đầu bằng #.
 * @param {string} rawText
 * @param {{ directed: boolean, weighted: boolean, prevGraph?: object | null, graphRevision?: number, inputRevision?: number, maxVertices?: number, maxEdges?: number }} options
 * @returns {{ ok: boolean, graph?: object, error?: { line: number | null, reason: string, suggestion: string } }}
 */
export function parseGraphInput(rawText, options) {
  const {
    directed = false,
    weighted = false,
    prevGraph = null,
    graphRevision = (prevGraph?.graphRevision ?? 0) + 1,
    inputRevision = (prevGraph?.inputRevision ?? 0) + 1,
    maxVertices = LIMITS.MAX_VERTICES,
    maxEdges = LIMITS.MAX_EDGES,
  } = options || {};

  const text = typeof rawText === 'string' ? rawText : '';
  const rawLines = text.split(/\r?\n/);

  const meaningfulLines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }
    meaningfulLines.push({
      sourceLine: i + 1,
      text: trimmed,
    });
  }

  if (meaningfulLines.length === 0) {
    return {
      ok: false,
      error: {
        line: 1,
        reason: 'Dữ liệu đầu vào trống.',
        suggestion: 'Dòng đầu nhập "n m" (ví dụ: 4 4), các dòng tiếp theo nhập danh sách cạnh.',
      },
    };
  }

  // Kiểm tra dòng đầu n m
  const header = meaningfulLines[0];
  const headerTokens = header.text.split(/\s+/);
  if (headerTokens.length !== 2) {
    return {
      ok: false,
      error: {
        line: header.sourceLine,
        reason: `Dòng đầu phải gồm đúng 2 số nguyên "n m", nhưng nhận được ${headerTokens.length} giá trị.`,
        suggestion: 'Sửa dòng đầu theo định dạng "n m", ví dụ: 5 6.',
      },
    };
  }

  const parsedN = parseStrictInt(headerTokens[0]);
  if (!parsedN.ok) {
    return {
      ok: false,
      error: {
        line: header.sourceLine,
        reason: `Số đỉnh n không hợp lệ: ${parsedN.reason}`,
        suggestion: `Nhập số nguyên n trong khoảng 1..${maxVertices}.`,
      },
    };
  }
  const n = parsedN.value;
  if (n < 1 || n > maxVertices) {
    return {
      ok: false,
      error: {
        line: header.sourceLine,
        reason: `Số đỉnh n = ${n} nằm ngoài phạm vi [1, ${maxVertices}].`,
        suggestion: `Đặt n trong khoảng từ 1 đến ${maxVertices}.`,
      },
    };
  }

  const parsedM = parseStrictInt(headerTokens[1]);
  if (!parsedM.ok) {
    return {
      ok: false,
      error: {
        line: header.sourceLine,
        reason: `Số cạnh m không hợp lệ: ${parsedM.reason}`,
        suggestion: `Nhập số nguyên m trong khoảng 0..${maxEdges}.`,
      },
    };
  }
  const m = parsedM.value;
  if (m < 0 || m > maxEdges) {
    return {
      ok: false,
      error: {
        line: header.sourceLine,
        reason: `Số cạnh m = ${m} nằm ngoài phạm vi [0, ${maxEdges}].`,
        suggestion: `Đặt m trong khoảng từ 0 đến ${maxEdges}.`,
      },
    };
  }

  const edgeLines = meaningfulLines.slice(1);
  if (edgeLines.length !== m) {
    const lastLine = edgeLines.length > 0 ? edgeLines[edgeLines.length - 1].sourceLine : header.sourceLine;
    return {
      ok: false,
      error: {
        line: edgeLines.length > m ? edgeLines[m].sourceLine : lastLine,
        reason: `Khai báo m = ${m} cạnh nhưng thực tế có ${edgeLines.length} dòng cạnh.`,
        suggestion: `Điều chỉnh giá trị m ở dòng ${header.sourceLine} thành ${edgeLines.length} hoặc bổ sung/bớt dòng cạnh cho khớp.`,
      },
    };
  }

  const expectedFields = weighted ? 3 : 2;
  const rawEdges = [];

  for (const item of edgeLines) {
    const tokens = item.text.split(/\s+/);
    if (tokens.length !== expectedFields) {
      return {
        ok: false,
        error: {
          line: item.sourceLine,
          reason: weighted
            ? `Đồ thị có trọng số yêu cầu 3 trường "u v w" mỗi dòng, nhưng nhận được ${tokens.length}.`
            : `Đồ thị không trọng số yêu cầu 2 trường "u v" mỗi dòng, nhưng nhận được ${tokens.length}.`,
          suggestion: weighted
            ? 'Nhập theo mẫu: "1 2 5" (đỉnh nguồn, đỉnh đích, trọng số).'
            : 'Nhập theo mẫu: "1 2" (bỏ cột trọng số hoặc bật chế độ Có trọng số).',
        },
      };
    }

    const pu = parseStrictInt(tokens[0]);
    if (!pu.ok || pu.value < 1 || pu.value > n) {
      return {
        ok: false,
        error: {
          line: item.sourceLine,
          reason: `Đỉnh thứ nhất "${tokens[0]}" không hợp lệ (cần số nguyên trong 1..${n}).`,
          suggestion: `Sửa chỉ số đỉnh về khoảng từ 1 đến ${n}.`,
        },
      };
    }

    const pv = parseStrictInt(tokens[1]);
    if (!pv.ok || pv.value < 1 || pv.value > n) {
      return {
        ok: false,
        error: {
          line: item.sourceLine,
          reason: `Đỉnh thứ hai "${tokens[1]}" không hợp lệ (cần số nguyên trong 1..${n}).`,
          suggestion: `Sửa chỉ số đỉnh về khoảng từ 1 đến ${n}.`,
        },
      };
    }

    let weightUnits = LIMITS.WEIGHT_SCALE;
    let weightLabel = '1';
    if (weighted) {
      const pw = parseWeightUnits(tokens[2]);
      if (!pw.ok) {
        return {
          ok: false,
          error: {
            line: item.sourceLine,
            reason: pw.reason,
            suggestion: pw.suggestion,
          },
        };
      }
      weightUnits = pw.weightUnits;
      weightLabel = pw.canonical;
    }

    if (pu.value === pv.value && weightUnits < 0) return { ok: false, error: {
      line: item.sourceLine, reason: 'Web không hỗ trợ cạnh khuyên âm.',
      suggestion: 'Hãy xóa hoặc sửa cạnh khuyên âm này.',
    } };
    rawEdges.push({
      u: pu.value,
      v: pv.value,
      weightUnits,
      weightLabel,
      sourceLine: item.sourceLine,
    });
  }

  const graph = normalizeGraphData({
    n,
    directed,
    weighted,
    rawEdges,
    prevGraph,
    graphRevision,
    inputRevision,
    rawInput: text,
  });

  return { ok: true, graph };
}
