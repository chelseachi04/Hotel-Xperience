import { useState, useEffect, useMemo } from 'react';
import { Maximize2 } from 'lucide-react';
import './ExpandableGalleryAccordion.css';

/**
 * Interactive expandable horizontal image accordion.
 * All panels start with equal dimensions while designating an initial active item.
 * Clicking/tapping any panel smoothly widens it and shrinks sibling panels.
 */
export default function ExpandableGalleryAccordion({
  images = [],
  onInspectImage = null,
  chunkSize = 4,
  variant = 'gallery',
  footerAction = null,
}) {
  // activeIndex tracks the currently active image (starts at 0);
  // hasExpanded keeps initial panel widths equal until user interaction.
  const [activeIndex, setActiveIndex] = useState(0);
  const [hasExpanded, setHasExpanded] = useState(false);

  // Reset to initial equal-width state with first image active when filter/list changes
  useEffect(() => {
    setActiveIndex(0);
    setHasExpanded(false);
  }, [images.length, images[0]?.url]);

  const rows = useMemo(() => {
    if (!Array.isArray(images) || images.length === 0) return [];
    const safeSize = Math.max(1, chunkSize);
    const result = [];
    for (let i = 0; i < images.length; i += safeSize) {
      result.push(
        images.slice(i, i + safeSize).map((item, offset) => ({
          ...item,
          globalIndex: i + offset,
        }))
      );
    }
    return result;
  }, [images, chunkSize]);

  if (rows.length === 0) return null;

  const handleSelect = (idx) => {
    setActiveIndex(idx);
    setHasExpanded(true);
  };

  return (
    <div className={`hx-accordion-group hx-accordion-group--${variant}`}>
      {rows.map((row, rowIdx) => {
        const rowHasExpanded = hasExpanded && row.some((item) => item.globalIndex === activeIndex);
        return (
          <div
            key={`accordion-row-${rowIdx}`}
            className={`hx-accordion ${rowHasExpanded ? 'hx-accordion--has-expanded' : ''}`}
            role="tablist"
            aria-label="Hotel photo accordion"
          >
            {row.map((item) => {
              const idx = item.globalIndex;
              const isActive = idx === activeIndex;
              const isExpanded = hasExpanded && isActive;
              const isShrunk = rowHasExpanded && !isExpanded;

              return (
                <div
                  key={item.id ?? `${idx}-${item.url}`}
                  role="tab"
                  tabIndex={0}
                  aria-selected={isActive}
                  aria-label={item.caption || `Gallery photo ${idx + 1}`}
                  className={[
                    'hx-accordion__item',
                    isActive ? 'hx-accordion__item--active' : '',
                    isExpanded ? 'hx-accordion__item--expanded' : '',
                    isShrunk ? 'hx-accordion__item--shrunk' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  onClick={() => handleSelect(idx)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      handleSelect(idx);
                    }
                  }}
                >
                  <img
                    src={item.url}
                    alt={item.caption || `Hotel photo ${idx + 1}`}
                    className="hx-accordion__img"
                    loading={idx < 4 ? 'eager' : 'lazy'}
                  />

                  <div className="hx-accordion__scrim" />

                  {/* Initial / active subtle badge */}
                  {item.category && (
                    <span className="hx-accordion__category">{item.category}</span>
                  )}

                  {/* Caption + optional full-screen lightbox trigger */}
                  <div className="hx-accordion__meta">
                    {item.caption && (
                      <p className="hx-accordion__caption">{item.caption}</p>
                    )}
                    {onInspectImage && (
                      <button
                        type="button"
                        className="hx-accordion__inspect-btn"
                        onClick={(e) => {
                          e.stopPropagation();
                          onInspectImage(idx);
                        }}
                        aria-label={`Open full view: ${item.caption || `Photo ${idx + 1}`}`}
                      >
                        <Maximize2 size={13} />
                        <span>Full View</span>
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        );
      })}

      {footerAction && (
        <div className="hx-accordion__footer">
          {footerAction}
        </div>
      )}
    </div>
  );
}
