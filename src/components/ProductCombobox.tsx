"use client";

import React, { useState, useRef, useEffect, useId, useMemo, useCallback } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Check, Loader2, AlertCircle } from "lucide-react";

export type ProductSaveStatus = "saving" | "saved" | "error";

export interface ProductComboboxProps {
  value: string;
  savedValue: string;
  category: string;
  categorySuggestions: string[];
  otherSuggestions: string[];
  saveStatus?: ProductSaveStatus;
  saveError?: string;
  ariaLabel: string;
  onChange: (nextVal: string) => void;
  onCommit: (nextVal: string, forceRetry?: boolean) => void;
  onFocusChange?: (focused: boolean) => void;
}

interface DropdownCoords {
  top?: number;
  bottom?: number;
  left: number;
  width: number;
  maxHeight: number;
}

interface TooltipCoords {
  text: string;
  top?: number;
  bottom?: number;
  left: number;
}

function filterAndRank(items: string[], queryLower: string): string[] {
  if (!queryLower) return items;
  const prefixMatches: string[] = [];
  const substringMatches: string[] = [];

  for (const item of items) {
    const lower = item.toLowerCase();
    if (lower.startsWith(queryLower)) {
      prefixMatches.push(item);
    } else if (lower.includes(queryLower)) {
      substringMatches.push(item);
    }
  }

  return [...prefixMatches, ...substringMatches];
}

function renderHighlightedMatch(
  text: string,
  query: string,
  tone: "blue" | "red" = "blue"
): React.ReactNode {
  const cleanQuery = query.trim();
  if (!cleanQuery) return text;
  const idx = text.toLowerCase().indexOf(cleanQuery.toLowerCase());
  if (idx === -1) return text;

  const before = text.slice(0, idx);
  const match = text.slice(idx, idx + cleanQuery.length);
  const after = text.slice(idx + cleanQuery.length);

  return (
    <>
      {before}
      <mark
        className={
          tone === "red"
            ? "bg-[#FF3B30]/18 text-[#B80012] font-bold rounded-xs px-0.5"
            : "bg-[#007AFF]/15 text-[#0066D6] font-bold rounded-xs px-0.5"
        }
      >
        {match}
      </mark>
      {after}
    </>
  );
}

function computeTooltipCoords(anchorRect: DOMRect, text: string): TooltipCoords {
  const viewportW = window.innerWidth;
  const viewportH = window.innerHeight;
  const estWidth = Math.min(320, Math.max(180, text.length * 7.5 + 24));
  const clampedLeft = Math.max(8, Math.min(anchorRect.left, viewportW - estWidth - 8));
  const spaceAbove = anchorRect.top;
  const spaceBelow = viewportH - anchorRect.bottom;

  if (spaceAbove >= 56 || spaceAbove >= spaceBelow) {
    return {
      text,
      bottom: viewportH - anchorRect.top + 6,
      left: clampedLeft,
    };
  }

  return {
    text,
    top: anchorRect.bottom + 6,
    left: clampedLeft,
  };
}

export function ProductCombobox({
  value,
  savedValue,
  category,
  categorySuggestions,
  otherSuggestions,
  saveStatus,
  saveError,
  ariaLabel,
  onChange,
  onCommit,
  onFocusChange,
}: ProductComboboxProps) {
  const listboxId = useId();
  const [isOpen, setIsOpen] = useState<boolean>(false);
  const [browseAll, setBrowseAll] = useState<boolean>(false);
  const [activeIndex, setActiveIndex] = useState<number>(-1);
  const [coords, setCoords] = useState<DropdownCoords | null>(null);
  const [tooltip, setTooltip] = useState<TooltipCoords | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const portalRef = useRef<HTMLDivElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const optionTextRefs = useRef<Array<HTMLSpanElement | null>>([]);

  const queryTrimmed = value.trim();
  const queryLower = queryTrimmed.toLowerCase();
  const effectiveQuery = browseAll ? "" : queryLower;

  const { matchedCategory, matchedOther, flatOptions } = useMemo(() => {
    const catList = filterAndRank(categorySuggestions, effectiveQuery);
    const showOtherWhenEmpty = !effectiveQuery && catList.length === 0 && otherSuggestions.length > 0;
    const otherList = effectiveQuery
      ? filterAndRank(otherSuggestions, effectiveQuery)
      : showOtherWhenEmpty
      ? otherSuggestions
      : [];

    const combined = [...catList, ...otherList];

    return {
      matchedCategory: catList,
      matchedOther: otherList,
      flatOptions: combined,
    };
  }, [categorySuggestions, otherSuggestions, effectiveQuery]);

  const showTooltipIfTruncated = useCallback(
    (textEl: HTMLElement | null, anchorEl: HTMLElement | null, fullText: string) => {
      const clean = fullText.trim();
      if (!textEl || !anchorEl || !clean) {
        setTooltip(null);
        return;
      }
      if (textEl.scrollWidth > textEl.clientWidth + 1) {
        setTooltip(computeTooltipCoords(anchorEl.getBoundingClientRect(), clean));
      } else {
        setTooltip(null);
      }
    },
    []
  );

  const updateDropdownPosition = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const bottomReserve = 96; // กันชนแถบ Dynamic Island ด้านล่าง
    const topReserve = 72; // กันชน Header ด้านบน

    const spaceBelow = Math.max(0, viewportH - rect.bottom - bottomReserve);
    const spaceAbove = Math.max(0, rect.top - topReserve);
    const openUpward = spaceBelow < 180 && spaceAbove > spaceBelow;

    const desiredWidth = Math.min(Math.max(rect.width, 245), viewportW - 16);
    const clampedLeft = Math.max(8, Math.min(rect.left, viewportW - desiredWidth - 8));

    if (openUpward) {
      setCoords({
        bottom: viewportH - rect.top + 6,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight: Math.min(240, Math.max(120, spaceAbove - 10)),
      });
    } else {
      setCoords({
        top: rect.bottom + 6,
        left: clampedLeft,
        width: desiredWidth,
        maxHeight: Math.min(240, Math.max(120, spaceBelow - 10)),
      });
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const rafId = requestAnimationFrame(() => {
      updateDropdownPosition();
    });

    const handleScrollOrResize = (event: Event) => {
      setTooltip(null);
      if (portalRef.current && event.target instanceof Node && portalRef.current.contains(event.target)) {
        return;
      }
      updateDropdownPosition();
    };

    const handleMouseDownOutside = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (containerRef.current?.contains(target)) return;
      if (portalRef.current?.contains(target)) return;
      setIsOpen(false);
      setBrowseAll(false);
      setActiveIndex(-1);
      setTooltip(null);
    };

    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    document.addEventListener("mousedown", handleMouseDownOutside);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
      document.removeEventListener("mousedown", handleMouseDownOutside);
    };
  }, [isOpen, updateDropdownPosition]);

  useEffect(() => {
    if (isOpen && activeIndex >= 0 && optionRefs.current[activeIndex]) {
      optionRefs.current[activeIndex]?.scrollIntoView({ block: "nearest" });
    }
  }, [isOpen, activeIndex]);

  const handleSelectOption = useCallback(
    (option: string) => {
      onChange(option);
      setIsOpen(false);
      setBrowseAll(false);
      setActiveIndex(-1);
      setTooltip(null);

      // คงโฟกัสและเลื่อนเคอร์เซอร์ไปท้ายคำ เพื่อให้พิมพ์เพิ่มเติมต่อได้ทันที และรอผู้ใช้กดปุ่มบันทึกเอง
      requestAnimationFrame(() => {
        const input = inputRef.current;
        if (input) {
          input.focus();
          const len = option.length;
          try {
            input.setSelectionRange(len, len);
          } catch {
            // ignore unsupported input selection APIs
          }
        }
      });
    },
    [onChange]
  );

  const revealOptionTooltipByIndex = useCallback(
    (idx: number) => {
      requestAnimationFrame(() => {
        const textEl = optionTextRefs.current[idx];
        const btnEl = optionRefs.current[idx];
        const opt = flatOptions[idx];
        if (opt && textEl && btnEl) {
          showTooltipIfTruncated(textEl, btnEl, opt);
        } else {
          setTooltip(null);
        }
      });
    },
    [flatOptions, showTooltipIfTruncated]
  );

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        const nextIdx = flatOptions.length > 0 ? 0 : -1;
        setActiveIndex(nextIdx);
        if (nextIdx >= 0) revealOptionTooltipByIndex(nextIdx);
      } else if (flatOptions.length > 0) {
        const nextIdx = (activeIndex + 1) % flatOptions.length;
        setActiveIndex(nextIdx);
        revealOptionTooltipByIndex(nextIdx);
      }
      return;
    }

    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!isOpen) {
        setIsOpen(true);
        const nextIdx = flatOptions.length > 0 ? flatOptions.length - 1 : -1;
        setActiveIndex(nextIdx);
        if (nextIdx >= 0) revealOptionTooltipByIndex(nextIdx);
      } else if (flatOptions.length > 0) {
        const nextIdx = activeIndex <= 0 ? flatOptions.length - 1 : activeIndex - 1;
        setActiveIndex(nextIdx);
        revealOptionTooltipByIndex(nextIdx);
      }
      return;
    }

    if (e.key === "Enter") {
      if (e.nativeEvent.isComposing) return;
      e.preventDefault();
      if (isOpen && activeIndex >= 0 && activeIndex < flatOptions.length) {
        handleSelectOption(flatOptions[activeIndex]);
      } else {
        setIsOpen(false);
        setBrowseAll(false);
        setActiveIndex(-1);
        setTooltip(null);
      }
      return;
    }

    if (e.key === "Escape") {
      if (isOpen || tooltip) {
        e.preventDefault();
        e.stopPropagation();
        setIsOpen(false);
        setBrowseAll(false);
        setActiveIndex(-1);
        setTooltip(null);
      }
      return;
    }

    if (e.key === "Tab") {
      setIsOpen(false);
      setBrowseAll(false);
      setActiveIndex(-1);
      setTooltip(null);
    }
  };

  const isDirty = value.trim() !== savedValue.trim();
  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < flatOptions.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const totalCatalogCount = categorySuggestions.length + otherSuggestions.length;

  return (
    <div
      ref={containerRef}
      className="relative w-full"
      onClick={(e) => e.stopPropagation()}
    >
      <div className="relative flex items-center">
        <input
          ref={inputRef}
          type="text"
          role="combobox"
          aria-label={ariaLabel}
          aria-expanded={isOpen}
          aria-controls={isOpen ? listboxId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          value={value}
          title={value.trim() ? value : undefined}
          onMouseEnter={() => {
            if (!isOpen && value.trim() !== "") {
              showTooltipIfTruncated(inputRef.current, inputRef.current, value);
            }
          }}
          onMouseLeave={() => {
            if (!isOpen) setTooltip(null);
          }}
          onFocus={() => {
            onFocusChange?.(true);
            setIsOpen(true);
            setBrowseAll(false);
            setActiveIndex(-1);
            setTooltip(null);
          }}
          onBlur={() => {
            onFocusChange?.(false);
            setIsOpen(false);
            setBrowseAll(false);
            setActiveIndex(-1);
            setTooltip(null);
          }}
          onChange={(e) => {
            onChange(e.target.value);
            setBrowseAll(false);
            setIsOpen(true);
            setActiveIndex(-1);
            setTooltip(null);
          }}
          onKeyDown={handleKeyDown}
          placeholder="พิมพ์/เลือก Products..."
          className={`w-full px-3 py-1.5 text-xs font-medium focus:bg-white border rounded-xl focus:outline-hidden focus:ring-2 transition-all pr-13 text-[#1C1C1E] placeholder-[#8E8E93] shadow-2xs ${
            saveStatus === "error"
              ? "bg-[#FF3B30]/[0.04] border-[#FF3B30]/50 focus:border-[#FF3B30] focus:ring-[#FF3B30]/20"
              : saveStatus === "saved"
              ? "bg-[#34C759]/[0.05] border-[#34C759]/40 focus:border-[#007AFF] focus:ring-[#007AFF]/20"
              : isDirty
              ? "bg-[#007AFF]/[0.05] hover:bg-[#007AFF]/[0.08] border-[#007AFF]/45 focus:border-[#007AFF] focus:ring-[#007AFF]/20"
              : "bg-[#767680]/[0.06] hover:bg-[#767680]/[0.1] border-black/[0.06] focus:border-[#007AFF] focus:ring-[#007AFF]/20"
          }`}
        />

        <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
          {saveStatus === "saving" ? (
            <span
              className="p-0.5 text-[#007AFF]"
              title="กำลังบันทึกลง Google Sheets..."
              aria-label="กำลังบันทึก"
            >
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            </span>
          ) : saveStatus === "error" ? (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                onCommit(value.trim(), true);
              }}
              className="p-0.5 text-[#FF3B30] hover:bg-[#FF3B30]/10 rounded-md transition-colors cursor-pointer"
              title={saveError ? `บันทึกไม่สำเร็จ: ${saveError} (คลิกเพื่อลองใหม่)` : "บันทึกไม่สำเร็จ คลิกเพื่อลองใหม่"}
              aria-label="บันทึกไม่สำเร็จ คลิกเพื่อลองใหม่"
            >
              <AlertCircle className="w-3.5 h-3.5" />
            </button>
          ) : isDirty ? (
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => {
                e.preventDefault();
                setIsOpen(false);
                setBrowseAll(false);
                setTooltip(null);
                onCommit(value.trim(), false);
              }}
              className="p-1 bg-[#007AFF] hover:bg-[#0066D6] text-white rounded-lg transition-colors cursor-pointer shadow-2xs"
              title="กดเพื่อบันทึกช่องนี้ลง Google Sheets ทันที"
              aria-label="บันทึก Products ช่องนี้"
            >
              <Check className="w-3 h-3" />
            </button>
          ) : saveStatus === "saved" ? (
            <span
              className="p-0.5 text-[#34C759]"
              title="บันทึกลง Google Sheets เรียบร้อยแล้ว"
              aria-label="บันทึกแล้ว"
            >
              <Check className="w-3.5 h-3.5" />
            </span>
          ) : null}

          <button
            type="button"
            tabIndex={-1}
            onMouseDown={(e) => {
              e.preventDefault();
              setTooltip(null);
              if (isOpen && browseAll) {
                setIsOpen(false);
                setBrowseAll(false);
              } else {
                inputRef.current?.focus();
                setBrowseAll(true);
                setIsOpen(true);
                setActiveIndex(-1);
              }
            }}
            className="p-0.5 text-[#8E8E93] hover:text-[#1C1C1E] hover:bg-black/[0.05] rounded-md transition-colors cursor-pointer"
            title={
              totalCatalogCount > 0
                ? `แสดงรายชื่อ Products ที่เคยบันทึก (${totalCatalogCount} รายการ)`
                : "แสดงรายชื่อ Products"
            }
            aria-label="เปิดรายชื่อ Products"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                isOpen ? "rotate-180 text-[#007AFF]" : ""
              }`}
            />
          </button>
        </div>
      </div>

      {isOpen &&
        coords &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={portalRef}
            id={listboxId}
            role="listbox"
            aria-label={`ตัวเลือก Products สำหรับหมวด ${category}`}
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onMouseLeave={() => setTooltip(null)}
            style={{
              position: "fixed",
              top: coords.top,
              bottom: coords.bottom,
              left: coords.left,
              width: coords.width,
              maxHeight: coords.maxHeight,
            }}
            className="z-50 overflow-y-auto bg-white/95 backdrop-blur-2xl border border-black/[0.08] rounded-xl shadow-[0_12px_32px_rgba(0,0,0,0.14)] p-1.5 text-xs"
          >
            {matchedCategory.length > 0 && (
              <div>
                <div className="px-2 py-1 text-[10px] font-semibold text-[#8E8E93] flex items-center justify-between">
                  <span className="truncate">หมวด {category}</span>
                  <span className="text-[10px] font-mono text-[#007AFF] bg-[#007AFF]/10 px-1.5 py-0.2 rounded-full">
                    {matchedCategory.length}
                  </span>
                </div>
                {matchedCategory.map((opt, idx) => {
                  const isActive = idx === activeIndex;
                  const isCurrent = opt.toLowerCase() === queryLower;
                  return (
                    <button
                      key={`cat-${opt}`}
                      id={`${listboxId}-opt-${idx}`}
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      title={opt}
                      aria-selected={isActive || isCurrent}
                      onMouseEnter={() => {
                        setActiveIndex(idx);
                        showTooltipIfTruncated(optionTextRefs.current[idx], optionRefs.current[idx], opt);
                      }}
                      onMouseLeave={() => setTooltip(null)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(opt);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        isActive
                          ? "bg-[#007AFF]/12 text-[#0066D6] font-semibold"
                          : isCurrent
                          ? "bg-[#34C759]/10 text-[#1C1C1E] font-semibold"
                          : "text-[#1C1C1E] hover:bg-black/[0.04]"
                      }`}
                    >
                      <span
                        ref={(el) => {
                          optionTextRefs.current[idx] = el;
                        }}
                        className="truncate min-w-0 flex-1"
                      >
                        {renderHighlightedMatch(opt, effectiveQuery)}
                      </span>
                      {isCurrent && <Check className="w-3 h-3 text-[#34C759] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {matchedOther.length > 0 && (
              <div className={matchedCategory.length > 0 ? "mt-1 pt-1 border-t border-[#FF3B30]/20" : ""}>
                <div className="px-2 py-1 text-[10px] font-semibold text-[#D70015] flex items-center justify-between gap-1.5">
                  <span className="inline-flex items-center gap-1.5 truncate">
                    <span className="w-1.5 h-1.5 rounded-full bg-[#FF3B30] shrink-0" />
                    <span className="truncate">
                      {matchedCategory.length > 0
                        ? "จากหมวดอื่น"
                        : "จากหมวดอื่น (หมวดนี้ยังไม่เคยใช้)"}
                    </span>
                  </span>
                  <span className="text-[10px] font-mono text-[#D70015] bg-[#FF3B30]/12 px-1.5 py-0.2 rounded-full shrink-0">
                    {matchedOther.length}
                  </span>
                </div>
                {matchedOther.map((opt, relIdx) => {
                  const flatIdx = matchedCategory.length + relIdx;
                  const isActive = flatIdx === activeIndex;
                  const isCurrent = opt.toLowerCase() === queryLower;
                  return (
                    <button
                      key={`other-${opt}`}
                      id={`${listboxId}-opt-${flatIdx}`}
                      ref={(el) => {
                        optionRefs.current[flatIdx] = el;
                      }}
                      type="button"
                      role="option"
                      title={opt}
                      aria-selected={isActive || isCurrent}
                      onMouseEnter={() => {
                        setActiveIndex(flatIdx);
                        showTooltipIfTruncated(optionTextRefs.current[flatIdx], optionRefs.current[flatIdx], opt);
                      }}
                      onMouseLeave={() => setTooltip(null)}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        handleSelectOption(opt);
                      }}
                      className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                        isActive
                          ? "bg-[#FF3B30]/14 text-[#D70015] font-semibold"
                          : isCurrent
                          ? "bg-[#FF3B30]/10 text-[#D70015] font-semibold"
                          : "text-[#D70015] hover:bg-[#FF3B30]/[0.08]"
                      }`}
                    >
                      <span
                        ref={(el) => {
                          optionTextRefs.current[flatIdx] = el;
                        }}
                        className="truncate min-w-0 flex-1"
                      >
                        {renderHighlightedMatch(opt, effectiveQuery, "red")}
                      </span>
                      {isCurrent && <Check className="w-3 h-3 text-[#D70015] shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}

            {flatOptions.length === 0 && (
              <div className="px-2.5 py-2 text-[11px] text-[#8E8E93] text-center">
                {queryTrimmed
                  ? `พิมพ์เสร็จแล้วกดปุ่มบันทึกเพื่อส่ง "${queryTrimmed}"`
                  : "ยังไม่มีรายการโปรดักส์ พิมพ์ชื่อใหม่ได้เลย"}
              </div>
            )}
          </div>,
          document.body
        )}

      {tooltip &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            aria-hidden="true"
            style={{
              position: "fixed",
              top: tooltip.top,
              bottom: tooltip.bottom,
              left: tooltip.left,
            }}
            className="z-[60] pointer-events-none bg-[#1C1C1E]/95 text-white text-xs font-medium px-3 py-1.5 rounded-xl shadow-[0_8px_24px_rgba(0,0,0,0.22)] border border-white/10 max-w-[320px] break-words leading-snug"
          >
            {tooltip.text}
          </div>,
          document.body
        )}
    </div>
  );
}
