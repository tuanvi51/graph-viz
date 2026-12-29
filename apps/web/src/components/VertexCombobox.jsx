import React, { useEffect, useId, useMemo, useRef, useState } from 'react';

/**
 * Lọc danh sách gợi ý đỉnh không phân biệt hoa/thường:
 * ưu tiên khớp chính xác (exact) -> khớp tiền tố (startsWith) -> chứa chuỗi con (includes).
 */
export function filterVertexOptions(options, query, maxItems = 60) {
  const list = Array.isArray(options) ? options : [];
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) {
    return list.slice(0, maxItems);
  }
  const exact = [];
  const prefix = [];
  const contains = [];
  for (const item of list) {
    const lower = String(item.label ?? '').toLowerCase();
    if (lower === q) {
      exact.push(item);
    } else if (prefix.length < maxItems && lower.startsWith(q)) {
      prefix.push(item);
    } else if (contains.length < maxItems && lower.includes(q)) {
      contains.push(item);
    }
  }
  return [...exact, ...prefix, ...contains].slice(0, maxItems);
}

/**
 * Xây dựng danh sách mục hiển thị trong menu combobox:
 * - Khi chưa gõ (query rỗng): đặt emptyOption lên đầu (index 0) để chọn nhanh Toàn đồ thị / Trống = duyệt.
 * - Khi đang gõ: luôn đặt các đỉnh khớp lên đầu để gõ 'T'/'D' + Enter chọn đúng đỉnh thay vì mục rỗng.
 */
export function buildComboboxMenuItems({
  options = [],
  emptyOption = null,
  query = '',
  maxItems = 60,
  isRemote = false,
} = {}) {
  const q = String(query ?? '').trim().toLowerCase();
  const vertexItems = (isRemote ? (Array.isArray(options) ? options : []) : filterVertexOptions(options, q, maxItems)).map(
    (opt) => ({ ...opt, isEmptyOption: false })
  );

  if (!emptyOption) return vertexItems;
  const emptyItem = { ...emptyOption, isEmptyOption: true };

  if (!q) {
    return [emptyItem, ...vertexItems];
  }
  if (emptyOption.label.toLowerCase().includes(q)) {
    return [...vertexItems, emptyItem];
  }
  return vertexItems;
}

/**
 * Chỉ chốt mục đang highlight khi bấm Enter nếu ở chế độ local, hoặc ở chế độ remote
 * danh sách gợi ý đã tải xong và khớp đúng từ khóa hiện tại.
 */
export function shouldCommitHighlightedOnEnter({
  isRemote,
  highlightedIdx,
  menuLength,
  remoteLoading,
  remoteOptionsQuery,
  activeQuery,
}) {
  if (highlightedIdx < 0 || highlightedIdx >= menuLength) return false;
  if (!isRemote) return true;
  if (remoteLoading) return false;
  return remoteOptionsQuery === String(activeQuery ?? '').trim().toLowerCase();
}

/**
 * Tìm tùy chọn khớp chính xác hoặc khớp duy nhất không phân biệt hoa/thường.
 */
export function matchLocalVertexOption(options, rawQuery) {
  const trimmed = String(rawQuery ?? '').trim();
  if (!trimmed) return null;
  const list = Array.isArray(options) ? options : [];
  const lower = trimmed.toLowerCase();
  const ciMatches = [];
  for (const item of list) {
    const lbl = String(item.label ?? '').trim();
    if (lbl === trimmed) return item;
    if (lbl.toLowerCase() === lower) ciMatches.push(item);
  }
  return ciMatches.length === 1 ? ciMatches[0] : null;
}

export default function VertexCombobox({
  label,
  value,
  onChange,
  options = null,
  emptyOption = null,
  placeholder = 'Chọn hoặc tìm đỉnh',
  remoteKey = null,
  onFetchSuggestions = null,
  disabled = false,
}) {
  const isRemote = Boolean(onFetchSuggestions);
  const listboxId = useId();
  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const optionRefs = useRef([]);
  const cacheRef = useRef(new Map());
  const fetchSeqRef = useRef(0);
  const onFetchRef = useRef(onFetchSuggestions);
  onFetchRef.current = onFetchSuggestions;

  const selectedLabel = useMemo(() => {
    if (value === undefined || value === null || value === '') return '';
    if (!isRemote && Array.isArray(options)) {
      const found = options.find((opt) => String(opt.value) === String(value));
      if (found) return String(found.label);
    }
    return String(value);
  }, [value, isRemote, options]);

  const [isOpen, setIsOpen] = useState(false);
  const [hasTyped, setHasTyped] = useState(false);
  const [inputText, setInputText] = useState(selectedLabel);
  const [highlightedIdx, setHighlightedIdx] = useState(-1);
  const [openUpward, setOpenUpward] = useState(false);
  const [remoteOptions, setRemoteOptions] = useState([]);
  const [remoteOptionsQuery, setRemoteOptionsQuery] = useState('');
  const [remoteLoading, setRemoteLoading] = useState(false);

  // Khi giá trị từ ngoài đổi (vd click trên Canvas hoặc đổi đồ thị), đồng bộ text hiển thị
  useEffect(() => {
    if (!isOpen) {
      setInputText(selectedLabel);
      setHasTyped(false);
    } else if (!hasTyped) {
      setInputText(selectedLabel);
    }
  }, [selectedLabel, isOpen, hasTyped]);

  // Xóa cache khi đổi đồ thị lớn
  useEffect(() => {
    cacheRef.current = new Map();
    setRemoteOptions([]);
    setRemoteOptionsQuery('');
  }, [remoteKey]);

  const activeQuery = hasTyped ? inputText : '';

  // Tải gợi ý từ server khi đang ở chế độ đồ thị lớn
  useEffect(() => {
    if (!isOpen || !isRemote || !onFetchRef.current) return undefined;
    const q = activeQuery.trim();
    const qLower = q.toLowerCase();
    const cacheKey = `${remoteKey ?? ''}::${qLower}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setRemoteOptions(cached.options);
      setRemoteOptionsQuery(qLower);
      setRemoteLoading(false);
      return undefined;
    }

    const seq = ++fetchSeqRef.current;
    setRemoteLoading(true);
    const delayMs = q === '' ? 0 : 150;
    const timer = setTimeout(() => {
      Promise.resolve(onFetchRef.current?.(q))
        .then((res) => {
          if (seq !== fetchSeqRef.current) return;
          const mapped = (res?.vertices || []).map((v) => ({
            value: String(v.label),
            label: String(v.label),
          }));
          cacheRef.current.set(cacheKey, { options: mapped });
          setRemoteOptions(mapped);
          setRemoteOptionsQuery(qLower);
        })
        .catch(() => {
          if (seq !== fetchSeqRef.current) return;
          setRemoteOptions([]);
          setRemoteOptionsQuery(qLower);
        })
        .finally(() => {
          if (seq === fetchSeqRef.current) setRemoteLoading(false);
        });
    }, delayMs);

    return () => clearTimeout(timer);
  }, [isOpen, isRemote, remoteKey, activeQuery]);

  const menuItems = useMemo(
    () =>
      buildComboboxMenuItems({
        options: isRemote ? remoteOptions : options,
        emptyOption,
        query: activeQuery,
        maxItems: 60,
        isRemote,
      }),
    [isRemote, remoteOptions, options, emptyOption, activeQuery]
  );

  // Cuộn mục đang highlight bằng phím mũi tên vào khung nhìn
  useEffect(() => {
    if (!isOpen || highlightedIdx < 0) return;
    optionRefs.current[highlightedIdx]?.scrollIntoView?.({ block: 'nearest' });
  }, [isOpen, highlightedIdx]);

  const updatePopoverDirection = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || typeof window === 'undefined') return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setOpenUpward(spaceBelow < 220 && spaceAbove > spaceBelow);
  };

  const openMenu = () => {
    if (disabled) return;
    updatePopoverDirection();
    setIsOpen(true);
    setHasTyped(false);
    setHighlightedIdx(-1);
  };

  const closeMenu = (commitTyping) => {
    if (commitTyping && hasTyped) {
      const trimmed = inputText.trim();
      if (trimmed === '') {
        if (emptyOption) {
          onChange?.('');
          setInputText('');
        } else {
          setInputText(selectedLabel);
        }
      } else if (isRemote) {
        onChange?.(trimmed);
        setInputText(trimmed);
      } else {
        const matched = matchLocalVertexOption(options, trimmed);
        if (matched) {
          onChange?.(matched.value);
          setInputText(String(matched.label));
        } else {
          setInputText(selectedLabel);
        }
      }
    } else {
      setInputText(selectedLabel);
    }
    setIsOpen(false);
    setHasTyped(false);
    setHighlightedIdx(-1);
  };

  const selectItem = (item) => {
    onChange?.(item.value);
    setInputText(item.isEmptyOption ? '' : String(item.label));
    setIsOpen(false);
    setHasTyped(false);
    setHighlightedIdx(-1);
  };

  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        openMenu();
        return;
      }
      setHighlightedIdx((prev) => (menuItems.length > 0 ? (prev + 1) % menuItems.length : -1));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        openMenu();
        return;
      }
      setHighlightedIdx((prev) =>
        menuItems.length > 0 ? (prev <= 0 ? menuItems.length - 1 : prev - 1) : -1
      );
      return;
    }
    if (e.key === 'Enter') {
      if (!isOpen) return;
      e.preventDefault();
      if (
        shouldCommitHighlightedOnEnter({
          isRemote,
          highlightedIdx,
          menuLength: menuItems.length,
          remoteLoading,
          remoteOptionsQuery,
          activeQuery,
        })
      ) {
        selectItem(menuItems[highlightedIdx]);
      } else {
        closeMenu(true);
      }
      return;
    }
    if (e.key === 'Escape') {
      if (!isOpen) return;
      e.preventDefault();
      closeMenu(false);
    }
  };

  return (
    <label className="field-label">
      {label}
      <div className="vertex-combobox" ref={containerRef}>
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={label}
          aria-expanded={isOpen}
          aria-controls={listboxId}
          aria-autocomplete="list"
          autoComplete="off"
          disabled={disabled}
          className="vertex-combobox-input"
          placeholder={placeholder}
          value={inputText}
          onFocus={openMenu}
          onClick={() => {
            if (!isOpen) openMenu();
          }}
          onChange={(e) => {
            const nextVal = e.target.value;
            setInputText(nextVal);
            setHasTyped(true);
            if (!isOpen) {
              updatePopoverDirection();
              setIsOpen(true);
            }
            setHighlightedIdx(!isRemote && nextVal.trim() !== '' ? 0 : -1);
            if (isRemote) {
              onChange?.(nextVal);
            } else if (nextVal.trim() === '' && emptyOption) {
              onChange?.('');
            }
          }}
          onBlur={() => closeMenu(true)}
          onKeyDown={handleKeyDown}
        />
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          className="vertex-combobox-toggle"
          aria-label={`Mở danh sách gợi ý ${label}`}
          onMouseDown={(e) => {
            e.preventDefault();
            if (disabled) return;
            if (isOpen) {
              closeMenu(false);
            } else {
              inputRef.current?.focus();
              openMenu();
            }
          }}
        >
          <svg
            width="13"
            height="13"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.3"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <polyline points="6 9 12 15 18 9" />
          </svg>
        </button>

        {isOpen && (
          <div
            id={listboxId}
            role="listbox"
            className={`vertex-combobox-menu ${openUpward ? 'is-upward' : ''}`}
            onMouseDown={(e) => e.preventDefault()}
          >
            {remoteLoading && menuItems.length === 0 ? (
              <div className="vertex-combobox-status">Đang tải danh sách đỉnh…</div>
            ) : menuItems.length === 0 ? (
              <div className="vertex-combobox-status">Không tìm thấy đỉnh phù hợp</div>
            ) : (
              menuItems.map((item, idx) => {
                const isSelected = item.isEmptyOption
                  ? value === '' || value === null || value === undefined
                  : String(value) === String(item.value);
                return (
                  <button
                    key={`${item.isEmptyOption ? 'empty' : 'v'}-${item.value}`}
                    ref={(el) => {
                      optionRefs.current[idx] = el;
                    }}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    className={`vertex-combobox-option${item.isEmptyOption ? ' is-empty-option' : ''}${isSelected ? ' is-selected' : ''}${idx === highlightedIdx ? ' is-highlighted' : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      selectItem(item);
                    }}
                    onMouseEnter={() => setHighlightedIdx(idx)}
                  >
                    <span className="vertex-combobox-option-label">{item.label}</span>
                    {isSelected && <span aria-hidden="true">✓</span>}
                  </button>
                );
              })
            )}
          </div>
        )}
      </div>
    </label>
  );
}
