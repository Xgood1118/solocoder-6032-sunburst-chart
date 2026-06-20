import { select as d3Select } from 'd3-selection';
import { scaleLinear, scalePow } from 'd3-scale';
import { hierarchy as d3Hierarchy, partition as d3Partition } from 'd3-hierarchy';
import { arc as d3Arc } from 'd3-shape';
import { path as d3Path } from 'd3-path';
import { interpolate as d3Interpolate } from 'd3-interpolate';
import { transition as d3Transition } from 'd3-transition';
import Kapsule from 'kapsule';
import accessorFn from 'accessor-fn';
import Tooltip from 'float-tooltip';
import  { measureTextWidth, ellipsisText, wrapText, escapeHtml } from './text';

const TEXT_FONTSIZE = 12;
const TEXT_STROKE_WIDTH = 5;
const MAX_LABEL_LINES = 3;
const MIN_WRAP_FONTSIZE = 7;
const MIN_ARC_FOR_LABEL = 0.02; // minimum angular width ratio to show any label

export default Kapsule({

  props: {
    width: { default: window.innerWidth },
    height: { default: window.innerHeight },
    data: { onChange(_, state) { state.needsReparse = true }},
    children: { default: 'children', onChange(_, state) { state.needsReparse = true }},
    sort: { onChange(_, state) { state.needsReparse = true }},
    label: { default: d => d.name },
    labelOrientation: { default: 'auto' }, // angular, radial, auto
    size: { default: 'value', onChange(_, state) { state.needsReparse = true }},
    color: { default: d => 'lightgrey' },
    strokeColor: { default: d => 'white' },
    nodeClassName: {}, // Additional css classes to add on each slice node
    minSliceAngle: { default: .2 },
    maxLevels: {},
    excludeRoot: { default: false, onChange(_, state) { state.needsReparse = true }},
    centerRadius: { default: 0.1 },
    radiusScaleExponent: { default: 0.5 }, // radius decreases quadratically outwards to preserve area
    showLabels: { default: true },
    handleNonFittingLabel: {},
    labelWrapMode: { default: 'hide' }, // hide, truncate, wrap
    maxLabelLines: { default: MAX_LABEL_LINES },
    tooltipContent: { default: d => '', triggerUpdate: false },
    tooltipTitle: { default: null, triggerUpdate: false },
    showTooltip: { default: d => true, triggerUpdate: false},
    showSearch: { default: false },
    searchQuery: {
      default: '',
      triggerUpdate: false,
      onChange: function(val, state) {
        if (state.initialised && state.layoutData) {
          const query = val || '';
          state.searchResults = this._searchNodes(query);
          state.searchSelectedIdx = state.searchResults.length > 0 ? 0 : -1;
          if (state.searchInput) {
            state.searchInput.node().value = query;
          }
          this._updateSearchDropdown && this._updateSearchDropdown();
          this._updateHighlight && this._updateHighlight();
        }
      }
    },
    focusOnNode: {
      onChange: function(d, state) {
        if (d && state.initialised) {
          moveStackToFront(d.__dataNode);
        }

        function moveStackToFront(elD) {
          state.svg.selectAll('.slice').filter(d => d === elD)
            .each(function(d) {
              this.parentNode.appendChild(this);
              if (d.parent) { moveStackToFront(d.parent); }
            })
        }
      }
    },
    onSearch: { triggerUpdate: false },
    onClick: { triggerUpdate: false },
    onRightClick: { triggerUpdate: false },
    onHover: { triggerUpdate: false },
    transitionDuration: { default: 750, triggerUpdate: false }
  },

  methods: {
    _parseData: function(state) {
      if (state.data) {
        const hierData = d3Hierarchy(state.data, accessorFn(state.children))
          .sum(accessorFn(state.size));

        if (state.sort) {
          hierData.sort(state.sort);
        }

        d3Partition().padding(0)(hierData);

        if (state.excludeRoot) {
          const yScale = scaleLinear()
            .domain([hierData.y1 - hierData.y0, 1]);

          hierData.descendants().forEach(d => {
            d.y0 = yScale(d.y0);
            d.y1 = yScale(d.y1);
          });
        }

        const sizeOf = accessorFn(state.size);

        hierData.descendants().forEach((d, i) => {
          d.id = i;
          d.data.__dataNode = d;

          const nodeSize = Number(sizeOf(d.data)) || 0;
          let chainVal = 0;
          let cur = d;
          while (cur) {
            const curSize = Number(sizeOf(cur.data)) || 0;
            chainVal += curSize;
            cur = cur.parent;
          }
          d.chainValue = chainVal;
          d.nodeSize = nodeSize;
        });

        state.layoutData = hierData.descendants();
        state.rootNode = hierData;
      }
    },

    _searchNodes: function(state, query) {
      if (!query || !state.layoutData) return [];

      const nameOf = accessorFn(state.label);
      const queryLower = query.toLowerCase().trim();

      const pathSeparators = ['.', '->', '→', '/', '\\'];
      let pathParts = null;

      for (const sep of pathSeparators) {
        if (queryLower.includes(sep)) {
          pathParts = queryLower.split(sep).map(s => s.trim()).filter(s => s);
          break;
        }
      }

      const results = [];

      for (const d of state.layoutData) {
        const name = nameOf(d.data).toString().toLowerCase();

        if (pathParts) {
          const pathStack = [];
          let cur = d;
          while (cur) {
            pathStack.unshift(nameOf(cur.data).toString().toLowerCase());
            cur = cur.parent;
          }

          let matchIdx = 0;
          for (const part of pathParts) {
            const foundIdx = pathStack.findIndex((n, i) => i >= matchIdx && n.includes(part));
            if (foundIdx === -1) {
              matchIdx = -1;
              break;
            }
            matchIdx = foundIdx + 1;
          }

          if (matchIdx !== -1) {
            results.push(d);
            continue;
          }
        }

        if (name.includes(queryLower)) {
          results.push(d);
        }
      }

      results.sort((a, b) => {
        const nameA = nameOf(a.data).toString().toLowerCase();
        const nameB = nameOf(b.data).toString().toLowerCase();
        const aExact = nameA === queryLower;
        const bExact = nameB === queryLower;
        if (aExact && !bExact) return -1;
        if (!aExact && bExact) return 1;
        const aStartsWith = nameA.startsWith(queryLower);
        const bStartsWith = nameB.startsWith(queryLower);
        if (aStartsWith && !bStartsWith) return -1;
        if (!aStartsWith && bStartsWith) return 1;
        return a.depth - b.depth;
      });

      return results;
    },

    _getNodePath: function(state, d) {
      const nameOf = accessorFn(state.label);
      const path = [];
      let cur = d;
      while (cur) {
        path.unshift(nameOf(cur.data));
        cur = cur.parent;
      }
      return path;
    }
  },

  init: function(domNode, state) {
    const _this = this;
    state.chartId = Math.round(Math.random() * 1e12);

    state.radiusScale = scalePow();
    state.angleScale = scaleLinear()
      .domain([0, 10])
      .range([0, 2 * Math.PI])
      .clamp(true);

    state.arc = d3Arc()
      .startAngle(d => state.angleScale(d.x0))
      .endAngle(d => state.angleScale(d.x1))
      .innerRadius(d => Math.max(0, state.radiusScale(d.y0)))
      .outerRadius(d => Math.max(0, state.radiusScale(d.y1)));

    const el = d3Select(domNode)
      .append('div').attr('class', 'sunburst-viz');

    state.searchContainer = el.append('div').attr('class', 'search-container');

    state.searchInput = state.searchContainer.append('input')
      .attr('type', 'text')
      .attr('class', 'search-input')
      .attr('placeholder', 'Search nodes...')
      .on('input', function() {
        const query = this.value;
        state.searchQuery = query;
        state.searchResults = _this._searchNodes(query);
        state.searchSelectedIdx = state.searchResults.length > 0 ? 0 : -1;
        _this._updateSearchDropdown();
        _this._updateHighlight();
        state.onSearch && state.onSearch(query, state.searchResults.map(d => d.data));
      })
      .on('keydown', function(ev) {
        const results = state.searchResults;
        if (!results || !results.length) return;

        if (ev.key === 'ArrowDown') {
          ev.preventDefault();
          state.searchSelectedIdx = (state.searchSelectedIdx + 1) % results.length;
          _this._updateSearchDropdown();
          _this._highlightSearchSelection();
        } else if (ev.key === 'ArrowUp') {
          ev.preventDefault();
          state.searchSelectedIdx = state.searchSelectedIdx <= 0
            ? results.length - 1
            : state.searchSelectedIdx - 1;
          _this._updateSearchDropdown();
          _this._highlightSearchSelection();
        } else if (ev.key === 'Enter') {
          ev.preventDefault();
          if (state.searchSelectedIdx >= 0 && results[state.searchSelectedIdx]) {
            const node = results[state.searchSelectedIdx];
            _this.focusOnNode(node.data);
            state.searchInput.node().blur();
            state.searchContainer.select('.search-dropdown').style('display', 'none');
          }
        } else if (ev.key === 'Escape') {
          ev.preventDefault();
          state.searchInput.node().blur();
          state.searchContainer.select('.search-dropdown').style('display', 'none');
        }
      })
      .on('focus', function() {
        if (state.searchResults && state.searchResults.length > 0) {
          state.searchContainer.select('.search-dropdown').style('display', 'block');
        }
      })
      .on('blur', function() {
        setTimeout(() => {
          state.searchContainer.select('.search-dropdown').style('display', 'none');
        }, 150);
      });

    state.searchDropdown = state.searchContainer.append('div')
      .attr('class', 'search-dropdown')
      .style('display', 'none');

    state.svg = el.append('svg');
    state.canvas = state.svg.append('g')
      .style('font-family', 'sans-serif')
      .style('font-size', `${TEXT_FONTSIZE}px`);

    state.tooltip = new Tooltip(el);

    state.svg
      .on('click', ev => (state.onClick || this.focusOnNode)(null, ev))
      .on('contextmenu', ev => {
        if (state.onRightClick) {
          state.onRightClick(null, ev);
          ev.preventDefault();
        }
      })
      .on('mouseover', ev => state.onHover && state.onHover(null, ev));

    state.searchResults = [];
    state.searchSelectedIdx = -1;
    state.highlightedPathIds = new Set();

    this._updateSearchDropdown = () => {
      const nameOf = accessorFn(state.label);
      const results = state.searchResults || [];

      const dropdown = state.searchContainer.select('.search-dropdown');
      dropdown.selectAll('*').remove();

      if (!results.length) {
        dropdown.style('display', 'none');
        return;
      }

      dropdown.style('display', 'block');

      results.forEach((d, i) => {
        const item = dropdown.append('div')
          .attr('class', `search-item${i === state.searchSelectedIdx ? ' selected' : ''}`)
          .on('mousedown', (ev) => {
            ev.preventDefault();
            _this.focusOnNode(d.data);
            state.searchInput.node().value = nameOf(d.data);
            state.searchQuery = nameOf(d.data);
            dropdown.style('display', 'none');
          });

        const path = [];
        let cur = d;
        while (cur) {
          path.unshift(escapeHtml(nameOf(cur.data)));
          cur = cur.parent;
        }
        item.html(`<span class="search-path">${path.join(' → ')}</span>`);
      });
    };

    this._updateHighlight = () => {
      const highlightIds = new Set();
      const results = state.searchResults || [];

      if (results.length > 0) {
        results.forEach(d => {
          let cur = d;
          while (cur) {
            highlightIds.add(cur.id);
            cur = cur.parent;
          }
        });
      }

      state.highlightedPathIds = highlightIds;

      state.canvas.selectAll('.slice')
        .classed('search-highlight', d => highlightIds.has(d.id))
        .classed('search-dim', d => highlightIds.size > 0 && !highlightIds.has(d.id));
    };

    this._highlightSearchSelection = () => {
      const highlightIds = new Set();
      const results = state.searchResults || [];
      const selectedIdx = state.searchSelectedIdx;

      if (selectedIdx >= 0 && results[selectedIdx]) {
        let cur = results[selectedIdx];
        while (cur) {
          highlightIds.add(cur.id);
          cur = cur.parent;
        }
      }

      state.canvas.selectAll('.slice')
        .classed('search-selected', d => highlightIds.has(d.id));
    };
  },

  update: function(state) {
    if (state.needsReparse) {
      this._parseData();
      state.needsReparse = false;

      if (state.searchQuery && state.searchQuery.trim()) {
        state.searchResults = this._searchNodes(state, state.searchQuery);
        state.searchSelectedIdx = state.searchResults.length > 0 ? 0 : -1;
        this._updateSearchDropdown && this._updateSearchDropdown();
      }
    }

    state.searchContainer.style('display', state.showSearch ? null : 'none');

    const formatNumber = (num) => {
      if (typeof num !== 'number' || !isFinite(num)) return '0';
      return num.toLocaleString();
    };

    const formatPercent = (num) => {
      if (typeof num !== 'number' || !isFinite(num)) return '0%';
      return `${(num * 100).toFixed(2)}%`;
    };

    const maxRadius = (Math.min(state.width, state.height) / 2);
    state.radiusScale.range([maxRadius * Math.max(0, Math.min(1, state.centerRadius)), maxRadius]);

    state.radiusScaleExponent > 0 && state.radiusScale.exponent(state.radiusScaleExponent);

    state.svg
      .style('width', state.width + 'px')
      .style('height', state.height + 'px')
      .attr('viewBox', `${-state.width/2} ${-state.height/2} ${state.width} ${state.height}`);

    if (!state.layoutData) return;

    const focusD =
      (state.focusOnNode && state.focusOnNode.__dataNode.y0 >= 0 && state.focusOnNode.__dataNode)
      || { x0: 0, x1: 1, y0: 0, y1: 1 };

    const slice = state.canvas.selectAll('.slice')
      .data(
        state.layoutData
          .filter(d => // Show only slices with a large enough angle and within the max levels
            d.x1 > focusD.x0
            && d.x0 < focusD.x1
            && (d.x1-d.x0)/(focusD.x1-focusD.x0) > state.minSliceAngle/360
            && (!state.maxLevels || d.depth - (focusD.depth || (state.excludeRoot ? 1 : 0)) < state.maxLevels)
            && (d.y0 >=0 || focusD.parent) // hide negative layers on top level
          ),
        d => d.id
      );

    const nameOf = accessorFn(state.label);
    const colorOf = accessorFn(state.color);
    const strokeColorOf = accessorFn(state.strokeColor);
    const nodeClassNameOf = accessorFn(state.nodeClassName);
    const transition = d3Transition().duration(state.transitionDuration);

    const levelYDelta = state.layoutData[0].y1 - state.layoutData[0].y0;
    const maxY = Math.min(1, focusD.y0 + levelYDelta * Math.min(
      focusD.hasOwnProperty('height') ? focusD.height + 1 : Infinity,
      state.maxLevels || Infinity
    ));

    // Apply zoom
    state.svg.transition(transition)
      .tween('scale', () => {
        const xd = d3Interpolate(state.angleScale.domain(), [focusD.x0, focusD.x1]);
        const yd = d3Interpolate(state.radiusScale.domain(), [focusD.y0, maxY]);
        return t => {
          state.angleScale.domain(xd(t));
          state.radiusScale.domain(yd(t));
        };
      });

    // Exiting
    const oldSlice = slice.exit().transition(transition).remove();
    oldSlice.select('path.main-arc').attrTween('d', d => () => state.arc(d));
    oldSlice.select('path.hidden-arc').attrTween('d', d => () => middleArcLine(d));

    // Entering
    const newSlice = slice.enter().append('g')
      .style('opacity', 0)
      .on('click', (ev, d) => {
        ev.stopPropagation();
        (state.onClick || this.focusOnNode)(d.data, ev);
      })
      .on('contextmenu', (ev, d) => {
        ev.stopPropagation();
        if (state.onRightClick) {
          state.onRightClick(d.data, ev);
          ev.preventDefault();
        }
      })
      .on('mouseover', (ev, d) => {
        ev.stopPropagation();
        state.onHover && state.onHover(d.data, ev);

        const rootValue = state.rootNode ? state.rootNode.value : 0;
        const parentValue = d.parent ? d.parent.value : rootValue;
        const arcPercent = parentValue ? d.value / parentValue : 0;
        const globalPercent = rootValue ? d.value / rootValue : 0;

        const depthDisplay = state.excludeRoot ? d.depth - 1 : d.depth;

        const extraInfo = `
          <div class="tooltip-stats">
            <div class="tooltip-stat"><span class="stat-label">Value:</span> <span class="stat-value">${formatNumber(d.value)}</span></div>
            <div class="tooltip-stat"><span class="stat-label">Of parent:</span> <span class="stat-value">${formatPercent(arcPercent)}</span></div>
            <div class="tooltip-stat"><span class="stat-label">Of total:</span> <span class="stat-value">${formatPercent(globalPercent)}</span></div>
            <div class="tooltip-stat"><span class="stat-label">Depth:</span> <span class="stat-value">${depthDisplay}</span></div>
            <div class="tooltip-stat"><span class="stat-label">Chain value:</span> <span class="stat-value">${formatNumber(d.chainValue)}</span></div>
          </div>
        `;

        state.tooltip.content(!!state.showTooltip(d.data, d) && `<div class="tooltip-title">${
          state.tooltipTitle
            ? state.tooltipTitle(d.data, d)
            : getNodeStack(d)
              .slice(state.excludeRoot ? 1 : 0)
              .map(d => escapeHtml(nameOf(d.data)))
              .join(' &rarr; ')
        }</div>${extraInfo}${state.tooltipContent(d.data, d)}`);
      })
      .on('mouseout', () => state.tooltip.content(false));

    newSlice.append('path')
      .attr('class', 'main-arc')
      .style('stroke', d => strokeColorOf(d.data, d.parent))
      .style('fill', d => colorOf(d.data, d.parent));

    newSlice.append('path')
      .attr('class', 'hidden-arc')
      .attr('id', d => `hidden-arc-${state.chartId}-${d.id}`);

    // angular label
    const angularLabel = newSlice.append('text')
      .attr('class', 'angular-label');

    // Add white contour
    angularLabel.append('textPath')
      .attr('class', 'text-contour')
      .attr('startOffset','50%')
      .attr('xlink:href', d => `#hidden-arc-${state.chartId}-${d.id}` );

    angularLabel.append('textPath')
      .attr('class', 'text-stroke')
      .attr('startOffset','50%')
      .attr('xlink:href', d => `#hidden-arc-${state.chartId}-${d.id}` );

    // radial label
    const radialLabel = newSlice.append('g').attr('class', 'radial-label');
    radialLabel.append('text').attr('class', 'text-contour'); // white contour
    radialLabel.append('text').attr('class', 'text-stroke');

    // white contour
    newSlice.selectAll('.text-contour')
      .style('stroke-width', `${TEXT_STROKE_WIDTH}px`);

    // Entering + Updating
    const allSlices = slice.merge(newSlice);

    allSlices
      .style('opacity', 1)
      .attr('class', d => {
        const classes = [
          'slice',
          ...(`${nodeClassNameOf(d.data) || ''}`.split(' ').map(str => str.trim()))
        ];
        if (state.highlightedPathIds && state.highlightedPathIds.has(d.id)) {
          classes.push('search-highlight');
        }
        if (state.highlightedPathIds && state.highlightedPathIds.size > 0 && !state.highlightedPathIds.has(d.id)) {
          classes.push('search-dim');
        }
        return classes.filter(s => s).join(' ');
      });

    allSlices.select('path.main-arc').transition(transition)
      .attrTween('d', d => () => state.arc(d))
      .style('stroke', d => strokeColorOf(d.data, d.parent))
      .style('fill', d => colorOf(d.data, d.parent));

    const computeAngularLabels = state.showLabels && ['angular', 'auto'].includes(state.labelOrientation.toLowerCase());
    const computeRadialLabels = state.showLabels && ['radial', 'auto'].includes(state.labelOrientation.toLowerCase());

    if (computeAngularLabels) {
      allSlices.select('path.hidden-arc').transition(transition)
        .attrTween('d', d => () => middleArcLine(d));
    }

    // Ensure propagation of data to labels children
    allSlices.select('text.angular-label').select('textPath.text-contour');
    allSlices.select('text.angular-label').select('textPath.text-stroke');
    allSlices.select('g.radial-label').select('text.text-contour');
    allSlices.select('g.radial-label').select('text.text-stroke');

    // Label processing
    const getLabelMeta = d => {
      if (!state.showLabels) return { label: '', fits: false, isRadial: false, lines: [], fontSize: 0 };

      const rawLabel = nameOf(d.data).toString();
      const escapedLabel = escapeHtml(rawLabel);

      const isRadial = (state.labelOrientation === 'auto'
        ? autoPickLabelOrientation(d)
        : state.labelOrientation) !== 'angular';

      const availableArcWidth = state.angleScale(d.x1) - state.angleScale(d.x0);
      if (availableArcWidth < MIN_ARC_FOR_LABEL) {
        return { label: '', fits: false, isRadial, lines: [], fontSize: 0 };
      }

      let label = escapedLabel;
      let fits = isRadial ? radialTextFits(d) : angularTextFits(d);
      let lines = [];
      let fontSize = TEXT_FONTSIZE;

      if (!fits) {
        if (state.handleNonFittingLabel) {
          const availableSpace = isRadial ? getAvailableLabelRadialSpace(d) : getAvailableLabelAngularSpace(d);
          const newLabel = state.handleNonFittingLabel(rawLabel, availableSpace, d);
          if (newLabel) {
            label = escapeHtml(newLabel);
            fits = true;
          }
        } else if (state.labelWrapMode === 'truncate') {
          const availableSpace = isRadial ? getAvailableLabelRadialSpace(d) : getAvailableLabelAngularSpace(d);
          const truncated = ellipsisText(availableSpace, escapedLabel, TEXT_FONTSIZE, {
            strokeWidth: TEXT_STROKE_WIDTH,
            minRealChars: 2
          });
          if (truncated) {
            label = truncated;
            fits = true;
          }
        } else if (state.labelWrapMode === 'wrap') {
          const availableSpace = isRadial ? getAvailableLabelRadialSpace(d) : getAvailableLabelAngularSpace(d);
          const availableHeight = isRadial
            ? state.radiusScale(d.y0) * (state.angleScale(d.x1) - state.angleScale(d.x0))
            : (state.radiusScale(d.y1) - state.radiusScale(d.y0));

          const wrapResult = wrapText(availableSpace, escapedLabel, TEXT_FONTSIZE, {
            maxLines: state.maxLabelLines,
            minFontSize: MIN_WRAP_FONTSIZE,
            strokeWidth: TEXT_STROKE_WIDTH
          });

          if (wrapResult.lines.length > 0) {
            lines = wrapResult.lines;
            fontSize = wrapResult.fontSize;
            fits = true;
            label = lines[0];
          }
        }
      } else {
        lines = [label];
        fontSize = TEXT_FONTSIZE;
      }

      return { isRadial, label, fits, lines, fontSize };
    };
    const labelMetaCache = new Map();

    // Pre-populate label meta cache before any transitions
    allSlices.each(function(d) {
      labelMetaCache.set(d, getLabelMeta(d));
    });

    // Show/hide labels
    allSlices.select('.angular-label')
      .transition(transition)
        .styleTween('display', d => () => {
          const { isRadial, fits } = labelMetaCache.get(d);
          return computeAngularLabels && !isRadial && fits ? null : 'none';
        });

    allSlices.select('.radial-label')
      .transition(transition)
        .styleTween('display', d => () => {
          const { isRadial, fits } = labelMetaCache.get(d);
          return computeRadialLabels && isRadial && fits ? null : 'none';
        });

    // Set angular labels
    computeAngularLabels && allSlices.selectAll('text.angular-label').selectAll('textPath')
      .transition(transition)
        .textTween(d => () => labelMetaCache.get(d).label)
        .styleTween('font-size', d => () => `${labelMetaCache.get(d).fontSize}px`);

    // Set radial labels with multi-line support
    if (computeRadialLabels) {
      const radialLabelGroups = allSlices.selectAll('g.radial-label');

      radialLabelGroups.each(function(d) {
        const meta = labelMetaCache.get(d);
        const gEl = d3Select(this);
        const lines = meta.lines && meta.lines.length > 0 ? meta.lines : [meta.label];
        const fontSize = meta.fontSize || TEXT_FONTSIZE;
        const lineHeight = fontSize * 1.2;
        const totalHeight = (lines.length - 1) * lineHeight;
        const startY = -totalHeight / 2;

        gEl.selectAll('text').each(function() {
          const textEl = d3Select(this);
          textEl.selectAll('tspan').remove();

          lines.forEach((line, i) => {
            textEl.append('tspan')
              .attr('x', 0)
              .attr('dy', i === 0 ? startY : lineHeight)
              .attr('text-anchor', 'middle')
              .text(line);
          });
        });
      });

      radialLabelGroups.selectAll('text')
        .transition(transition)
          .styleTween('font-size', d => () => `${labelMetaCache.get(d).fontSize || TEXT_FONTSIZE}px`)
          .attrTween('transform', d => () => radialTextTransform(d));
    }

    if (state.searchResults && state.searchResults.length > 0) {
      const highlightIds = new Set();
      state.searchResults.forEach(d => {
        let cur = d;
        while (cur) {
          highlightIds.add(cur.id);
          cur = cur.parent;
        }
      });
      state.highlightedPathIds = highlightIds;

      allSlices
        .classed('search-highlight', d => highlightIds.has(d.id))
        .classed('search-dim', d => highlightIds.size > 0 && !highlightIds.has(d.id));
    }

    //

    function middleArcLine(d) {
      const halfPi = Math.PI/2;
      const angles = [state.angleScale(d.x0) - halfPi, state.angleScale(d.x1) - halfPi];
      const r = Math.max(0, (state.radiusScale(d.y0) + state.radiusScale(d.y1)) / 2);

      if (!r || !(angles[1] - angles[0])) return '';

      const middleAngle = (angles[1] + angles[0]) / 2;
      const invertDirection = middleAngle > 0 && middleAngle < Math.PI; // On lower quadrants write text ccw
      if (invertDirection) { angles.reverse(); }

      const path = d3Path();
      path.arc(0, 0, r, angles[0], angles[1], invertDirection);
      return path.toString();
    }

    function radialTextTransform(d) {
      const middleAngle = (state.angleScale(d.x0) + state.angleScale(d.x1) - Math.PI) / 2;
      const r = Math.max(0, (state.radiusScale(d.y0) + state.radiusScale(d.y1)) / 2);

      const x = r * Math.cos(middleAngle);
      const y = r * Math.sin(middleAngle);
      let rot = middleAngle * 180 / Math.PI;

      middleAngle > Math.PI / 2 && middleAngle < Math.PI * 3/2 && (rot += 180); // prevent upside down text

      return `translate(${x}, ${y}) rotate(${rot})`;
    }

    function getAvailableLabelAngularSpace(d) {
      const deltaAngle = state.angleScale(d.x1) - state.angleScale(d.x0);
      const r = Math.max(0, (state.radiusScale(d.y0) + state.radiusScale(d.y1)) / 2);
      return r * deltaAngle;
    }

    function getAvailableLabelRadialSpace(d) {
      return state.radiusScale(d.y1) - state.radiusScale(d.y0);
    }

    function angularTextFits(d) {
      return measureTextWidth(nameOf(d.data).toString(), TEXT_FONTSIZE, { strokeWidth: TEXT_STROKE_WIDTH }) < getAvailableLabelAngularSpace(d);
    }

    function radialTextFits(d) {
      const availableHeight = state.radiusScale(d.y0) * (state.angleScale(d.x1) - state.angleScale(d.x0));
      if (availableHeight < TEXT_FONTSIZE + TEXT_STROKE_WIDTH) return false; // not enough angular space

      return measureTextWidth(nameOf(d.data).toString(), TEXT_FONTSIZE, { strokeWidth: TEXT_STROKE_WIDTH }) < getAvailableLabelRadialSpace(d);
    }

    function autoPickLabelOrientation(d) {
      // prefer mode that keeps text most horizontal
      const angle = ((state.angleScale(d.x0) + state.angleScale(d.x1)) / 2)%Math.PI;
      const preferRadial = angle > Math.PI / 4 && angle < Math.PI * 3/4;

      let orientation = preferRadial
        ? (radialTextFits(d) ? 'radial' : angularTextFits(d) ? 'angular' : null)
        : (angularTextFits(d) ? 'angular' : radialTextFits(d) ? 'radial' : null);

      if (!orientation) {
        const availableArcWidth = state.radiusScale(d.y0) * (state.angleScale(d.x1) - state.angleScale(d.x0));
        if (availableArcWidth < TEXT_FONTSIZE + TEXT_STROKE_WIDTH) {
          // not enough space for radial text, choose angular
          orientation = 'angular';
        } else {
          const angularSpace = getAvailableLabelAngularSpace(d);
          const radialSpace = getAvailableLabelRadialSpace(d);
          orientation = angularSpace < radialSpace ? 'radial' : 'angular';
        }
      }

      return orientation;
    }

    function getNodeStack(d) {
      const stack = [];
      let curNode = d;
      while (curNode) {
        stack.unshift(curNode);
        curNode = curNode.parent;
      }
      return stack;
    }
  }
});
