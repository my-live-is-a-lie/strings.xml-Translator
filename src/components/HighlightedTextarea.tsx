import { debugIgnored } from '../utils/debug';
import React, {
  useRef,
  useImperativeHandle,
  forwardRef,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
  useCallback,
} from 'react';

export interface HighlightedTextareaProps
  extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  value: string;
  containerClassName?: string;
  backdropClassName?: string;
  enableSwipeResize?: boolean;
  resetKey?: string | number;
  onExpandedChange?: (isExpanded: boolean) => void;
  onValueChange?: (newValue: string) => void;
  /** Grey completion shown right after the text (word prediction). */
  ghostText?: string;
  /**
   * Tapping the empty space below the text appends a newline (a fast way to start a new line
   * in a normal translation box). Off for the ICU branch fields: a line break inside a clause
   * body counts against the line-break save gate, so that tap produced an unsavable string the
   * user could not explain.
   */
  enableEmptySpaceTap?: boolean;
  /**
   * Hide the ↵ line-break indicators. Used by the ICU raw view: there the line breaks are the
   * XML pretty-print formatting, which we hide so the original formatting can't be seen as
   * editable content. Real line breaks (plain editor, clause fields) keep their ↵ mark.
   */
  suppressLineBreakIndicators?: boolean;
  /**
   * Protect printf-style placeholders (%1$s, %.2f, ...) and simple ICU variable references
   * ({count}) as atomic chips: shown as solid tokens, not editable, and Backspace/Delete
   * removes the whole token as one unit.
   */
  protectPlaceholders?: boolean;
  /** Also protect a bare # (the quantity marker inside plural clause bodies). */
  protectHash?: boolean;
}

import {
  RearrangeHistory,
  computeRearrangeStates,
  getTextContentHeight,
  handleAtomicTokenKeyDown,
  PRINTF_TOKEN_SOURCE,
  ICU_VAR_TOKEN_SOURCE,
  renderContentWithWhitespaceIndicators,
} from './highlightedTextareaHelpers';


export const HighlightedTextarea = forwardRef<HTMLTextAreaElement, HighlightedTextareaProps>(
  (
    {
      value,
      dir = 'ltr',
      className = '',
      containerClassName = '',
      backdropClassName = '',
      enableSwipeResize = true,
      resetKey,
      onExpandedChange,
      onValueChange,
      ghostText,
      enableEmptySpaceTap = true,
      suppressLineBreakIndicators = false,
      protectPlaceholders = false,
      protectHash = false,
      onScroll,
      style,
      ...props
    },
    ref
  ) => {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);
    const backdropRef = useRef<HTMLDivElement | null>(null);
    const lastDragEndTimeRef = useRef<number>(0);
    const lastHandledTapTimeRef = useRef<number>(0);

    // Combined atomic-token pattern for placeholder protection (chips + atomic delete).
    const tokenRe = useMemo<RegExp | null>(() => {
      if (!protectPlaceholders && !protectHash) return null;
      const parts: string[] = [];
      if (protectPlaceholders) parts.push(PRINTF_TOKEN_SOURCE, ICU_VAR_TOKEN_SOURCE);
      if (protectHash) parts.push('#');
      return new RegExp(`(?:${parts.join('|')})`, 'g');
    }, [protectPlaceholders, protectHash]);

    // Characters Weblate has no glyph for (the bidi and zero-width controls) get a short label, and the label
    // needs room of its own: a lane reserved above the text so it never lands on the characters or the letters.
    const hasInvisibleMarkers = /[\u00A0\u00AD\u1680\u2000-\u200F\u202A-\u202F\u205F\u3000\t]/.test(value);
    // Markers that sit close together need more than the two base lanes, so the lane depth follows what the
    // measured badges actually need (see the layout effect below).
    const [extraLanes, setExtraLanes] = useState(0);
    const labelLane = hasInvisibleMarkers ? 40 + 18 * extraLanes : 0;

    const [isExpanded, setIsExpanded] = useState(false);
    const [isDragging, setIsDragging] = useState(false);

    const naturalHeightRef = useRef<number>(48);
    const expandedHeightRef = useRef<number | null>(null);
    const isExpandedRef = useRef<boolean>(false);

    // Rearrange empty lines tracking
    const rearrangeHistoryRef = useRef<RearrangeHistory | null>(null);
    const isRearrangeDraggingRef = useRef<boolean>(false);

    // Keep ref in sync with state
    useEffect(() => {
      isExpandedRef.current = isExpanded;
    }, [isExpanded]);

    useImperativeHandle(ref, () => textareaRef.current as HTMLTextAreaElement);

    // Stack the marker badges so two never touch: walk them left to right and give each the lowest lane whose
    // last badge ends before this one starts. Measured rather than derived from the marker order, because badge
    // widths ("ZWNJ" is four glyphs) have nothing to do with the width of the character they sit over.
    useLayoutEffect(() => {
      const root = backdropRef.current;
      if (!root) return;
      const badges = Array.from(root.querySelectorAll<HTMLElement>('[data-marker-badge]'));
      if (!badges.length) {
        if (extraLanes !== 0) setExtraLanes(0);
        return;
      }
      const items = badges
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { el, left: r.left, right: r.right };
        })
        .sort((a, b) => a.left - b.left);
      const laneRight: number[] = [];
      let deepestLane = 0;
      for (const item of items) {
        let lane = 0;
        while (laneRight[lane] !== undefined && item.left < laneRight[lane] + 3) lane++;
        laneRight[lane] = item.right;
        if (lane > deepestLane) deepestLane = lane;
        item.el.style.bottom = `calc(100% + ${4 + 18 * lane}px)`;
      }
      const needed = Math.max(0, deepestLane - 1);
      if (needed !== extraLanes) setExtraLanes(needed);
    }, [value, dir, extraLanes]);

    // Reset when resetKey (e.g. string item ID) changes
    useEffect(() => {
      if (resetKey !== undefined) {
        setIsExpanded(false);
        isExpandedRef.current = false;
        expandedHeightRef.current = null;
        rearrangeHistoryRef.current = null;
        isRearrangeDraggingRef.current = false;
        if (textareaRef.current) {
          textareaRef.current.style.minHeight = '';
        }
      }
    }, [resetKey]);

    // If value changes externally (user typed, pasted, clicked insert buttons) outside our rearrange gesture,
    // clear rearrange history so swiping down won't bring old original position back
    useEffect(() => {
      const hist = rearrangeHistoryRef.current;
      if (hist && !isRearrangeDraggingRef.current) {
        if (value !== hist.states[hist.currentIndex]) {
          rearrangeHistoryRef.current = null;
        }
      }
    }, [value]);

    const handleScroll = (e: React.UIEvent<HTMLTextAreaElement>) => {
      if (backdropRef.current) {
        backdropRef.current.scrollTop = e.currentTarget.scrollTop;
        backdropRef.current.scrollLeft = e.currentTarget.scrollLeft;
      }
      onScroll?.(e);
    };

    useEffect(() => {
      if (textareaRef.current && backdropRef.current) {
        backdropRef.current.scrollTop = textareaRef.current.scrollTop;
        backdropRef.current.scrollLeft = textareaRef.current.scrollLeft;
      }
    }, [value]);

    // Allows typing on a new line when the input box is expanded by tapping the empty space below text
    const handleEmptyLineTap = useCallback(
      (clientX: number, clientY: number) => {
        if (!isExpandedRef.current) return;
        if (Date.now() - lastDragEndTimeRef.current < 400) return;
        if (Date.now() - lastHandledTapTimeRef.current < 300) return;

        const ta = textareaRef.current;
        if (!ta) return;

        // If the textarea is empty, focus at start without adding blank lines
        if (!value) {
          ta.focus();
          ta.setSelectionRange(0, 0);
          return;
        }

        const rect = ta.getBoundingClientRect();
        const clickY = clientY - rect.top;

        const computed = window.getComputedStyle(ta);
        const padTop = parseFloat(computed.paddingTop) || 8;
        const textH = getTextContentHeight(ta, value);
        const textBottom = padTop + textH;

        // Only act if the user tapped in the empty space below existing text content
        if (clickY > textBottom + 6) {
          lastHandledTapTimeRef.current = Date.now();

          // Append at most ONE newline so cursor moves to the new line without creating huge empty gaps
          const nextVal = value.endsWith('\n') ? value : value + '\n';

          if (nextVal !== value) {
            onValueChange?.(nextVal);
          }

          requestAnimationFrame(() => {
            if (ta) {
              ta.focus();
              const pos = nextVal.length;
              ta.setSelectionRange(pos, pos);
              // Ensure existing text stays completely visible at top
              if (ta.scrollHeight <= ta.clientHeight) {
                ta.scrollTop = 0;
              }
            }
          });
        }
      },
      [value, onValueChange]
    );

    // Restore normal height helper
    const restoreNormalHeight = useCallback(() => {
      const ta = textareaRef.current;
      if (!ta) return;
      const natH = naturalHeightRef.current || 48;
      ta.style.transition =
        'height 0.22s cubic-bezier(0.16, 1, 0.3, 1), min-height 0.22s cubic-bezier(0.16, 1, 0.3, 1)';
      ta.style.height = `${natH}px`;
      ta.style.minHeight = '';
      setIsExpanded(false);
      isExpandedRef.current = false;
      expandedHeightRef.current = null;
      onExpandedChange?.(false);
      setTimeout(() => {
        if (ta) ta.style.transition = '';
      }, 240);
    }, [onExpandedChange]);

    // Expand helper
    const expandInputHeight = useCallback(
      (customH?: number) => {
        const ta = textareaRef.current;
        if (!ta) return;
        naturalHeightRef.current = ta.offsetHeight;
        const targetH = customH || Math.max(ta.offsetHeight + 95, 145);
        ta.style.transition =
          'height 0.22s cubic-bezier(0.16, 1, 0.3, 1), min-height 0.22s cubic-bezier(0.16, 1, 0.3, 1)';
        ta.style.height = `${targetH}px`;
        ta.style.minHeight = `${targetH}px`;
        setIsExpanded(true);
        isExpandedRef.current = true;
        expandedHeightRef.current = targetH;
        onExpandedChange?.(true);
        setTimeout(() => {
          if (ta) ta.style.transition = '';
        }, 240);
      },
      [onExpandedChange]
    );

    // Native touch event listeners to handle tap + swipe down to extend & tap + swipe up to restore
    useEffect(() => {
      if (!enableSwipeResize) return;

      const container = containerRef.current;
      if (!container) return;

      let startY = 0;
      let startX = 0;
      let startTime = 0;
      let activeGesture: 'none' | 'rearrange' | 'resize' = 'none';
      let activeDragStartIdx = 0;
      let startHeight = 0;
      let natHeight = 48;
      // Height resizing is only allowed for a gesture that started on the pill itself, never on the box edges
      let onHandle = false;

      const onTouchStart = (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        startY = touch.clientY;
        startX = touch.clientX;
        startTime = Date.now();
        activeGesture = 'none';
        onHandle = e.target instanceof Element && !!e.target.closest('[data-resize-handle]');
        isRearrangeDraggingRef.current = false;

        const ta = textareaRef.current;
        if (!ta) return;

        startHeight = ta.offsetHeight;
        if (!isExpandedRef.current) {
          natHeight = ta.offsetHeight;
          naturalHeightRef.current = natHeight;
        } else {
          natHeight = naturalHeightRef.current || 48;
        }

        // Initialize or validate rearrange history
        const curVal = ta.value ?? value ?? '';
        let hist = rearrangeHistoryRef.current;
        if (hist && hist.states[hist.currentIndex] !== curVal) {
          hist = null;
          rearrangeHistoryRef.current = null;
        }
        if (!hist) {
          const states = computeRearrangeStates(curVal);
          if (states.length > 1) {
            hist = { states, currentIndex: 0 };
            rearrangeHistoryRef.current = hist;
          }
        }
      };

      const onTouchMove = (e: TouchEvent) => {
        if (e.touches.length !== 1) return;
        const touch = e.touches[0];
        const deltaY = touch.clientY - startY;
        const deltaX = touch.clientX - startX;
        const absY = Math.abs(deltaY);
        const absX = Math.abs(deltaX);

        // Don't hijack if user held finger for a long press (text selection)
        if (Date.now() - startTime > 450 && activeGesture === 'none') {
          return;
        }

        // A box limited to a window (to stay above the keyboard) scrolls its own text: no resize/rearrange gestures
        if (activeGesture === 'none' && textareaRef.current?.style.maxHeight) return;

        if (activeGesture === 'none') {
          // Detect clear vertical swipe
          if (absY > 7 && absY > absX * 1.05) {
            const hist = rearrangeHistoryRef.current;
            const canMoveUp = !onHandle && hist && hist.currentIndex < hist.states.length - 1;
            const canRestoreDown = !onHandle && hist && hist.currentIndex > 0;

            if (deltaY < -5 && canMoveUp) {
              // Swipe UP: move bottom text up to empty new line
              activeGesture = 'rearrange';
              activeDragStartIdx = hist.currentIndex;
              isRearrangeDraggingRef.current = true;
            } else if (deltaY > 5 && canRestoreDown) {
              // Swipe DOWN: restore each text back to original position one by one
              activeGesture = 'rearrange';
              activeDragStartIdx = hist.currentIndex;
              isRearrangeDraggingRef.current = true;
            } else if (onHandle && !isExpandedRef.current && deltaY > 5) {
              // Not expanded and swiping DOWN: start extending!
              // A box that is already tall because of its text has no use for more height: the swipe scrolls the page.
              if (natHeight < window.innerHeight * 0.35) {
                activeGesture = 'resize';
                setIsDragging(true);
              }
            } else if (onHandle && isExpandedRef.current && deltaY < -5) {
              // Already expanded and swiping UP: start collapsing back!
              // A box that is already tall because of its text has nothing worth collapsing: the swipe scrolls the page.
              const tallBox = natHeight >= window.innerHeight * 0.35;
              if (!tallBox && (!textareaRef.current || textareaRef.current.scrollTop <= 5)) {
                activeGesture = 'resize';
                setIsDragging(true);
              }
            } else if (onHandle && isExpandedRef.current && deltaY > 5) {
              // Already expanded and swiping DOWN further (not when the box is already tall: scroll the page)
              if (natHeight < window.innerHeight * 0.35) {
                activeGesture = 'resize';
                setIsDragging(true);
              }
            }
          }
        }

        if (activeGesture === 'rearrange') {
          if (e.cancelable) {
            e.preventDefault();
          }
          const hist = rearrangeHistoryRef.current;
          if (!hist) return;

          const STEP_PX = 24; // 24px per line transition
          let targetIdx = activeDragStartIdx;

          if (deltaY < 0) {
            // Swiping UP: move bottom text up to empty new line
            const distUp = -deltaY;
            const steps = Math.floor(Math.max(0, distUp - 4) / STEP_PX);
            targetIdx = Math.min(hist.states.length - 1, activeDragStartIdx + steps);
          } else {
            // Swiping DOWN: restore each text back to original position one by one based on swipe down distance
            const distDown = deltaY;
            const steps = Math.floor(Math.max(0, distDown - 4) / STEP_PX);
            targetIdx = Math.max(0, activeDragStartIdx - steps);
          }

          if (targetIdx !== hist.currentIndex) {
            hist.currentIndex = targetIdx;
            const nextVal = hist.states[targetIdx];
            const ta = textareaRef.current;
            if (ta) {
              ta.value = nextVal;
            }
            onValueChange?.(nextVal);
            if (window.navigator?.vibrate) {
              try {
                window.navigator.vibrate(10);
              } catch (err) {
        debugIgnored('haptics', err);
      }
            }
          }
        } else if (activeGesture === 'resize') {
          if (e.cancelable) {
            e.preventDefault();
          }
          const ta = textareaRef.current;
          if (!ta) return;

          ta.style.transition = 'none';

          const minH = natHeight;
          const maxH = Math.min(window.innerHeight * 0.65, 420);
          const currentH = Math.min(maxH, Math.max(minH, startHeight + deltaY));

          ta.style.height = `${currentH}px`;
          ta.style.minHeight = `${currentH}px`;
        }
      };

      const onTouchEnd = (e: TouchEvent) => {
        if (activeGesture === 'rearrange') {
          const hist = rearrangeHistoryRef.current;
          if (hist) {
            const touchDuration = Date.now() - startTime;
            const touch = e.changedTouches[0];
            const deltaY = touch ? touch.clientY - startY : 0;

            // Quick flick gestures
            if (touchDuration < 280) {
              if (deltaY <= -18 && hist.currentIndex < hist.states.length - 1) {
                const nextIdx = Math.min(
                  hist.states.length - 1,
                  Math.max(hist.currentIndex, activeDragStartIdx + 1)
                );
                if (nextIdx !== hist.currentIndex) {
                  hist.currentIndex = nextIdx;
                  const nextVal = hist.states[nextIdx];
                  if (textareaRef.current) textareaRef.current.value = nextVal;
                  onValueChange?.(nextVal);
                  if (window.navigator?.vibrate) {
                    try {
                      window.navigator.vibrate(12);
                    } catch (err) {
        debugIgnored('haptics', err);
      }
                  }
                }
              } else if (deltaY >= 18 && hist.currentIndex > 0) {
                const nextIdx = Math.max(
                  0,
                  Math.min(hist.currentIndex, activeDragStartIdx - 1)
                );
                if (nextIdx !== hist.currentIndex) {
                  hist.currentIndex = nextIdx;
                  const nextVal = hist.states[nextIdx];
                  if (textareaRef.current) textareaRef.current.value = nextVal;
                  onValueChange?.(nextVal);
                  if (window.navigator?.vibrate) {
                    try {
                      window.navigator.vibrate(12);
                    } catch (err) {
        debugIgnored('haptics', err);
      }
                  }
                }
              }
            }
          }

          isRearrangeDraggingRef.current = false;
          lastDragEndTimeRef.current = Date.now();
          activeGesture = 'none';
          return;
        }

        if (activeGesture !== 'resize') {
          return;
        }

        activeGesture = 'none';
        setIsDragging(false);
        lastDragEndTimeRef.current = Date.now();

        const touchDuration = Date.now() - startTime;
        const touch = e.changedTouches[0];
        const deltaY = touch ? touch.clientY - startY : 0;
        const ta = textareaRef.current;
        if (!ta) return;

        ta.style.transition =
          'height 0.22s cubic-bezier(0.16, 1, 0.3, 1), min-height 0.22s cubic-bezier(0.16, 1, 0.3, 1)';

        if (!isExpandedRef.current) {
          // Was not expanded: did user swipe down?
          if (deltaY >= 25 || (deltaY >= 14 && touchDuration < 280)) {
            // Extend down!
            const finalH = Math.max(
              natHeight + 60,
              Math.min(window.innerHeight * 0.65, startHeight + deltaY)
            );
            ta.style.height = `${finalH}px`;
            ta.style.minHeight = `${finalH}px`;
            setIsExpanded(true);
            isExpandedRef.current = true;
            expandedHeightRef.current = finalH;
            onExpandedChange?.(true);
          } else {
            // Drag was too small, snap back to normal
            ta.style.height = `${natHeight}px`;
            ta.style.minHeight = '';
            setIsExpanded(false);
            isExpandedRef.current = false;
            expandedHeightRef.current = null;
            onExpandedChange?.(false);
          }
        } else {
          // Was already expanded: did user swipe up?
          if (deltaY <= -20 || (deltaY <= -12 && touchDuration < 280)) {
            // Bring it back to normal width/height!
            ta.style.height = `${natHeight}px`;
            ta.style.minHeight = '';
            setIsExpanded(false);
            isExpandedRef.current = false;
            expandedHeightRef.current = null;
            onExpandedChange?.(false);
          } else if (deltaY > 20) {
            // Dragged even further down
            const finalH = Math.min(window.innerHeight * 0.65, startHeight + deltaY);
            ta.style.height = `${finalH}px`;
            ta.style.minHeight = `${finalH}px`;
            expandedHeightRef.current = finalH;
          } else {
            // Snap back to saved expanded height
            const currentExpH = expandedHeightRef.current || startHeight;
            ta.style.height = `${currentExpH}px`;
            ta.style.minHeight = `${currentExpH}px`;
          }
        }

        setTimeout(() => {
          if (ta) ta.style.transition = '';
        }, 240);
      };

      container.addEventListener('touchstart', onTouchStart, { passive: true });
      container.addEventListener('touchmove', onTouchMove, { passive: false });
      container.addEventListener('touchend', onTouchEnd, { passive: true });
      container.addEventListener('touchcancel', onTouchEnd, { passive: true });

      return () => {
        container.removeEventListener('touchstart', onTouchStart);
        container.removeEventListener('touchmove', onTouchMove);
        container.removeEventListener('touchend', onTouchEnd);
        container.removeEventListener('touchcancel', onTouchEnd);
      };
    }, [enableSwipeResize, onExpandedChange, value, onValueChange]);

    // Handle mouse drag / click on the bottom handle
    const handleHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
      // For mouse interactions on the handle
      if (e.pointerType !== 'mouse') return;
      e.currentTarget.setPointerCapture(e.pointerId);

      const startY = e.clientY;
      const startTime = Date.now();
      const ta = textareaRef.current;
      if (!ta) return;

      const startHeight = ta.offsetHeight;
      const natHeight = isExpandedRef.current ? naturalHeightRef.current : startHeight;
      let dragged = false;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const deltaY = moveEvent.clientY - startY;
        if (Math.abs(deltaY) > 4) {
          dragged = true;
          setIsDragging(true);
          ta.style.transition = 'none';
          const maxH = Math.min(window.innerHeight * 0.65, 420);
          const currentH = Math.min(maxH, Math.max(natHeight, startHeight + deltaY));
          ta.style.height = `${currentH}px`;
          ta.style.minHeight = `${currentH}px`;
        }
      };

      const onPointerUp = (upEvent: PointerEvent) => {
        window.removeEventListener('pointermove', onPointerMove);
        window.removeEventListener('pointerup', onPointerUp);
        window.removeEventListener('pointercancel', onPointerUp);
        setIsDragging(false);
        lastDragEndTimeRef.current = Date.now();

        const deltaY = upEvent.clientY - startY;
        const duration = Date.now() - startTime;

        if (!dragged || (Math.abs(deltaY) < 6 && duration < 300)) {
          // Simple click on handle: toggle expand/restore
          if (isExpandedRef.current) {
            restoreNormalHeight();
          } else {
            expandInputHeight();
          }
          return;
        }

        ta.style.transition =
          'height 0.22s cubic-bezier(0.16, 1, 0.3, 1), min-height 0.22s cubic-bezier(0.16, 1, 0.3, 1)';

        if (!isExpandedRef.current) {
          if (deltaY >= 20) {
            const finalH = Math.max(natHeight + 60, startHeight + deltaY);
            ta.style.height = `${finalH}px`;
            ta.style.minHeight = `${finalH}px`;
            setIsExpanded(true);
            isExpandedRef.current = true;
            expandedHeightRef.current = finalH;
            onExpandedChange?.(true);
          } else {
            ta.style.height = `${natHeight}px`;
            ta.style.minHeight = '';
            setIsExpanded(false);
            isExpandedRef.current = false;
            expandedHeightRef.current = null;
            onExpandedChange?.(false);
          }
        } else {
          if (deltaY <= -15) {
            restoreNormalHeight();
          } else if (deltaY > 15) {
            const finalH = Math.min(window.innerHeight * 0.65, startHeight + deltaY);
            ta.style.height = `${finalH}px`;
            ta.style.minHeight = `${finalH}px`;
            expandedHeightRef.current = finalH;
          } else {
            const currentExpH = expandedHeightRef.current || startHeight;
            ta.style.height = `${currentExpH}px`;
            ta.style.minHeight = `${currentExpH}px`;
          }
        }

        setTimeout(() => {
          if (ta) ta.style.transition = '';
        }, 240);
      };

      window.addEventListener('pointermove', onPointerMove);
      window.addEventListener('pointerup', onPointerUp);
      // A cancelled pointer (e.g. the browser takes over the gesture) must end the drag too
      window.addEventListener('pointercancel', onPointerUp);
    };

    const effectiveTextareaClass = isExpanded
      ? className.replace(/\boverflow-hidden\b/g, '').trim() + ' overflow-y-auto'
      : className;

    return (
      <div
        ref={containerRef}
        className={`relative w-full rounded-xl bg-slate-100 dark:bg-[#0E121A] overflow-hidden group/inputbox select-text ${containerClassName}`}
      >
        {/* Real interactive textarea */}
        <textarea
          ref={textareaRef}
          dir={dir}
          value={value}
          onScroll={handleScroll}
          onClick={(e) => {
            if (enableEmptySpaceTap) handleEmptyLineTap(e.clientX, e.clientY);
            props.onClick?.(e);
          }}
          onChange={(e) => {
            // When user edits text, clear rearrange history so swiping down won't restore
            if (!isRearrangeDraggingRef.current) {
              rearrangeHistoryRef.current = null;
            }
            props.onChange?.(e);
          }}
          onKeyDown={(e) => {
            if (tokenRe && handleAtomicTokenKeyDown(e, tokenRe)) return;
            if (!isRearrangeDraggingRef.current) {
              if (
                e.key === 'Backspace' ||
                e.key === 'Delete' ||
                e.key === 'Enter' ||
                (e.key.length === 1 && !e.ctrlKey && !e.metaKey)
              ) {
                rearrangeHistoryRef.current = null;
              }
            }
            props.onKeyDown?.(e);
          }}
          style={{
            ...style,
            marginTop: labelLane || undefined,
            backgroundColor: 'transparent',
          }}
          className={`relative z-10 w-full app-editor-font ${effectiveTextareaClass}`}
          {...props}
        />

        {/* High-visibility overlay on top (z-20 pointer-events-none so all typing/clicks pass through to textarea) */}
        <div
          ref={backdropRef}
          aria-hidden="true"
          dir={dir}
          className={`absolute inset-0 pointer-events-none select-none z-20 font-sans app-editor-font whitespace-pre-wrap break-words overflow-hidden ${backdropClassName}`}
          style={{
            wordBreak: 'break-word',
            overflowWrap: 'break-word',
            // Push the drawn text down by the reserved lane with padding, not by moving the whole overlay down:
            // the overlay clips its own content (overflow-hidden), so an offset top cut every marker badge that
            // lives in the lane. With padding the lane stays inside the overlay and the badges are not clipped.
            paddingTop: labelLane || undefined,
          }}
        >
          <div className="w-full inline-block">
            {renderContentWithWhitespaceIndicators(value, suppressLineBreakIndicators, tokenRe)}
            {ghostText && (
              <span className="select-none whitespace-pre-wrap text-slate-400 dark:text-slate-500">{ghostText}</span>
            )}
            {value.endsWith('\n') && <br aria-hidden="true" />}
          </div>
        </div>

        {/* Swipe-to-extend / Swipe-up-to-collapse Bottom Indicator Bar */}
        {enableSwipeResize && (
          <div className="absolute bottom-0 inset-x-0 h-3.5 z-30 flex justify-center pointer-events-none">
          <div
            data-resize-handle
            onPointerDown={handleHandlePointerDown}
            onClick={(e) => {
              e.stopPropagation();
              if (isExpanded) {
                restoreNormalHeight();
              } else {
                expandInputHeight();
              }
            }}
            title={
              isExpanded
                ? 'اسحب للأعلى أو انقر للاستعادة للحجم الطبيعي / Swipe up or tap to restore normal size'
                : 'اسحب للأسفل لتوسيع مربع الإدخال / Swipe down to extend input box'
            }
            className="pointer-events-auto w-24 h-3.5 flex items-center justify-center cursor-ns-resize select-none touch-none"
          >
            <div
              className={`h-[2.5px] rounded-full transition-all duration-200 ${
                isDragging
                  ? 'w-14 bg-slate-500 dark:bg-[#334155]'
                  : isExpanded
                    ? 'w-11 bg-slate-400 dark:bg-[#252E3E] group-hover/inputbox:bg-slate-500 dark:group-hover/inputbox:bg-[#323D50]'
                    : 'w-8 bg-slate-300 dark:bg-[#1E2633] group-hover/inputbox:bg-slate-400 dark:group-hover/inputbox:bg-[#252E3E] group-hover/inputbox:w-10'
              }`}
            />
          </div>
          </div>
        )}
      </div>
    );
  }
);

HighlightedTextarea.displayName = 'HighlightedTextarea';

