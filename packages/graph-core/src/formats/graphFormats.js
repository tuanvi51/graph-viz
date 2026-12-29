import { JSONParser, TokenType } from '@streamparser/json';
import { LIMITS, SERVER_LIMITS } from '../limits.js';
import { sha256Hex } from '../hash.js';
import { formatWeightUnits, parseStrictInt, parseWeightUnits } from '../graph/fixedPoint.js';
import { normalizeVertexLabel } from '../graph/graphParser.js';
import { assertArrayBufferBudget } from '../compactGraph.js';
import { canonicalizeGraph, serializeCanonicalGraph } from '../canonicalizer.js';

function mapWeightedToken(weighted, token, flexibleWeights = false) {
  const hasToken = token !== undefined && token !== null && String(token).trim() !== '';
  if (!weighted) {
    if (hasToken && flexibleWeights) {
      const pw = parseWeightUnits(String(token));
      if (!pw.ok) return pw;
    }
    return { ok: true, weightUnits: LIMITS.WEIGHT_SCALE, weightLabel: '1' };
  }
  if (!hasToken && flexibleWeights) {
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
    flexibleWeights = false,
    preferExplicitFlags = false,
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
    let sawRootArrayItem = false;
    let lineNo = 1;
    let bytes = 0;
    const encoder = new TextEncoder();
    const parser = new JSONParser({
      paths: ['$.*', '$.edges.*', '$.vertices.*', '$.nodes.*'],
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
    const pushRawJsonEdge = (value) => {
      if (rawLabeledEdges.length >= maxEdges) throw new Error('Quá nhiều cạnh');
      if (!Array.isArray(value) && (!value || typeof value !== 'object')) {
        throw new Error('Cạnh JSON không hợp lệ');
      }
      const [u, v, weight] = Array.isArray(value)
        ? value
        : [value.u ?? value.source ?? value.from, value.v ?? value.target ?? value.to, value.w ?? value.weight];
      const uLabel = normalizeVertexLabel(u);
      const vLabel = normalizeVertexLabel(v);
      if (uLabel === null || vLabel === null) throw new Error('Nhãn đỉnh cạnh trong JSON không hợp lệ');
      rawLabeledEdges.push({ uLabel, vLabel, weightUnits: weight });
    };
    parser.onValue = ({ key, parent, value, stack }) => {
      if (stack.length === 1) {
        if (Array.isArray(parent)) {
          sawRootArrayItem = true;
          hasEdges = true;
          pushRawJsonEdge(value);
          parent.length = 0;
          return;
        }
        if (key === 'edges') hasEdges = Array.isArray(value);
        if (!preferExplicitFlags && key === 'directed' && typeof value === 'boolean') {
          effDirected = value;
        }
        if (!preferExplicitFlags && key === 'weighted' && typeof value === 'boolean') {
          effWeighted = value;
        }
        return;
      }
      if (!Array.isArray(parent)) return;
      if (stack[1].key === 'vertices' || stack[1].key === 'nodes') {
        const label = normalizeVertexLabel(value);
        if (label === null) throw new Error('Nhãn đỉnh trong JSON không hợp lệ');
        explicitVertices.add(label);
        if (explicitVertices.size > maxVertices) throw new Error('Quá nhiều đỉnh');
      } else {
        pushRawJsonEdge(value);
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
      if (!hasEdges && !sawRootArrayItem) throw new Error('JSON phải là mảng cạnh hoặc object có mảng "edges"');
      // The weighted flag may follow the edge list.
      for (const edge of rawLabeledEdges) {
        const rawW = edge.weightUnits;
        if (
          rawW !== undefined &&
          rawW !== null &&
          !((typeof rawW === 'number' && Number.isFinite(rawW)) || typeof rawW === 'string')
        ) {
          throw new Error('Trọng số cạnh trong JSON không hợp lệ');
        }
        const weight = mapWeightedToken(
          effWeighted,
          rawW === undefined || rawW === null ? '' : String(rawW),
          flexibleWeights
        );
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
      const validColCount = flexibleWeights
        ? cols.length === 2 || cols.length === 3
        : cols.length === expectedCols;
      if (!validColCount) {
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
      const uLabel = normalizeVertexLabel(cols[0]);
      const vLabel = normalizeVertexLabel(cols[1]);
      if (!uLabel || !vLabel) {
        return {
          ok: false,
          error: { line: lineNo, reason: `Thiếu tên đỉnh ở dòng ${lineNo}`, suggestion: 'Điền đủ 2 đỉnh.' },
        };
      }

      const wRes = mapWeightedToken(weighted, cols[2], flexibleWeights);
      if (!wRes.ok) {
        return { ok: false, error: { line: lineNo, reason: wRes.reason, suggestion: wRes.suggestion } };
      }
      if (uLabel === vLabel && wRes.weightUnits < 0) {
        return { ok: false, error: { line: lineNo, reason: 'Không hỗ trợ cạnh khuyên âm.', suggestion: 'Xóa cạnh khuyên âm.' } };
      }

      rawLabeledEdges.push({
        uLabel,
        vLabel,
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

  // TXT_EDGE_LIST streaming parser (supports both "n m" header and headerless/labeled edge lists)
  let lineNo = 0;
  const meaningfulLines = [];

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
    if (meaningfulLines.length === 0 && tokens.length === 2) {
      const pn = parseStrictInt(tokens[0]);
      const pm = parseStrictInt(tokens[1]);
      if (pn.ok && pm.ok) {
        if (pn.value > maxVertices || pm.value > maxEdges) {
          return {
            ok: false,
            error: {
              line: lineNo,
              reason: `Số đỉnh hoặc số cạnh khai báo ở dòng ${lineNo} vượt quá giới hạn cho phép.`,
              suggestion: `Đặt n <= ${maxVertices} và m <= ${maxEdges}.`,
            },
          };
        }
        if (pn.value >= 1 && pm.value >= 0) {
          try {
            assertArrayBufferBudget(pn.value, pm.value, Boolean(directed), maxArrayBufferBytes);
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
        }
      }
    }

    meaningfulLines.push({ lineNo, tokens });
    if (meaningfulLines.length > maxEdges + 1) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Số dòng cạnh vượt quá giới hạn tối đa (${maxEdges}).`,
          suggestion: `Giảm số cạnh xuống <= ${maxEdges}.`,
        },
      };
    }
  }

  if (meaningfulLines.length === 0) {
    return {
      ok: false,
      error: { line: 1, reason: 'Dữ liệu đầu vào trống.', suggestion: 'Nhập danh sách cạnh hoặc dòng đầu "n m".' },
    };
  }

  const first = meaningfulLines[0];
  const rest = meaningfulLines.slice(1);
  const expectedFields = weighted ? 3 : 2;
  let isHeaderMode = false;
  let headerN = 0;

  if (first.tokens.length === 2) {
    const pn = parseStrictInt(first.tokens[0]);
    const pm = parseStrictInt(first.tokens[1]);
    if (
      pn.ok &&
      pm.ok &&
      pn.value >= 1 &&
      pn.value <= maxVertices &&
      pm.value >= 0 &&
      pm.value <= maxEdges &&
      rest.length === pm.value
    ) {
      const minV = zeroIndexed ? 0 : 1;
      const maxV = zeroIndexed ? pn.value - 1 : pn.value;
      isHeaderMode = rest.every((item) => {
        const okLen = flexibleWeights
          ? item.tokens.length === 2 || item.tokens.length === 3
          : item.tokens.length === expectedFields;
        if (!okLen) return false;
        const pu = parseStrictInt(item.tokens[0]);
        const pv = parseStrictInt(item.tokens[1]);
        return (
          pu.ok &&
          pv.ok &&
          pu.value >= minV &&
          pu.value <= maxV &&
          pv.value >= minV &&
          pv.value <= maxV
        );
      });
      if (isHeaderMode) {
        headerN = pn.value;
      }
    }
  }

  if (isHeaderMode) {
    const rawEdges = [];
    for (const item of rest) {
      const pu = parseStrictInt(item.tokens[0]).value;
      const pv = parseStrictInt(item.tokens[1]).value;
      const wRes = mapWeightedToken(weighted, item.tokens[2], flexibleWeights);
      if (!wRes.ok) {
        return { ok: false, error: { line: item.lineNo, reason: wRes.reason, suggestion: wRes.suggestion } };
      }
      if (pu === pv && wRes.weightUnits < 0) {
        return { ok: false, error: { line: item.lineNo, reason: 'Không hỗ trợ cạnh khuyên âm.', suggestion: 'Xóa cạnh khuyên âm.' } };
      }
      rawEdges.push({
        u: zeroIndexed ? pu + 1 : pu,
        v: zeroIndexed ? pv + 1 : pv,
        weightUnits: wRes.weightUnits,
      });
    }

    const canonical = canonicalizeGraph({
      n: headerN,
      directed: Boolean(directed),
      weighted: Boolean(weighted),
      edges: rawEdges,
    });

    const labelMap = zeroIndexed
      ? [null, ...Array.from({ length: headerN }, (_, i) => String(i))]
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

  // Freeform / string-labeled TXT_EDGE_LIST mode
  const rawLabeledEdges = [];
  for (const item of meaningfulLines) {
    const okLen = flexibleWeights
      ? item.tokens.length === 2 || item.tokens.length === 3
      : item.tokens.length === expectedFields;
    if (!okLen) {
      return {
        ok: false,
        error: {
          line: item.lineNo,
          reason: weighted
            ? `Đồ thị có trọng số yêu cầu 3 trường "u v w" mỗi dòng, nhận được ${item.tokens.length}.`
            : `Đồ thị không trọng số yêu cầu 2 trường "u v" mỗi dòng, nhận được ${item.tokens.length}.`,
          suggestion: weighted ? 'Mẫu: A B 5 (hoặc 1 2 5)' : 'Mẫu: A B (hoặc 1 2)',
        },
      };
    }

    const wRes = mapWeightedToken(weighted, item.tokens[2], flexibleWeights);
    if (!wRes.ok) {
      return { ok: false, error: { line: item.lineNo, reason: wRes.reason, suggestion: wRes.suggestion } };
    }
    const uLabel = normalizeVertexLabel(item.tokens[0]);
    const vLabel = normalizeVertexLabel(item.tokens[1]);
    if (uLabel === vLabel && wRes.weightUnits < 0) {
      return { ok: false, error: { line: item.lineNo, reason: 'Không hỗ trợ cạnh khuyên âm.', suggestion: 'Xóa cạnh khuyên âm.' } };
    }

    rawLabeledEdges.push({
      uLabel,
      vLabel,
      weightUnits: wRes.weightUnits,
    });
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
    inputFormat: 'TXT_EDGE_LIST',
    canonicalGraph: mapped.canonicalGraph,
    canonicalText: serializeCanonicalText(mapped.canonicalGraph),
    graphHash: sha256Hex(serializeCanonicalGraph(mapped.canonicalGraph)),
    hasCustomLabels: mapped.hasCustomLabels,
    labelMap: mapped.labelMap,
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
function collectConnectedSubgraphFromEdges(edgeTokens, seedVertices, maxVertices, directed) {
  const parsedAll = [];
  const adj = new Map();
  const addAdj = (u, entry) => {
    let list = adj.get(u);
    if (!list) {
      list = [];
      adj.set(u, list);
    }
    list.push(entry);
  };

  for (let idx = 0; idx < edgeTokens.length; idx++) {
    const token = edgeTokens[idx];
    if (!token) continue;
    const parsed = parseStableEdgeToken(token);
    parsedAll.push(parsed);
    addAdj(parsed.u, { edgeIdx: idx, to: parsed.v, parsed });
    if (!directed && parsed.v !== parsed.u) {
      addAdj(parsed.v, { edgeIdx: idx, to: parsed.u, parsed });
    }
  }

  const orderedSeeds = [];
  const seedSeen = new Set();
  const pushSeed = (v) => {
    if (!Number.isInteger(v) || v < 1 || seedSeen.has(v)) return;
    seedSeen.add(v);
    orderedSeeds.push(v);
  };
  for (const v of seedVertices || []) pushSeed(v);
  for (const e of parsedAll) {
    pushSeed(e.u);
    pushSeed(e.v);
  }

  const vertexSet = new Set();
  const usedEdges = new Set();
  const parsedEdges = [];

  for (const start of orderedSeeds) {
    if (vertexSet.has(start) || !adj.has(start)) continue;
    const neighborsOfStart = adj.get(start) || [];
    const hasFitNeighbor = neighborsOfStart.some(
      (entry) =>
        !usedEdges.has(entry.edgeIdx) &&
        vertexSet.size +
          (vertexSet.has(start) ? 0 : 1) +
          (entry.to !== start && !vertexSet.has(entry.to) ? 1 : 0) <=
          maxVertices
    );
    if (!hasFitNeighbor) continue;

    vertexSet.add(start);
    const queue = [start];
    let head = 0;
    while (head < queue.length) {
      const u = queue[head++];
      for (const entry of adj.get(u) || []) {
        if (usedEdges.has(entry.edgeIdx)) continue;
        const v = entry.to;
        const needed = vertexSet.has(v) ? 0 : 1;
        if (vertexSet.size + needed <= maxVertices) {
          usedEdges.add(entry.edgeIdx);
          parsedEdges.push(entry.parsed);
          if (!vertexSet.has(v)) {
            vertexSet.add(v);
            queue.push(v);
          }
        }
      }
    }
    if (vertexSet.size >= maxVertices) break;
  }

  return { vertexSet, parsedEdges };
}

export function extractPreviewSubgraph(
  result,
  canonicalGraph,
  labelMap = null,
  maxVertices = SERVER_LIMITS.PREVIEW_MAX_VERTICES
) {
  if (!result || !canonicalGraph || canonicalGraph.n <= maxVertices) {
    return null;
  }

  if (result.status === 'UNREACHABLE' || result.status === 'NO_SOLUTION') {
    return null;
  }

  const hasPathEdges = Array.isArray(result.pathEdgeIds) && result.pathEdgeIds.length > 0;
  const hasTreeEdges = Array.isArray(result.treeEdgeIds) && result.treeEdgeIds.length > 0;
  const hasCycleEdges = Array.isArray(result.cycleEdgeIds) && result.cycleEdgeIds.length > 0;
  const parentEdgeTokens = Array.isArray(result.parentTree?.parentEdgeIds)
    ? result.parentTree.parentEdgeIds.filter(Boolean)
    : [];
  const hasParentTreeEdges = parentEdgeTokens.length > 0;

  let vertexSet = new Set();
  let parsedEdges = [];

  if (hasTreeEdges) {
    const seeds = Array.isArray(result.treeVertices) ? result.treeVertices : [];
    ({ vertexSet, parsedEdges } = collectConnectedSubgraphFromEdges(
      result.treeEdgeIds,
      seeds,
      maxVertices,
      false
    ));
  } else if (!hasPathEdges && !hasCycleEdges && hasParentTreeEdges) {
    const seeds =
      Number.isInteger(result.parentTree?.source) && result.parentTree.source >= 1
        ? [result.parentTree.source]
        : [];
    ({ vertexSet, parsedEdges } = collectConnectedSubgraphFromEdges(
      parentEdgeTokens,
      seeds,
      maxVertices,
      Boolean(canonicalGraph.directed)
    ));
  } else {
    const edgeKeys = hasPathEdges
      ? result.pathEdgeIds
      : hasCycleEdges
        ? result.cycleEdgeIds
        : [];
    const rawVerts =
      result.pathVertices ||
      result.cycleVertices ||
      result.treeVertices ||
      result.order ||
      result.visitedVertices ||
      [];

    for (const v of rawVerts) {
      if (vertexSet.size >= maxVertices) break;
      vertexSet.add(v);
    }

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
  }

  if (vertexSet.size === 0 || vertexSet.size > maxVertices) {
    return null;
  }
  if (parsedEdges.length === 0 && vertexSet.size > 1) {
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
