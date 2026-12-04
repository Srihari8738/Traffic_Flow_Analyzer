/**
 * network.js
 * Manages traffic network state (junctions and directional roads), input validation,
 * dynamic conservation equation generation, sample networks, and live SVG visualization.
 *
 * Works in both browser (<script>) and Node.js (require) environments.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TrafficNetwork = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const VARIABLE_POOL = ['x', 'y', 'z', 'w', 'u', 'v'];

  function createEmptyNetwork() {
    return {
      junctions: [],
      roads: []
    };
  }

  function formatVal(num) {
    if (Math.abs(num) <= 1e-9) return '0';
    const rounded = Math.round(num * 1e6) / 1e6;
    if (Math.abs(rounded - Math.round(rounded)) <= 1e-6) {
      return String(Math.round(rounded));
    }
    return Number(rounded.toFixed(4)).toString();
  }

  /**
   * Validates and adds a junction to the network state.
   */
  function addJunction(state, rawName) {
    const name = String(rawName || '').trim();
    if (!name) {
      return { ok: false, error: 'Please enter a junction name (e.g., A, B, J1).' };
    }
    if (name.length > 16) {
      return { ok: false, error: 'Junction name must be 16 characters or fewer.' };
    }
    if (!/^[A-Za-z0-9_-]+$/.test(name)) {
      return { ok: false, error: 'Junction name may only contain letters, numbers, hyphens, or underscores.' };
    }
    const duplicate = state.junctions.some((j) => j.toLowerCase() === name.toLowerCase());
    if (duplicate) {
      return { ok: false, error: `Junction "${name}" already exists.` };
    }

    state.junctions.push(name);
    return { ok: true, junction: name };
  }

  /**
   * Removes a junction and any roads connected to it.
   */
  function removeJunction(state, name) {
    const idx = state.junctions.indexOf(name);
    if (idx === -1) {
      return { ok: false, error: `Junction "${name}" not found.` };
    }
    state.junctions.splice(idx, 1);
    const beforeCount = state.roads.length;
    state.roads = state.roads.filter((r) => r.from !== name && r.to !== name);
    const removedRoadsCount = beforeCount - state.roads.length;
    return { ok: true, removedRoadsCount };
  }

  /**
   * Validates and adds a directional road between two existing junctions.
   */
  function addRoad(state, input) {
    const id = String(input.id || '').trim();
    const from = String(input.from || '').trim();
    const to = String(input.to || '').trim();
    const isUnknown = Boolean(input.isUnknown);

    if (!id) {
      return { ok: false, error: 'Please enter a road identifier (e.g., R1, R2).' };
    }
    if (id.length > 20) {
      return { ok: false, error: 'Road identifier must be 20 characters or fewer.' };
    }
    if (!/^[A-Za-z0-9_-]+$/.test(id)) {
      return { ok: false, error: 'Road identifier may only contain letters, numbers, hyphens, or underscores.' };
    }
    if (state.roads.some((r) => r.id.toLowerCase() === id.toLowerCase())) {
      return { ok: false, error: `Road "${id}" already exists. Road identifiers must be unique.` };
    }
    if (!from || !state.junctions.includes(from)) {
      return { ok: false, error: 'Please select a valid starting junction.' };
    }
    if (!to || !state.junctions.includes(to)) {
      return { ok: false, error: 'Please select a valid ending junction.' };
    }
    if (from === to) {
      return { ok: false, error: `Invalid road connection: "${from}" to "${to}" cannot be the same junction.` };
    }

    let volume = null;
    if (!isUnknown) {
      if (input.volume === '' || input.volume === null || input.volume === undefined) {
        return { ok: false, error: 'Please enter a numeric traffic volume or mark the road as Unknown.' };
      }
      const parsed = Number(input.volume);
      if (!Number.isFinite(parsed)) {
        return { ok: false, error: 'Traffic volume must be a valid finite number.' };
      }
      if (parsed < 0) {
        return { ok: false, error: 'Traffic volume cannot be negative. Enter 0 or a positive value.' };
      }
      volume = parsed;
    }

    const road = { id, from, to, isUnknown, volume };
    state.roads.push(road);
    return { ok: true, road };
  }

  /**
   * Removes a road by its identifier.
   */
  function removeRoad(state, id) {
    const idx = state.roads.findIndex((r) => r.id === id);
    if (idx === -1) {
      return { ok: false, error: `Road "${id}" not found.` };
    }
    state.roads.splice(idx, 1);
    return { ok: true };
  }

  /**
   * Assigns clean variable symbols (x, y, z, w, u, v, x7, ...) to unknown roads.
   */
  function assignVariables(roads) {
    let unknownIdx = 0;
    const unknownVars = [];
    const knownRoads = [];

    const roadsWithVars = roads.map((road) => {
      if (road.isUnknown) {
        const varName =
          unknownIdx < VARIABLE_POOL.length
            ? VARIABLE_POOL[unknownIdx]
            : `x${unknownIdx + 1}`;
        unknownIdx++;
        unknownVars.push(varName);
        return Object.assign({}, road, { variable: varName });
      }
      knownRoads.push(Object.assign({}, road, { variable: null }));
      return Object.assign({}, road, { variable: null });
    });

    return { roadsWithVars, unknownVars, knownRoads };
  }

  /**
   * Generates traffic conservation equations at every junction:
   *   Sum of incoming traffic - Sum of outgoing traffic = 0
   */
  function generateEquations(junctions, roads) {
    const { roadsWithVars, unknownVars, knownRoads } = assignVariables(roads);

    const equations = junctions.map((junction) => {
      const incomingRoads = roadsWithVars.filter((r) => r.to === junction);
      const outgoingRoads = roadsWithVars.filter((r) => r.from === junction);

      let knownIncoming = 0;
      let knownOutgoing = 0;
      const terms = [];
      const conservationParts = [];

      function pushTerm(sign, label) {
        if (conservationParts.length === 0) {
          conservationParts.push(sign === 1 ? label : `-${label}`);
        } else {
          conservationParts.push(sign === 1 ? ` + ${label}` : ` - ${label}`);
        }
      }

      incomingRoads.forEach((r) => {
        if (r.isUnknown) {
          terms.push({ variable: r.variable, coefficient: 1, roadId: r.id });
          pushTerm(1, r.variable);
        } else {
          knownIncoming += r.volume;
          pushTerm(1, formatVal(r.volume));
        }
      });

      outgoingRoads.forEach((r) => {
        if (r.isUnknown) {
          terms.push({ variable: r.variable, coefficient: -1, roadId: r.id });
          pushTerm(-1, r.variable);
        } else {
          knownOutgoing += r.volume;
          pushTerm(-1, formatVal(r.volume));
        }
      });

      const equationString =
        conservationParts.length > 0 ? `${conservationParts.join('')} = 0` : '0 = 0 (isolated)';

      return {
        junction,
        incomingRoads,
        outgoingRoads,
        knownIncoming,
        knownOutgoing,
        terms,
        equationString
      };
    });

    return {
      equations,
      roadsWithVars,
      unknownVars,
      knownRoads
    };
  }

  /**
   * Returns mathematically verified sample networks covering all solution categories.
   */
  function getSampleNetworks() {
    return {
      unique: {
        key: 'unique',
        name: 'Unique Solution — 4-Junction City Loop',
        description: '4 junctions, 6 directional roads (3 unknown). Produces 1 redundant equation and a unique positive solution: x = 70, y = 50, z = 50.',
        junctions: ['A', 'B', 'C', 'D'],
        roads: [
          { id: 'R1', from: 'D', to: 'A', isUnknown: false, volume: 120 },
          { id: 'R2', from: 'A', to: 'B', isUnknown: true, volume: null },
          { id: 'R3', from: 'A', to: 'C', isUnknown: true, volume: null },
          { id: 'R4', from: 'B', to: 'C', isUnknown: false, volume: 20 },
          { id: 'R5', from: 'B', to: 'D', isUnknown: true, volume: null },
          { id: 'R6', from: 'C', to: 'D', isUnknown: false, volume: 70 }
        ]
      },
      infinite: {
        key: 'infinite',
        name: 'Infinitely Many Solutions — 4-Junction Grid',
        description: '4 junctions, 5 directional roads (4 unknown). Underdetermined system with 1 free variable (w) and feasible non-negative range 0 ≤ w ≤ 100.',
        junctions: ['A', 'B', 'C', 'D'],
        roads: [
          { id: 'R1', from: 'D', to: 'A', isUnknown: false, volume: 100 },
          { id: 'R2', from: 'A', to: 'B', isUnknown: true, volume: null },
          { id: 'R3', from: 'A', to: 'C', isUnknown: true, volume: null },
          { id: 'R4', from: 'B', to: 'D', isUnknown: true, volume: null },
          { id: 'R5', from: 'C', to: 'D', isUnknown: true, volume: null }
        ]
      },
      no_solution: {
        key: 'no_solution',
        name: 'No Solution — Contradictory Counts',
        description: '3 junctions with conflicting measured volumes (150 veh/h entering A vs 120 veh/h total leaving toward C). Demonstrates an inconsistent system.',
        junctions: ['A', 'B', 'C'],
        roads: [
          { id: 'R1', from: 'C', to: 'A', isUnknown: false, volume: 150 },
          { id: 'R2', from: 'A', to: 'B', isUnknown: true, volume: null },
          { id: 'R3', from: 'B', to: 'C', isUnknown: false, volume: 90 },
          { id: 'R4', from: 'A', to: 'C', isUnknown: false, volume: 30 }
        ]
      },
      negative: {
        key: 'negative',
        name: 'Negative Flow — Physically Invalid',
        description: 'Mathematically unique solution (x = 80, y = -30, z = -30), but negative flows reveal an impossible physical road network.',
        junctions: ['A', 'B', 'C', 'D'],
        roads: [
          { id: 'R1', from: 'D', to: 'A', isUnknown: false, volume: 50 },
          { id: 'R2', from: 'A', to: 'B', isUnknown: true, volume: null },
          { id: 'R3', from: 'A', to: 'C', isUnknown: true, volume: null },
          { id: 'R4', from: 'B', to: 'D', isUnknown: false, volume: 80 },
          { id: 'R5', from: 'C', to: 'D', isUnknown: true, volume: null }
        ]
      }
    };
  }

  /**
   * Computes deterministic 2D coordinates for junctions inside an SVG viewBox.
   */
  function computeNodePositions(junctions, width, height) {
    const positions = new Map();
    const n = junctions.length;
    if (n === 0) return positions;

    const cx = width / 2;
    const cy = height / 2;

    if (n === 1) {
      positions.set(junctions[0], { x: cx, y: cy });
      return positions;
    }

    if (n === 2) {
      positions.set(junctions[0], { x: cx - 150, y: cy });
      positions.set(junctions[1], { x: cx + 150, y: cy });
      return positions;
    }

    const rx = Math.min(width * 0.35, 220);
    const ry = Math.min(height * 0.34, 155);
    // Start at top-left or top depending on count for balanced diamond/square symmetry
    const startAngle = n === 4 ? (-3 * Math.PI) / 4 : -Math.PI / 2;

    junctions.forEach((j, idx) => {
      const angle = startAngle + (2 * Math.PI * idx) / n;
      positions.set(j, {
        x: cx + rx * Math.cos(angle),
        y: cy + ry * Math.sin(angle)
      });
    });

    return positions;
  }

  function createSvgEl(tag, attrs) {
    const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
    Object.keys(attrs).forEach((k) => el.setAttribute(k, String(attrs[k])));
    return el;
  }

  /**
   * Renders the dynamic directional road network as an interactive SVG diagram.
   *
   * @param {SVGSVGElement} svgEl
   * @param {Object} state - { junctions, roads }
   * @param {Object|null} solveContext - Optional { roadsWithVars, solverResult, verification }
   */
  function renderNetwork(svgEl, state, solveContext = null) {
    if (!svgEl) return;

    const width = 680;
    const height = 410;
    const nodeRadius = 25;
    svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`);
    svgEl.innerHTML = '';

    // Defs for directional arrowheads & soft glow filter
    const defs = createSvgEl('defs', {});
    const markerSpecs = [
      { id: 'arrow-known', color: 'var(--teal)' },
      { id: 'arrow-unknown', color: 'var(--amber)' },
      { id: 'arrow-solved', color: 'var(--emerald)' },
      { id: 'arrow-negative', color: 'var(--coral)' }
    ];

    markerSpecs.forEach((m) => {
      const marker = createSvgEl('marker', {
        id: m.id,
        viewBox: '0 0 10 10',
        refX: '9',
        refY: '5',
        markerWidth: '7',
        markerHeight: '7',
        orient: 'auto-start-reverse'
      });
      const path = createSvgEl('path', {
        d: 'M 0 1.5 L 10 5 L 0 8.5 z',
        fill: m.color
      });
      marker.appendChild(path);
      defs.appendChild(marker);
    });
    svgEl.appendChild(defs);

    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    // Subtle engineering grid backdrop
    const gridGroup = createSvgEl('g', { opacity: '0.45' });
    for (let x = 40; x < width; x += 40) {
      gridGroup.appendChild(
        createSvgEl('line', { x1: x, y1: 0, x2: x, y2: height, stroke: 'var(--svg-grid)', 'stroke-width': 1 })
      );
    }
    for (let y = 40; y < height; y += 40) {
      gridGroup.appendChild(
        createSvgEl('line', { x1: 0, y1: y, x2: width, y2: y, stroke: 'var(--svg-grid)', 'stroke-width': 1 })
      );
    }
    svgEl.appendChild(gridGroup);

    if (state.junctions.length === 0) {
      const emptyText = createSvgEl('text', {
        x: width / 2,
        y: height / 2 - 8,
        'text-anchor': 'middle',
        fill: 'var(--text-primary)',
        'font-size': '15',
        'font-weight': '600',
        'font-family': 'Inter, system-ui, sans-serif'
      });
      emptyText.textContent = 'No junctions in the network yet.';
      const subText = createSvgEl('text', {
        x: width / 2,
        y: height / 2 + 18,
        'text-anchor': 'middle',
        fill: 'var(--text-secondary)',
        'font-size': '13',
        'font-family': 'Inter, system-ui, sans-serif'
      });
      subText.textContent = 'Add junctions or load a sample network to visualize traffic flow.';
      svgEl.appendChild(emptyText);
      svgEl.appendChild(subText);
      return;
    }

    const { roadsWithVars } = assignVariables(state.roads);
    const positions = computeNodePositions(state.junctions, width, height);

    // Group roads by undirected endpoint pair so opposing/parallel roads curve cleanly
    const pairGroups = new Map();
    roadsWithVars.forEach((road) => {
      const pairKey = [road.from, road.to].sort().join('::');
      if (!pairGroups.has(pairKey)) pairGroups.set(pairKey, []);
      pairGroups.get(pairKey).push(road);
    });

    const solvedValues =
      solveContext && solveContext.solverResult && solveContext.solverResult.solution
        ? solveContext.solverResult.solution
        : null;

    const edgesLayer = createSvgEl('g', { class: 'network-edges' });
    const particlesLayer = createSvgEl('g', { class: 'network-particles' });
    const labelsLayer = createSvgEl('g', { class: 'network-labels' });
    let roadPathCounter = 0;

    pairGroups.forEach((groupRoads) => {
      const total = groupRoads.length;
      groupRoads.forEach((road, idx) => {
        const p1 = positions.get(road.from);
        const p2 = positions.get(road.to);
        if (!p1 || !p2) return;

        const dx = p2.x - p1.x;
        const dy = p2.y - p1.y;
        const dist = Math.hypot(dx, dy) || 1;
        const ux = dx / dist;
        const uy = dy / dist;

        // Multi-accent color assignment:
        // Teal: known paths | Amber: unknown paths | Emerald: solved valid | Coral: invalid/negative
        let strokeColor = road.isUnknown ? 'var(--amber)' : 'var(--teal)';
        let markerId = road.isUnknown ? 'arrow-unknown' : 'arrow-known';
        let labelText = road.isUnknown
          ? `${road.id}: ${road.variable}`
          : `${road.id}: ${formatVal(road.volume)}`;
        let flowMagnitude = road.isUnknown ? null : road.volume;
        let isSolvedPositive = false;
        let isNegative = false;

        if (road.isUnknown && solvedValues && Object.prototype.hasOwnProperty.call(solvedValues, road.variable)) {
          const val = solvedValues[road.variable];
          flowMagnitude = val;
          if (val < -1e-9) {
            strokeColor = 'var(--coral)';
            markerId = 'arrow-negative';
            isNegative = true;
          } else {
            strokeColor = 'var(--emerald)';
            markerId = 'arrow-solved';
            isSolvedPositive = true;
          }
          labelText = `${road.id}: ${road.variable}=${formatVal(val)}`;
        } else if (!road.isUnknown && road.volume < -1e-9) {
          strokeColor = 'var(--coral)';
          markerId = 'arrow-negative';
          isNegative = true;
        }

        // Compute curve offset if multiple roads share this pair
        let curveOffset = 0;
        if (total > 1) {
          const canonicalFlip = road.from < road.to ? 1 : -1;
          curveOffset = (idx - (total - 1) / 2) * 44 * canonicalFlip;
        }

        const nx = -uy;
        const ny = ux;

        let pathD;
        let labelX;
        let labelY;

        if (Math.abs(curveOffset) < 1) {
          const sx = p1.x + ux * (nodeRadius + 2);
          const sy = p1.y + uy * (nodeRadius + 2);
          const ex = p2.x - ux * (nodeRadius + 5);
          const ey = p2.y - uy * (nodeRadius + 5);
          pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} L ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          labelX = (sx + ex) / 2;
          labelY = (sy + ey) / 2;
        } else {
          const midX = (p1.x + p2.x) / 2 + nx * curveOffset;
          const midY = (p1.y + p2.y) / 2 + ny * curveOffset;

          const sDx = midX - p1.x;
          const sDy = midY - p1.y;
          const sLen = Math.hypot(sDx, sDy) || 1;
          const sx = p1.x + (sDx / sLen) * (nodeRadius + 2);
          const sy = p1.y + (sDy / sLen) * (nodeRadius + 2);

          const eDx = p2.x - midX;
          const eDy = p2.y - midY;
          const eLen = Math.hypot(eDx, eDy) || 1;
          const ex = p2.x - (eDx / eLen) * (nodeRadius + 5);
          const ey = p2.y - (eDy / eLen) * (nodeRadius + 5);

          pathD = `M ${sx.toFixed(1)} ${sy.toFixed(1)} Q ${midX.toFixed(1)} ${midY.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
          labelX = 0.25 * sx + 0.5 * midX + 0.25 * ex;
          labelY = 0.25 * sy + 0.5 * midY + 0.25 * ey;
        }

        const pathId = `net-road-path-${roadPathCounter++}`;
        const edgeGroup = createSvgEl('g', {
          class: 'road-edge-group',
          'data-road-id': road.id
        });

        // Wide invisible hit area for effortless road hover highlighting
        edgeGroup.appendChild(
          createSvgEl('path', {
            d: pathD,
            fill: 'none',
            stroke: 'transparent',
            'stroke-width': '16',
            class: 'road-hit-area'
          })
        );

        const isDashedUnknown = road.isUnknown && !solvedValues;
        const edgePath = createSvgEl('path', {
          id: pathId,
          d: pathD,
          fill: 'none',
          stroke: strokeColor,
          'stroke-width': '2.6',
          'stroke-linecap': 'round',
          'marker-end': `url(#${markerId})`,
          class: isDashedUnknown
            ? 'network-edge-path animated-dash-path'
            : isSolvedPositive
              ? 'network-edge-path solved-edge-path'
              : 'network-edge-path'
        });
        if (isDashedUnknown) {
          edgePath.setAttribute('stroke-dasharray', '7 5');
        }
        edgeGroup.appendChild(edgePath);
        edgesLayer.appendChild(edgeGroup);

        // Directional moving particles along the actual road path (From -> To)
        // Skip particles only if reduced motion is preferred or known flow is exactly 0
        const hasZeroFlow = flowMagnitude !== null && Math.abs(flowMagnitude) <= 1e-9;
        if (!reduceMotion && !hasZeroFlow) {
          const durationSec = isDashedUnknown ? 3.0 : isNegative ? 3.4 : isSolvedPositive ? 2.0 : 2.4;
          const particleOffsets = [0, durationSec / 2];

          particleOffsets.forEach((delaySec) => {
            const dot = createSvgEl('circle', {
              r: '3.1',
              fill: strokeColor,
              class: 'flow-particle',
              'data-road-id': road.id
            });
            const anim = createSvgEl('animateMotion', {
              dur: `${durationSec}s`,
              repeatCount: 'indefinite',
              begin: `${delaySec}s`
            });
            const mpath = createSvgEl('mpath', {});
            mpath.setAttribute('href', `#${pathId}`);
            mpath.setAttributeNS('http://www.w3.org/1999/xlink', 'xlink:href', `#${pathId}`);
            anim.appendChild(mpath);
            dot.appendChild(anim);
            particlesLayer.appendChild(dot);
          });
        }

        // Road label pill (interactive with road-edge-group via data-road-id)
        const pillWidth = Math.max(66, labelText.length * 7.6 + 16);
        const pillHeight = 22;
        const pillGroup = createSvgEl('g', {
          class: 'road-label-pill',
          'data-road-id': road.id
        });

        pillGroup.appendChild(
          createSvgEl('rect', {
            x: (labelX - pillWidth / 2).toFixed(1),
            y: (labelY - pillHeight / 2).toFixed(1),
            width: pillWidth.toFixed(1),
            height: pillHeight,
            rx: '6',
            fill: 'var(--svg-pill-bg)',
            stroke: strokeColor,
            'stroke-width': '1.4',
            class: 'road-pill-rect'
          })
        );

        const textEl = createSvgEl('text', {
          x: labelX.toFixed(1),
          y: (labelY + 4).toFixed(1),
          'text-anchor': 'middle',
          fill: 'var(--text-primary)',
          'font-size': '11.5',
          'font-weight': '600',
          'font-family': 'Inter, system-ui, sans-serif'
        });
        textEl.textContent = labelText;
        pillGroup.appendChild(textEl);
        labelsLayer.appendChild(pillGroup);
      });
    });

    svgEl.appendChild(edgesLayer);
    svgEl.appendChild(particlesLayer);
    svgEl.appendChild(labelsLayer);

    // Verification map per junction if available
    const verifyMap = new Map();
    if (solveContext && solveContext.verification && solveContext.verification.rows) {
      solveContext.verification.rows.forEach((row) => {
        verifyMap.set(row.junction, row);
      });
    }

    // Render junction nodes on top (Cyan highlight normally, Emerald passed, Coral failed)
    const nodesLayer = createSvgEl('g', { class: 'network-nodes' });
    state.junctions.forEach((junction) => {
      const pos = positions.get(junction);
      if (!pos) return;

      let ringColor = 'var(--cyan)';
      const vRow = verifyMap.get(junction);
      if (vRow) {
        ringColor = vRow.passed ? 'var(--emerald)' : 'var(--coral)';
      }

      const g = createSvgEl('g', {
        class: 'junction-node-group',
        'data-junction-id': junction
      });
      g.appendChild(
        createSvgEl('circle', {
          cx: pos.x.toFixed(1),
          cy: pos.y.toFixed(1),
          r: nodeRadius + 6,
          fill: ringColor,
          opacity: '0.16',
          class: 'junction-halo'
        })
      );
      g.appendChild(
        createSvgEl('circle', {
          cx: pos.x.toFixed(1),
          cy: pos.y.toFixed(1),
          r: nodeRadius,
          fill: 'var(--svg-node-bg)',
          stroke: ringColor,
          'stroke-width': '2.5',
          class: 'junction-circle'
        })
      );

      const label = createSvgEl('text', {
        x: pos.x.toFixed(1),
        y: (pos.y + 5).toFixed(1),
        'text-anchor': 'middle',
        fill: 'var(--text-primary)',
        'font-size': junction.length > 3 ? '11.5' : '14',
        'font-weight': '700',
        'font-family': 'Inter, system-ui, sans-serif'
      });
      label.textContent = junction;
      g.appendChild(label);
      nodesLayer.appendChild(g);
    });

    svgEl.appendChild(nodesLayer);
  }

  return {
    createEmptyNetwork,
    addJunction,
    removeJunction,
    addRoad,
    removeRoad,
    assignVariables,
    generateEquations,
    getSampleNetworks,
    renderNetwork
  };
});
