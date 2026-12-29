import { LIMITS } from './limits.js';
import { parseStrictInt, parseWeightUnits } from './graph/fixedPoint.js';
import { normalizeGraphData, normalizeVertexLabel } from './graph/graphParser.js';
import { canonicalizeGraph, computeGraphHash } from './canonicalizer.js';
import { serializeCanonicalText } from './formats/graphFormats.js';

function stripLeadingBom(text) {
  return text.startsWith('\uFEFF') ? text.slice(1) : text;
}

function resolveFlexibleWeight(effWeighted, rawWeightToken, lineNo, allowFlexible) {
  const hasToken =
    rawWeightToken !== undefined &&
    rawWeightToken !== null &&
    String(rawWeightToken).trim() !== '';

  if (!effWeighted) {
    if (!hasToken) {
      return {
        ok: true,
        weightUnits: LIMITS.WEIGHT_SCALE,
        weightLabel: '1',
        defaulted: false,
        ignored: false,
      };
    }
    if (!allowFlexible) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Đồ thị không trọng số chỉ nhận 2 cột "u v" ở dòng ${lineNo}.`,
          suggestion: 'Bật "Có trọng số" hoặc xóa cột trọng số thứ 3.',
        },
      };
    }
    const pw = parseWeightUnits(String(rawWeightToken));
    if (!pw.ok) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Giá trị thứ 3 ở dòng ${lineNo} không phải trọng số hợp lệ: ${pw.reason}`,
          suggestion: 'Mỗi dòng nhập 2 đỉnh "u v" (hoặc "u v w" với w là số hợp lệ).',
        },
      };
    }
    return {
      ok: true,
      weightUnits: LIMITS.WEIGHT_SCALE,
      weightLabel: '1',
      defaulted: false,
      ignored: true,
    };
  }

  if (!hasToken) {
    if (!allowFlexible) {
      return {
        ok: false,
        error: {
          line: lineNo,
          reason: `Đồ thị có trọng số cần 3 cột "u v w" ở dòng ${lineNo}.`,
          suggestion: 'Thêm trọng số cho cạnh hoặc tắt "Có trọng số".',
        },
      };
    }
    return {
      ok: true,
      weightUnits: LIMITS.WEIGHT_SCALE,
      weightLabel: '1',
      defaulted: true,
      ignored: false,
    };
  }

  const pw = parseWeightUnits(String(rawWeightToken));
  if (!pw.ok) {
    return {
      ok: false,
      error: {
        line: lineNo,
        reason: `Trọng số cạnh ở dòng ${lineNo} không hợp lệ: ${pw.reason}`,
        suggestion: pw.suggestion || 'Nhập số nguyên hoặc thập phân tối đa 3 chữ số lẻ.',
      },
    };
  }

  return {
    ok: true,
    weightUnits: pw.weightUnits,
    weightLabel: pw.canonical,
    defaulted: false,
    ignored: false,
  };
}

function finalizeFlexibleGraph({
  n,
  effDirected,
  effWeighted,
  rawEdges,
  rawText,
  prevGraph,
  inputFormat,
  usedHeaderFormat,
  inferredDirected,
  inferredWeighted,
  hasCustomLabels,
  labelMap,
  displayLabels,
  defaultedWeightCount,
  ignoredWeightCount,
}) {
  const normalized = normalizeGraphData({
    n,
    directed: effDirected,
    weighted: effWeighted,
    rawEdges,
    prevGraph,
    rawInput: rawText,
  });

  normalized.normalizationReport = {
    ...normalized.normalizationReport,
    defaultedWeightCount,
    ignoredWeightCount,
    usedHeaderFormat,
  };

  if (displayLabels) {
    normalized.displayLabels = displayLabels;
  }

  const canonicalGraph = canonicalizeGraph(normalized);
  const canonicalText = serializeCanonicalText(canonicalGraph);
  const graphHash = computeGraphHash(canonicalGraph);

  return {
    ok: true,
    inputFormat,
    usedHeaderFormat,
    ...(inferredDirected !== undefined ? { inferredDirected } : {}),
    ...(inferredWeighted !== undefined ? { inferredWeighted } : {}),
    graph: normalized,
    canonicalGraph,
    canonicalText,
    graphHash,
    hasCustomLabels,
    labelMap,
    displayLabels,
  };
}

function mapLabeledRawEdges({
  rawLabeledEdges,
  explicitVertices,
  effDirected,
  effWeighted,
  maxVertices,
  maxEdges,
  rawText,
  prevGraph,
  inputFormat,
  inferredDirected,
  inferredWeighted,
  defaultedWeightCount,
  ignoredWeightCount,
}) {
  if (rawLabeledEdges.length > maxEdges) {
    return {
      ok: false,
      error: {
        line: rawLabeledEdges[maxEdges]?.sourceLine ?? null,
        reason: `Số cạnh m = ${rawLabeledEdges.length} vượt quá giới hạn ${maxEdges}.`,
        suggestion: `Giảm số cạnh xuống <= ${maxEdges}.`,
      },
    };
  }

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
        line: 1,
        reason:
          n < 1
            ? 'Đồ thị chưa có đỉnh nào hợp lệ.'
            : `Số đỉnh n = ${n} vượt quá giới hạn ${maxVertices}.`,
        suggestion: `Đảm bảo đồ thị có từ 1 đến ${maxVertices} đỉnh.`,
      },
    };
  }

  const labelToId = new Map();
  const labelMap = [null];
  const displayLabels = {};
  for (let i = 0; i < n; i++) {
    const lbl = labels[i];
    const id = i + 1;
    labelToId.set(lbl, id);
    labelMap.push(lbl);
    displayLabels[id] = lbl;
  }

  const isIdentity1Based = labels.every((lbl, idx) => lbl === String(idx + 1));

  const rawEdges = rawLabeledEdges.map((e) => ({
    u: labelToId.get(e.uLabel),
    v: labelToId.get(e.vLabel),
    weightUnits: e.weightUnits,
    weightLabel: e.weightLabel,
    sourceLine: e.sourceLine,
  }));

  return finalizeFlexibleGraph({
    n,
    effDirected,
    effWeighted,
    rawEdges,
    rawText,
    prevGraph,
    inputFormat,
    usedHeaderFormat: false,
    inferredDirected,
    inferredWeighted,
    hasCustomLabels: !isIdentity1Based,
    labelMap: isIdentity1Based ? null : labelMap,
    displayLabels: isIdentity1Based ? null : displayLabels,
    defaultedWeightCount,
    ignoredWeightCount,
  });
}

/**
 * Bộ đọc đồ thị linh hoạt dùng chung cho ô nhập chính trên trình duyệt và API lưu văn bản trên Server.
 * Tự nhận diện JSON, CSV, chuẩn "n m" truyền thống và danh sách cạnh tự do (nhãn chữ, 0-indexed, dung thứ 2↔3 cột).
 */
export function parseFlexibleGraphInput(rawText, options = {}) {
  const {
    directed = false,
    weighted = false,
    prevGraph = null,
    maxVertices = LIMITS.MAX_VERTICES,
    maxEdges = LIMITS.MAX_EDGES,
    flexibleWeights = true,
    preferExplicitFlags = false,
    preserveVertexLabelCase = false,
  } = options || {};
  const parseVertexLabel = (value) => normalizeVertexLabel(value, preserveVertexLabelCase);

  const text = typeof rawText === 'string' ? stripLeadingBom(rawText) : '';
  const trimmedFull = text.trim();

  if (!trimmedFull) {
    return {
      ok: false,
      error: {
        line: 1,
        reason: 'Dữ liệu đầu vào trống.',
        suggestion: 'Nhập danh sách cạnh (ví dụ: A B 4 hoặc 1 2) hoặc định dạng chuẩn "n m".',
      },
    };
  }

  // 1. JSON format
  if (trimmedFull.startsWith('{') || trimmedFull.startsWith('[')) {
    let parsedJson;
    try {
      parsedJson = JSON.parse(trimmedFull);
    } catch (err) {
      return {
        ok: false,
        error: {
          line: 1,
          reason: `Cú pháp JSON không hợp lệ: ${err.message}`,
          suggestion: 'Kiểm tra dấu ngoặc và dấu phẩy trong chuỗi JSON.',
        },
      };
    }

    const isArrayRoot = Array.isArray(parsedJson);
    if (!isArrayRoot && (!parsedJson || typeof parsedJson !== 'object')) {
      return {
        ok: false,
        error: {
          line: 1,
          reason: 'JSON phải là mảng các cạnh hoặc object có trường "edges".',
          suggestion: 'Ví dụ: {"edges": [["A", "B", 4]]}',
        },
      };
    }

    const inferredDirected =
      !preferExplicitFlags && !isArrayRoot && typeof parsedJson.directed === 'boolean'
        ? parsedJson.directed
        : undefined;
    const inferredWeighted =
      !preferExplicitFlags && !isArrayRoot && typeof parsedJson.weighted === 'boolean'
        ? parsedJson.weighted
        : undefined;

    const effDirected = inferredDirected !== undefined ? inferredDirected : Boolean(directed);
    const effWeighted = inferredWeighted !== undefined ? inferredWeighted : Boolean(weighted);

    const edgesSource = isArrayRoot ? parsedJson : parsedJson.edges;
    if (!Array.isArray(edgesSource)) {
      return {
        ok: false,
        error: {
          line: 1,
          reason: 'JSON object thiếu mảng "edges".',
          suggestion: 'Thêm mảng "edges": [["A", "B", 4]].',
        },
      };
    }

    const explicitVertices = new Set();
    const rawJsonVertices = !isArrayRoot
      ? Array.isArray(parsedJson.vertices)
        ? parsedJson.vertices
        : Array.isArray(parsedJson.nodes)
          ? parsedJson.nodes
          : null
      : null;
    if (rawJsonVertices) {
      for (const v of rawJsonVertices) {
        const lbl = parseVertexLabel(v);
        if (lbl === null) {
          return {
            ok: false,
            error: {
              line: 1,
              reason: 'Nhãn đỉnh trong mảng "vertices"/"nodes" của JSON không hợp lệ.',
              suggestion: 'Mỗi đỉnh phải là chuỗi không rỗng hoặc số hữu hạn.',
            },
          };
        }
        explicitVertices.add(lbl);
      }
    }

    let defaultedWeightCount = 0;
    let ignoredWeightCount = 0;
    const rawLabeledEdges = [];

    for (let idx = 0; idx < edgesSource.length; idx++) {
      const item = edgesSource[idx];
      if (!Array.isArray(item) && (!item || typeof item !== 'object')) {
        return {
          ok: false,
          error: {
            line: 1,
            reason: `Phần tử cạnh thứ ${idx + 1} trong JSON không hợp lệ.`,
            suggestion: 'Mỗi cạnh là mảng [u, v, w] hoặc object { u, v, w }.',
          },
        };
      }
      const [rawU, rawV, rawW] = Array.isArray(item)
        ? item
        : [
            item.u ?? item.source ?? item.from,
            item.v ?? item.target ?? item.to,
            item.w ?? item.weight,
          ];

      const uLabel = parseVertexLabel(rawU);
      const vLabel = parseVertexLabel(rawV);
      if (uLabel === null || vLabel === null) {
        return {
          ok: false,
          error: {
            line: 1,
            reason: `Thiếu nhãn đỉnh ở cạnh thứ ${idx + 1} trong JSON.`,
            suggestion: 'Cung cấp đủ 2 đỉnh u và v cho mỗi cạnh.',
          },
        };
      }

      if (
        rawW !== undefined &&
        rawW !== null &&
        !((typeof rawW === 'number' && Number.isFinite(rawW)) || typeof rawW === 'string')
      ) {
        return {
          ok: false,
          error: {
            line: 1,
            reason: `Trọng số ở cạnh thứ ${idx + 1} trong JSON không hợp lệ.`,
            suggestion: 'Trọng số phải là số hoặc chuỗi số.',
          },
        };
      }

      const wRes = resolveFlexibleWeight(effWeighted, rawW, 1, flexibleWeights);
      if (!wRes.ok) return wRes;
      if (uLabel === vLabel && wRes.weightUnits < 0) {
        return {
          ok: false,
          error: {
            line: 1,
            reason: 'Không hỗ trợ cạnh khuyên âm.',
            suggestion: 'Xóa cạnh khuyên âm hoặc đổi trọng số >= 0.',
          },
        };
      }
      if (wRes.defaulted) defaultedWeightCount += 1;
      if (wRes.ignored) ignoredWeightCount += 1;

      rawLabeledEdges.push({
        uLabel,
        vLabel,
        weightUnits: wRes.weightUnits,
        weightLabel: wRes.weightLabel,
        sourceLine: 1,
      });
    }

    return mapLabeledRawEdges({
      rawLabeledEdges,
      explicitVertices,
      effDirected,
      effWeighted,
      maxVertices,
      maxEdges,
      rawText: text,
      prevGraph,
      inputFormat: 'JSON',
      inferredDirected,
      inferredWeighted,
      defaultedWeightCount,
      ignoredWeightCount,
    });
  }

  // Gather meaningful lines (ignore blanks and # comments)
  const rawLines = text.split(/\r?\n/);
  const meaningfulLines = [];
  for (let i = 0; i < rawLines.length; i++) {
    const trimmed = rawLines[i].trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    meaningfulLines.push({ sourceLine: i + 1, text: trimmed });
  }

  if (meaningfulLines.length === 0) {
    return {
      ok: false,
      error: {
        line: 1,
        reason: 'Dữ liệu đầu vào chỉ chứa dòng trống hoặc chú thích.',
        suggestion: 'Nhập ít nhất 1 dòng cạnh (ví dụ: A B 4 hoặc 1 2).',
      },
    };
  }

  const effDirected = Boolean(directed);
  const effWeighted = Boolean(weighted);

  // 2. CSV format (detected when lines use comma separation)
  const looksLikeCsv = meaningfulLines[0].text.includes(',');
  if (looksLikeCsv) {
    let defaultedWeightCount = 0;
    let ignoredWeightCount = 0;
    const rawLabeledEdges = [];

    for (let idx = 0; idx < meaningfulLines.length; idx++) {
      const { sourceLine, text: lineText } = meaningfulLines[idx];
      const cols = lineText.split(',').map((c) => c.trim());

      if (
        idx === 0 &&
        cols.length >= 2 &&
        /^(u|from|source|src)$/i.test(cols[0]) &&
        /^(v|to|target|dst)$/i.test(cols[1])
      ) {
        continue;
      }

      if (cols.length < 2 || cols.length > 3) {
        return {
          ok: false,
          error: {
            line: sourceLine,
            reason: `Dòng CSV ${sourceLine} cần 2 cột "u,v" hoặc 3 cột "u,v,w", nhận được ${cols.length} cột.`,
            suggestion: effWeighted ? 'Ví dụ: HaNoi,DaNang,750' : 'Ví dụ: A,B',
          },
        };
      }

      const uLabel = parseVertexLabel(cols[0]);
      const vLabel = parseVertexLabel(cols[1]);
      if (!uLabel || !vLabel) {
        return {
          ok: false,
          error: {
            line: sourceLine,
            reason: `Thiếu tên đỉnh ở dòng CSV ${sourceLine}.`,
            suggestion: 'Điền đủ tên 2 đỉnh cách nhau bởi dấu phẩy.',
          },
        };
      }

      const wRes = resolveFlexibleWeight(effWeighted, cols[2], sourceLine, flexibleWeights);
      if (!wRes.ok) return wRes;
      if (uLabel === vLabel && wRes.weightUnits < 0) {
        return {
          ok: false,
          error: {
            line: sourceLine,
            reason: 'Không hỗ trợ cạnh khuyên âm.',
            suggestion: 'Xóa cạnh khuyên âm hoặc đổi trọng số >= 0.',
          },
        };
      }
      if (wRes.defaulted) defaultedWeightCount += 1;
      if (wRes.ignored) ignoredWeightCount += 1;

      rawLabeledEdges.push({
        uLabel,
        vLabel,
        weightUnits: wRes.weightUnits,
        weightLabel: wRes.weightLabel,
        sourceLine,
      });
    }

    if (rawLabeledEdges.length === 0) {
      return {
        ok: false,
        error: {
          line: meaningfulLines[0].sourceLine,
          reason: 'Dữ liệu CSV chưa có dòng cạnh nào ngoài dòng tiêu đề.',
          suggestion: 'Thêm các dòng cạnh u,v[,w] phía dưới dòng tiêu đề.',
        },
      };
    }

    return mapLabeledRawEdges({
      rawLabeledEdges,
      explicitVertices: null,
      effDirected,
      effWeighted,
      maxVertices,
      maxEdges,
      rawText: text,
      prevGraph,
      inputFormat: 'CSV',
      defaultedWeightCount,
      ignoredWeightCount,
    });
  }

  // 3. Whitespace-separated TXT_EDGE_LIST: check backward-compatible "n m" header rule first
  const firstLine = meaningfulLines[0];
  const firstTokens = firstLine.text.split(/\s+/);
  const restLines = meaningfulLines.slice(1);
  let headerFallbackLine;

  if (firstTokens.length === 2) {
    const pn = parseStrictInt(firstTokens[0]);
    const pm = parseStrictInt(firstTokens[1]);

    if (pn.ok && pm.ok && pn.value >= 0 && pm.value >= 0) {
      headerFallbackLine = firstLine.sourceLine;
    }

    if (pn.ok && pm.ok && pn.value >= 1 && pm.value >= 0 && restLines.length === pm.value) {
      const allRestAre3ColPositiveIntEdges =
        pm.value > 0 &&
        restLines.every((item) => {
          const toks = item.text.split(/\s+/);
          if (toks.length !== 3) return false;
          const pu = parseStrictInt(toks[0]);
          const pv = parseStrictInt(toks[1]);
          return pu.ok && pv.ok && pu.value >= 1 && pv.value >= 1 && parseWeightUnits(toks[2]).ok;
        });

      if (allRestAre3ColPositiveIntEdges) {
        for (const item of restLines) {
          const toks = item.text.split(/\s+/);
          const u = parseStrictInt(toks[0]).value;
          const v = parseStrictInt(toks[1]).value;
          if (u > pn.value || v > pn.value) {
            return {
              ok: false,
              error: {
                line: item.sourceLine,
                reason: `Đỉnh ở dòng ${item.sourceLine} vượt quá số đỉnh khai báo n = ${pn.value}.`,
                suggestion: `Đảm bảo chỉ số đỉnh nằm trong 1..${pn.value} hoặc xóa dòng đầu "n m".`,
              },
            };
          }
        }
      }

      let allRestValid1ToN = true;
      for (const item of restLines) {
        const toks = item.text.split(/\s+/);
        if (toks.length < 2 || toks.length > 3) {
          allRestValid1ToN = false;
          break;
        }
        const pu = parseStrictInt(toks[0]);
        const pv = parseStrictInt(toks[1]);
        if (
          !pu.ok ||
          !pv.ok ||
          pu.value < 1 ||
          pu.value > pn.value ||
          pv.value < 1 ||
          pv.value > pn.value
        ) {
          allRestValid1ToN = false;
          break;
        }
      }

      if (allRestValid1ToN) {
        if (pn.value > maxVertices) {
          return {
            ok: false,
            error: {
              line: firstLine.sourceLine,
              reason: `Số đỉnh n = ${pn.value} vượt quá giới hạn ${maxVertices}.`,
              suggestion: `Giảm n xuống <= ${maxVertices}.`,
            },
          };
        }
        if (pm.value > maxEdges) {
          return {
            ok: false,
            error: {
              line: firstLine.sourceLine,
              reason: `Số cạnh m = ${pm.value} vượt quá giới hạn ${maxEdges}.`,
              suggestion: `Giảm m xuống <= ${maxEdges}.`,
            },
          };
        }

        let defaultedWeightCount = 0;
        let ignoredWeightCount = 0;
        const rawEdges = [];

        for (const item of restLines) {
          const toks = item.text.split(/\s+/);
          const u = parseStrictInt(toks[0]).value;
          const v = parseStrictInt(toks[1]).value;
          const wRes = resolveFlexibleWeight(effWeighted, toks[2], item.sourceLine, flexibleWeights);
          if (!wRes.ok) return wRes;
          if (u === v && wRes.weightUnits < 0) {
            return {
              ok: false,
              error: {
                line: item.sourceLine,
                reason: 'Không hỗ trợ cạnh khuyên âm.',
                suggestion: 'Xóa cạnh khuyên âm hoặc đổi trọng số >= 0.',
              },
            };
          }
          if (wRes.defaulted) defaultedWeightCount += 1;
          if (wRes.ignored) ignoredWeightCount += 1;

          rawEdges.push({
            u,
            v,
            weightUnits: wRes.weightUnits,
            weightLabel: wRes.weightLabel,
            sourceLine: item.sourceLine,
          });
        }

        return finalizeFlexibleGraph({
          n: pn.value,
          effDirected,
          effWeighted,
          rawEdges,
          rawText: text,
          prevGraph,
          inputFormat: 'TXT_EDGE_LIST',
          usedHeaderFormat: true,
          hasCustomLabels: false,
          labelMap: null,
          displayLabels: null,
          defaultedWeightCount,
          ignoredWeightCount,
        });
      }
    }
  }

  // 4. Freeform whitespace edge list (no "n m" header needed; accepts string labels & 0-indexed)
  let defaultedWeightCount = 0;
  let ignoredWeightCount = 0;
  const rawLabeledEdges = [];

  for (const item of meaningfulLines) {
    const toks = item.text.split(/\s+/);
    if (toks.length < 2 || toks.length > 3) {
      return {
        ok: false,
        error: {
          line: item.sourceLine,
          reason:
            toks.length === 1
              ? `Dòng ${item.sourceLine} chỉ có 1 giá trị "${toks[0]}", cần ít nhất 2 đỉnh "u v".`
              : `Dòng ${item.sourceLine} có ${toks.length} giá trị, chỉ cho phép 2 cột "u v" hoặc 3 cột "u v w".`,
          suggestion: effWeighted
            ? 'Mỗi dòng nhập 1 cạnh theo mẫu: A B 4 (hoặc 1 2 4).'
            : 'Mỗi dòng nhập 1 cạnh theo mẫu: A B (hoặc 1 2).',
        },
      };
    }

    const wRes = resolveFlexibleWeight(effWeighted, toks[2], item.sourceLine, flexibleWeights);
    if (!wRes.ok) return wRes;
    const uLabel = parseVertexLabel(toks[0]);
    const vLabel = parseVertexLabel(toks[1]);
    if (uLabel === vLabel && wRes.weightUnits < 0) {
      return {
        ok: false,
        error: {
          line: item.sourceLine,
          reason: 'Không hỗ trợ cạnh khuyên âm.',
          suggestion: 'Xóa cạnh khuyên âm hoặc đổi trọng số >= 0.',
        },
      };
    }
    if (wRes.defaulted) defaultedWeightCount += 1;
    if (wRes.ignored) ignoredWeightCount += 1;

    rawLabeledEdges.push({
      uLabel,
      vLabel,
      weightUnits: wRes.weightUnits,
      weightLabel: wRes.weightLabel,
      sourceLine: item.sourceLine,
    });
  }

  const parsed = mapLabeledRawEdges({
    rawLabeledEdges,
    explicitVertices: null,
    effDirected,
    effWeighted,
    maxVertices,
    maxEdges,
    rawText: text,
    prevGraph,
    inputFormat: 'TXT_EDGE_LIST',
    defaultedWeightCount,
    ignoredWeightCount,
  });
  if (parsed.ok && headerFallbackLine !== undefined) {
    parsed.graph.normalizationReport.headerFallbackLine = headerFallbackLine;
  }
  return parsed;
}
