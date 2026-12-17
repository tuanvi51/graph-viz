import { JSONParser, TokenType } from '@streamparser/json';
import { LIMITS, SERVER_LIMITS } from '../limits.js';
import { sha256Hex } from '../hash.js';
import { formatWeightUnits, parseStrictInt, parseWeightUnits } from '../graph/fixedPoint.js';
import { assertArrayBufferBudget } from '../compactGraph.js';
import { canonicalizeGraph, serializeCanonicalGraph } from '../canonicalizer.js';

function mapWeightedToken(weighted, token) {
  if (!weighted) {
    return { ok: true, weightUnits: LIMITS.WEIGHT_SCALE, weightLabel: '1' };
  }
  const pw = parseWeightUnits(token);
  if (!pw.ok) return pw;
  return { ok: true, weightUnits: pw.weightUnits, weightLabel: pw.canonical };
}

function mapLabeledEdgesToCanonical(rawLabeledEdges, explicitVertices, { directed, weighted, maxVertices, maxEdges, maxArrayBufferBytes }) {
  const labelSet = new Set(explicitVertices || []);
  for (const e of rawLabeledEdges) {
    labelSet.add(e.uLabel);
    labelSet.add(e.vLabel);
  }

  const rawLabels = Array.from(labelSet);
  const allNonNegInts =
    rawLabels.length > 0 &&
    rawLabels.every((lbl) => /^(0|[1-9]\d*)$/.test(lbl) && Number.isSafeInteger(Number(lbl)));
  const labels = rawLabels.sort(
    allNonNegInts
      ? (a, b) => Number(a) - Number(b)
      : (a, b) => (a < b ? -1 : a > b ? 1 : 0)
  );
  const n = labels.length;
  if (n < 1 || n > maxVertices) {
    return {
      ok: false,
      error: {
        line: null,
        reason: `Số đỉnh n = ${n} nằm ngoài phạm vi [1, ${maxVertices}].`,
        suggestion: `Đảm bảo đồ thị có từ 1 đến ${maxVertices} đỉnh.`,
      },
    };
  }
  if (rawLabeledEdges.length > maxEdges) {
    return {
      ok: false,
      error: {
        line: null,
        reason: `Số cạnh m = ${rawLabeledEdges.length} vượt quá giới hạn ${maxEdges}.`,
        suggestion: `Giảm số cạnh xuống <= ${maxEdges}.`,
      },
    };
  }

  try {
    assertArrayBufferBudget(n, rawLabeledEdges.length, directed, maxArrayBufferBytes);
  } catch (err) {
    return {
      ok: false,
      error: {
        line: null,
        reason: err.message,
        suggestion: 'Giảm kích thước đồ thị để nằm trong ngân sách bộ nhớ.',
      },
    };
  }

  const labelToId = new Map();
  const labelMap = [null]; // 1-indexed
  for (let i = 0; i < n; i++) {
    const lbl = labels[i];
    labelToId.set(lbl, i + 1);
    labelMap.push(lbl);
  }

  const mappedEdges = rawLabeledEdges.map((e) => ({
    u: labelToId.get(e.uLabel),
    v: labelToId.get(e.vLabel),
    weightUnits: e.weightUnits,
  }));

  const canonical = canonicalizeGraph({
    n,
    directed,
    weighted,
    edges: mappedEdges,
  });

  const isIdentity1Based = labels.every((lbl, idx) => lbl === String(idx + 1));

  return {
    ok: true,
    canonicalGraph: canonical,
    hasCustomLabels: !isIdentity1Based,
    labelMap: isIdentity1Based ? null : labelMap,
  };
}

function normalizeJsonVertexLabel(value) {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  return null;
}

function stripLeadingBom(text) {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

/**
 * Parse luồng dòng (AsyncIterable hoặc chuỗi) cho TXT_EDGE_LIST / CSV / JSON.
 * Chặn dòng vượt quá MAX_LINE_LENGTH và kiểm tra ngân sách ArrayBuffer trước khi cấp phát.
 */
export async function parseGraphStream(lineIterable, options = {}) {
  const {
    inputFormat = 'TXT_EDGE_LIST',
    directed = false,
    weighted = false,
    zeroIndexed = false,
    maxVertices = SERVER_LIMITS.ALGORITHMS.bfs.maxVertices,
    maxEdges = SERVER_LIMITS.ALGORITHMS.bfs.maxEdges,
    maxLineLength = SERVER_LIMITS.MAX_LINE_LENGTH,
    maxArrayBufferBytes = SERVER_LIMITS.MAX_ARRAYBUFFER_BYTES,
  } = options;

  const isStringInput = typeof lineIterable === 'string';
  const effJsonChunks = isStringInput && inputFormat === 'JSON' ? true : Boolean(options.jsonChunks);
  const iterable = isStringInput
    ? (inputFormat === 'JSON' ? [lineIterable] : lineIterable.split(/\r?\n/))
    : lineIterable;

  if (inputFormat === 'JSON') {
    let effDirected = Boolean(directed);
    let effWeighted = Boolean(weighted);
    const rawLabeledEdges = [];
    const explicitVertices = new Set();
    let hasEdges = false;
    let lineNo = 1;
    let bytes = 0;
    const encoder = new TextEncoder();
    const parser = new JSONParser({
      paths: ['$.edges', '$.edges.*', '$.vertices.*', '$.directed', '$.weighted'],
      keepStack: false,
    });
    let previousToken;
    parser.onToken = ({ token }) => {
      if (previousToken === TokenType.COMMA &&
          (token === TokenType.RIGHT_BRACKET || token === TokenType.RIGHT_BRACE)) {
        throw new Error('JSON có dấu phẩy thừa');
      }
      previousToken = token;
    };
    parser.onValue = ({ key, parent, value, stack }) => {
      if (stack.length === 1) {
        if (key === 'edges') hasEdges = Array.isArray(value);
        if (key === 'directed') effDirected = Boolean(value);
        if (key === 'weighted') effWeighted = Boolean(value);
        return;
      }
      if (!Array.isArray(parent)) return;
      if (stack[1].key === 'vertices') {
        const label = normalizeJsonVertexLabel(value);
        if (label === null) throw new Error('Nhãn đỉnh trong JSON không hợp lệ');
        explicitVertices.add(label);
        if (explicitVertices.size > maxVertices) throw new Error('Quá nhiều đỉnh');
      } else {
        if (rawLabeledEdges.length >= maxEdges) throw new Error('Quá nhiều cạnh');
        if (!Array.isArray(value) && (!value || typeof value !== 'object')) {
          throw new Error('Cạnh JSON không hợp lệ');
        }
        const [u, v, weight] = Array.isArray(value) ? value :
          [value.u ?? value.source ?? value.from, value.v ?? value.target ?? value.to, value.w ?? value.weight];
        const uLabel = normalizeJsonVertexLabel(u);
        const vLabel = normalizeJsonVertexLabel(v);
        if (uLabel === null || vLabel === null) throw new Error('Nhãn đỉnh cạnh trong JSON không hợp lệ');
        rawLabeledEdges.push({ uLabel, vLabel, weightUnits: weight });
      }
      // Only normalized entries are needed after this member has been consumed.
      parent.length = 0;
    };
    try {
      let stripBom = true;
      for await (const part of iterable) {
        let rawPart = part;
        if (stripBom && rawPart.length > 0) {
          stripBom = false;
          rawPart = stripLeadingBom(rawPart);
        }
        const chunk = effJsonChunks ? rawPart : rawPart + '\n';
        bytes += encoder.encode(chunk).length;
        if (bytes > SERVER_LIMITS.MAX_UPLOAD_BYTES) throw new Error('File JSON vượt giới hạn dung lượng');
        for (const ch of chunk) {
          if (ch === '\n') lineNo++;
        }
        parser.write(chunk);
      }
      if (!parser.isEnded) parser.end();
      if (!hasEdges) throw new Error('JSON phải là object có mảng "edges"');
      // The weighted flag may follow the edge list.
      for (const edge of rawLabeledEdges) {
        const rawW = edge.weightUnits;
        if (rawW !== undefined && !((typeof rawW === 'number' && Number.isFinite(rawW)) || typeof rawW === 'string')) {
          throw new Error('Trọng số cạnh trong JSON không hợp lệ');
        }
        const weight = mapWeightedToken(effWeighted, rawW === undefined ? '' : String(rawW));
        if (!weight.ok) throw new Error(weight.reason);
        if (edge.uLabel === edge.vLabel && weight.weightUnits < 0) throw new Error('Không hỗ trợ cạnh khuyên âm.');
        edge.weightUnits = weight.weightUnits;
      }
    } catch (err) {
      return { ok: false, error: { line: lineNo, reason: err.message, suggestion: 'Kiểm tra dữ liệu JSON.' } };
    }

    const mapped = mapLabeledEdgesToCanonical(rawLabeledEdges, explicitVertices, {
      directed: effDirected,
      weighted: effWeighted,
      maxVertices,
      maxEdges,
      maxArrayBufferBytes,
    });
    if (!mapped.ok) return mapped;

    return {
      ok: true,
      inputFormat: 'JSON',
      canonicalGraph: mapped.canonicalGraph,
      canonicalText: serializeCanonicalText(mapped.canonicalGraph),
      graphHash: sha256Hex(serializeCanonicalGraph(mapped.canonicalGraph)),
      hasCustomLabels: mapped.hasCustomLabels,
      labelMap: mapped.labelMap,
    };
  }

  if (inputFormat === 'CSV') {
    let lineNo = 0;
    const rawLabeledEdges = [];
    for await (const rawLine of iterable) {
      lineNo += 1;
      const line = lineNo === 1 ? stripLeadingBom(rawLine) : rawLine;
      if (line.length > maxLineLength) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: `Dòng ${lineNo} dài ${line.length} ký tự, vượt giới hạn ${maxLineLength} ký tự.`,
            suggestion: 'Kiểm tra file có thiếu ký tự xuống dòng hoặc chứa dữ liệu lỗi.',
          },
        };
      }

      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;

      const cols = trimmed.split(',').map((c) => c.trim());
      // Bỏ qua dòng header phổ biến ở dòng đầu có dữ liệu
      if (
        rawLabeledEdges.length === 0 &&
        cols.length >= 2 &&
        /^(u|from|source|src)$/i.test(cols[0]) &&
        /^(v|to|target|dst)$/i.test(cols[1])
      ) {
        continue;
      }

      const expectedCols = weighted ? 3 : 2;
      if (cols.length !== expectedCols) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: weighted
              ? `CSV có trọng số cần 3 cột "u,v,w" ở dòng ${lineNo}.`
              : `CSV không trọng số cần 2 cột "u,v" ở dòng ${lineNo}.`,
            suggestion: weighted ? 'Ví dụ: HN,DN,120' : 'Ví dụ: 1,2',
          },
        };
      }
      if (!cols[0] || !cols[1]) {
        return {
          ok: false,
          error: { line: lineNo, reason: `Thiếu tên đỉnh ở dòng ${lineNo}`, suggestion: 'Điền đủ 2 đỉnh.' },
        };
      }

      const wRes = mapWeightedToken(weighted, cols[2]);
      if (!wRes.ok) {
        return { ok: false, error: { line: lineNo, reason: wRes.reason, suggestion: wRes.suggestion } };
      }
      if (cols[0] === cols[1] && wRes.weightUnits < 0) {
        return { ok: false, error: { line: lineNo, reason: 'Không hỗ trợ cạnh khuyên âm.', suggestion: 'Xóa cạnh khuyên âm.' } };
      }

      rawLabeledEdges.push({
        uLabel: cols[0],
        vLabel: cols[1],
        weightUnits: wRes.weightUnits,
      });

      if (rawLabeledEdges.length > maxEdges) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: `Số cạnh vượt giới hạn tối đa (${maxEdges}).`,
            suggestion: `Giảm số cạnh xuống <= ${maxEdges}.`,
          },
        };
      }
    }

    if (rawLabeledEdges.length === 0) {
      return {
        ok: false,
        error: { line: 1, reason: 'File CSV không có cạnh hợp lệ nào.', suggestion: 'Thêm các dòng u,v[,w].' },
      };
    }

    const mapped = mapLabeledEdgesToCanonical(rawLabeledEdges, null, {
      directed: Boolean(directed),
      weighted: Boolean(weighted),
      maxVertices,
      maxEdges,
      maxArrayBufferBytes,
    });
    if (!mapped.ok) return mapped;

    return {
      ok: true,
      inputFormat: 'CSV',
      canonicalGraph: mapped.canonicalGraph,
      canonicalText: serializeCanonicalText(mapped.canonicalGraph),
      graphHash: sha256Hex(serializeCanonicalGraph(mapped.canonicalGraph)),
      hasCustomLabels: mapped.hasCustomLabels,
      labelMap: mapped.labelMap,
    };
  }

  // TXT_EDGE_LIST streaming parser
  let lineNo = 0;
  let headerParsed = false;
  let n = 0;
  let m = 0;
  let edgesRead = 0;
  const rawEdges = [];

  for await (const rawLine of iterable) {
    lineNo += 1;
    const line = lineNo === 1 ? stripLeadingBom(rawLine) : rawLine;
    if (line.length > maxLineLength) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Dòng ${lineNo} dài ${line.length} ký tự, vượt giới hạn ${maxLineLength} ký tự.`,
          suggestion: 'Đảm bảo mỗi dòng chỉ chứa một cặp đỉnh/cạnh và có ký tự xuống dòng.',
        },
      };
    }

    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const tokens = trimmed.split(/\s+/);
    if (!headerParsed) {
      if (tokens.length !== 2) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: `Dòng đầu phải gồm đúng 2 số nguyên "n m", nhưng nhận được ${tokens.length}.`,
            suggestion: 'Sửa dòng đầu theo định dạng "n m", ví dụ: 5 6.',
          },
        };
      }
      const pn = parseStrictInt(tokens[0]);
      if (!pn.ok || pn.value < 1 || pn.value > maxVertices) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: `Số đỉnh n không hợp lệ hoặc ngoài phạm vi [1, ${maxVertices}].`,
            suggestion: `Đặt n trong khoảng 1..${maxVertices}.`,
          },
        };
      }
      const pm = parseStrictInt(tokens[1]);
      if (!pm.ok || pm.value < 0 || pm.value > maxEdges) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: `Số cạnh m không hợp lệ hoặc ngoài phạm vi [0, ${maxEdges}].`,
            suggestion: `Đặt m trong khoảng 0..${maxEdges}.`,
          },
        };
      }
      n = pn.value;
      m = pm.value;

      // Kiểm tra ngân sách ArrayBuffer NGAY SAU KHI đọc header trước khi cấp phát mảng
      try {
        assertArrayBufferBudget(n, m, Boolean(directed), maxArrayBufferBytes);
      } catch (err) {
        return {
          ok: false,
          error: {
            line: lineNo,
            reason: err.message,
            suggestion: 'Giảm n hoặc m để phù hợp ngân sách bộ nhớ.',
          },
        };
      }

      headerParsed = true;
      continue;
    }

    edgesRead += 1;
    if (edgesRead > m) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Khai báo m = ${m} cạnh nhưng file có nhiều hơn ${m} dòng cạnh.`,
          suggestion: `Sửa giá trị m ở dòng đầu cho khớp với số cạnh thực tế.`,
        },
      };
    }

    const expectedFields = weighted ? 3 : 2;
    if (tokens.length !== expectedFields) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: weighted
            ? `Đồ thị có trọng số yêu cầu 3 trường "u v w" mỗi dòng, nhận được ${tokens.length}.`
            : `Đồ thị không trọng số yêu cầu 2 trường "u v" mỗi dòng, nhận được ${tokens.length}.`,
          suggestion: weighted ? 'Mẫu: 1 2 5' : 'Mẫu: 1 2',
        },
      };
    }

    const pu = parseStrictInt(tokens[0]);
    const pv = parseStrictInt(tokens[1]);
    const minV = zeroIndexed ? 0 : 1;
    const maxV = zeroIndexed ? n - 1 : n;

    if (!pu.ok || pu.value < minV || pu.value > maxV || !pv.ok || pv.value < minV || pv.value > maxV) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Đỉnh không hợp lệ ở dòng ${lineNo} (cần số nguyên trong ${minV}..${maxV}).`,
          suggestion: `Sửa chỉ số đỉnh về khoảng ${minV}..${maxV}.`,
        },
      };
    }

    const wRes = mapWeightedToken(weighted, tokens[2]);
    if (!wRes.ok) {
      return { ok: false, error: { line: lineNo, reason: wRes.reason, suggestion: wRes.suggestion } };
    }
    if (pu.value === pv.value && wRes.weightUnits < 0) {
      return { ok: false, error: { line: lineNo, reason: 'Không hỗ trợ cạnh khuyên âm.', suggestion: 'Xóa cạnh khuyên âm.' } };
    }

    rawEdges.push({
      u: zeroIndexed ? pu.value + 1 : pu.value,
      v: zeroIndexed ? pv.value + 1 : pv.value,
      weightUnits: wRes.weightUnits,
    });
  }

  if (!headerParsed) {
    return {
      ok: false,
      error: { line: 1, reason: 'Dữ liệu đầu vào trống.', suggestion: 'Dòng đầu nhập "n m".' },
    };
  }
  if (edgesRead !== m) {
    return {
      ok: false,
      error: {
        line: lineNo || 1,
        reason: `Khai báo m = ${m} cạnh nhưng thực tế có ${edgesRead} dòng cạnh.`,
        suggestion: `Điều chỉnh m = ${edgesRead} hoặc bổ sung dòng cạnh.`,
      },
    };
  }

  const canonical = canonicalizeGraph({
    n,
    directed: Boolean(directed),
    weighted: Boolean(weighted),
    edges: rawEdges,
  });

  const labelMap = zeroIndexed
    ? [null, ...Array.from({ length: n }, (_, i) => String(i))]
    : null;

  return {
    ok: true,
    inputFormat: 'TXT_EDGE_LIST',
    canonicalGraph: canonical,
    canonicalText: serializeCanonicalText(canonical),
    graphHash: sha256Hex(serializeCanonicalGraph(canonical)),
    hasCustomLabels: Boolean(zeroIndexed),
    labelMap,
  };
}

export function serializeCanonicalText(canonical) {
  const lines = [`${canonical.n} ${canonical.edges.length}`];
  for (const edge of canonical.edges) {
    lines.push(canonical.weighted ? `${edge.u} ${edge.v} ${edge.weightLabel}` : `${edge.u} ${edge.v}`);
  }
  return lines.join('\n');
}

function mapVertex(v, labelMap) {
  if (!labelMap) return v;
  return labelMap[v] ?? v;
}

function parseStableEdgeToken(edgeKey) {
  const directed = edgeKey.includes('>');
  const [pair, wPart] = edgeKey.split(':');
  const [uStr, vStr] = pair.split(directed ? '>' : '-');
  return {
    u: Number(uStr),
    v: Number(vStr),
    weightLabel: wPart !== undefined ? formatWeightUnits(Number(wPart)) : '1',
  };
}

/**
 * Khôi phục nhãn đỉnh gốc (nếu Job có labelMap) để xuất JSON / TXT / CSV nhất quán.
 */
export function applyLabelMapToArtifact(artifact, labelMap) {
  if (!labelMap || !artifact?.result) return artifact;
  const r = artifact.result;
  const mapArr = (arr) => (Array.isArray(arr) ? arr.map((v) => mapVertex(v, labelMap)) : arr);
  const mapEdgeIds = (ids) =>
    Array.isArray(ids)
      ? ids.map((id) => {
          const { u, v, weightLabel } = parseStableEdgeToken(id);
          const uL = mapVertex(u, labelMap);
          const vL = mapVertex(v, labelMap);
          return `${uL}->${vL} (${weightLabel})`;
        })
      : ids;

  return {
    ...artifact,
    labelsApplied: true,
    result: {
      ...r,
      ...(r.pathVertices ? { pathVerticesLabeled: mapArr(r.pathVertices) } : {}),
      ...(r.cycleVertices ? { cycleVerticesLabeled: mapArr(r.cycleVertices) } : {}),
      ...(r.order ? { orderLabeled: mapArr(r.order) } : {}),
      ...(r.visitedVertices ? { visitedVerticesLabeled: mapArr(r.visitedVertices) } : {}),
      ...(r.treeVertices ? { treeVerticesLabeled: mapArr(r.treeVertices) } : {}),
      ...(r.pathEdgeIds ? { pathEdgesLabeled: mapEdgeIds(r.pathEdgeIds) } : {}),
      ...(r.treeEdgeIds ? { treeEdgesLabeled: mapEdgeIds(r.treeEdgeIds) } : {}),
      ...(r.cycleEdgeIds ? { cycleEdgesLabeled: mapEdgeIds(r.cycleEdgeIds) } : {}),
    },
  };
}

export function getArtifactFormatMeta(format = 'json') {
  if (format === 'csv') {
    return { contentType: 'text/csv; charset=utf-8', extension: 'csv' };
  }
  if (format === 'txt') {
    return { contentType: 'text/plain; charset=utf-8', extension: 'txt' };
  }
  return { contentType: 'application/json; charset=utf-8', extension: 'json' };
}

/**
 * Generator xuất từng phần kết quả theo định dạng json/csv/txt để có thể stream trực tiếp ra HTTP response
 * mà không cần ghép toàn bộ mảng dòng thành một chuỗi khổng lồ trong RAM.
 */
export function* streamFormattedArtifactChunks(artifact, format = 'json', labelMap = null) {
  const labeled = applyLabelMapToArtifact(artifact, labelMap);
  const r = labeled.result || {};
  const omitCycle = r.status === 'UNREACHABLE';
  const csvCell = (val) => `"${String(val).replaceAll('"', '""')}"`;

  if (format === 'json') {
    yield JSON.stringify(labeled, null, 2);
    return;
  }

  if (format === 'csv') {
    yield 'type,u,v,weight';
    const edgeList = r.pathEdgeIds || r.treeEdgeIds || (omitCycle ? null : r.cycleEdgeIds);
    if (Array.isArray(edgeList) && edgeList.length > 0) {
      for (const eid of edgeList) {
        const { u, v, weightLabel } = parseStableEdgeToken(eid);
        yield `\nedge,${csvCell(mapVertex(u, labelMap))},${csvCell(mapVertex(v, labelMap))},${weightLabel}`;
      }
    } else if (Array.isArray(r.order || r.visitedVertices)) {
      const verts = r.order || r.visitedVertices;
      for (let i = 0; i < verts.length; i++) {
        yield `\nvisit,${i + 1},${csvCell(mapVertex(verts[i], labelMap))},`;
      }
    } else {
      yield `\nsummary,,,${r.status || ''}`;
    }
    return;
  }

  // TXT readable format
  yield `# Graph Algorithm Result\n`;
  yield `# Algorithm: ${labeled.resolvedAlgorithmId} (requested: ${labeled.requestedAlgorithmId})\n`;
  yield `# Status: ${r.status || 'UNKNOWN'}\n`;
  yield `# GraphHash: ${labeled.graphHash}\n`;
  yield `# ComputeTimeMs: ${labeled.computeTimeMs}`;
  if (r.totalWeightLabel !== undefined) yield `\n# TotalWeight: ${r.totalWeightLabel}`;
  if (r.hops !== undefined) yield `\n# Hops: ${r.hops}`;

  const path = r.pathVerticesLabeled || r.pathVertices || (omitCycle ? null : (r.cycleVerticesLabeled || r.cycleVertices));
  if (Array.isArray(path) && path.length > 0) {
    yield `\nPATH: ${path.join(' -> ')}`;
  }

  const edgeList = r.pathEdgeIds || r.treeEdgeIds || (omitCycle ? null : r.cycleEdgeIds);
  if (Array.isArray(edgeList) && edgeList.length > 0) {
    yield `\nEDGES (${edgeList.length}):`;
    for (const eid of edgeList) {
      const { u, v, weightLabel } = parseStableEdgeToken(eid);
      yield `\n${mapVertex(u, labelMap)} ${mapVertex(v, labelMap)} ${weightLabel}`;
    }
  } else if (Array.isArray(r.order || r.visitedVertices)) {
    const verts = r.order || r.visitedVertices;
    yield `\nVERTICES (${verts.length}):`;
    for (let i = 0; i < verts.length; i++) {
      yield ` ${mapVertex(verts[i], labelMap)}`;
    }
  }
}

export function formatArtifactOutput(artifact, format = 'json', labelMap = null) {
  const meta = getArtifactFormatMeta(format);
  let content = '';
  for (const chunk of streamFormattedArtifactChunks(artifact, format, labelMap)) {
    content += chunk;
  }
  return {
    contentType: meta.contentType,
    extension: meta.extension,
    content,
  };
}

/**
 * Trích xuất đồ thị con kết quả (tối đa maxVertices đỉnh) để vẽ preview trên SVG cho đồ thị lớn.
 */
export function extractPreviewSubgraph(
  result,
  canonicalGraph,
  labelMap = null,
  maxVertices = SERVER_LIMITS.PREVIEW_MAX_VERTICES
) {
  if (!result || !canonicalGraph || canonicalGraph.n <= maxVertices) {
    return null;
  }

  const omitCycle = result.status === 'UNREACHABLE';
  const edgeKeys =
    result.pathEdgeIds || result.treeEdgeIds || (omitCycle ? null : result.cycleEdgeIds) || [];
  const rawVerts =
    result.pathVertices ||
    (omitCycle ? null : result.cycleVertices) ||
    result.treeVertices ||
    result.order ||
    result.visitedVertices ||
    [];

  const vertexSet = new Set();
  for (const v of rawVerts) {
    if (vertexSet.size >= maxVertices) break;
    vertexSet.add(v);
  }

  const parsedEdges = [];
  for (const ek of edgeKeys) {
    const parsed = parseStableEdgeToken(ek);
    const needed =
      (vertexSet.has(parsed.u) ? 0 : 1) +
      (parsed.v !== parsed.u && !vertexSet.has(parsed.v) ? 1 : 0);
    if (vertexSet.size + needed <= maxVertices) {
      vertexSet.add(parsed.u);
      vertexSet.add(parsed.v);
      parsedEdges.push(parsed);
    }
  }

  if (vertexSet.size === 0 || vertexSet.size > maxVertices) {
    return null;
  }

  const sortedOrigVerts = Array.from(vertexSet).sort((a, b) => a - b);
  const remap = new Map();
  const displayLabels = {};
  for (let i = 0; i < sortedOrigVerts.length; i++) {
    const orig = sortedOrigVerts[i];
    const localId = i + 1;
    remap.set(orig, localId);
    displayLabels[localId] = String(labelMap?.[orig] ?? orig);
  }

  const lines = [`${sortedOrigVerts.length} ${parsedEdges.length}`];
  for (const e of parsedEdges) {
    const lu = remap.get(e.u);
    const lv = remap.get(e.v);
    lines.push(canonicalGraph.weighted ? `${lu} ${lv} ${e.weightLabel}` : `${lu} ${lv}`);
  }

  return {
    n: sortedOrigVerts.length,
    edgeCount: parsedEdges.length,
    directed: canonicalGraph.directed,
    weighted: canonicalGraph.weighted,
    displayLabels,
    rawInput: lines.join('\n'),
  };
}
