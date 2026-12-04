/**
 * app.js
 * UI controller connecting the Traffic Network Builder, live SVG visualization,
 * equation generator, mathematical solver, Chart.js visualization, and verification table.
 *
 * v2 additions:
 *   - Complete solve pipeline (doSolve)
 *   - Results renderer with classification banner + free-var panel + sensitivity sliders
 *   - Verification renderer (mandatory)
 *   - RREF step viewer
 *   - CSV / LaTeX / URL-share exports
 *   - localStorage persistence with restore prompt
 *   - Test-case presets + hidden dev test runner (?dev=1)
 *   - Keyboard shortcuts (Enter / Ctrl+Enter)
 */
(function () {
  'use strict';

  /* ===== ADAPTERS =====
   * Shims for missing solver/network functions.
   * Remove any shim if the real function already exists in solver.js/network.js.
   */
  (function installAdapters() {
    if (!window.TrafficSolver) window.TrafficSolver = {};
    if (!window.TrafficNetwork) window.TrafficNetwork = {};

    if (typeof TrafficSolver.formatNumber !== 'function') {
      TrafficSolver.formatNumber = function (n) {
        if (n === null || n === undefined || !isFinite(n)) return '—';
        const r = Math.round(Number(n) * 1000) / 1000;
        return Number.isInteger(r) ? String(r) : r.toFixed(3).replace(/\.?0+$/, '');
      };
    }

    // Normalize solver result shape: ensure {status, solution, freeVars, rankA, rankAb, steps}
    if (typeof TrafficSolver.solve === 'function' && !TrafficSolver.__normalized) {
      const originalSolve = TrafficSolver.solve;
      TrafficSolver.solve = function (A, b) {
        const raw = originalSolve(A, b) || {};
        const statusMap = {
          unique: 'unique', infinite: 'infinite', none: 'none', no_solution: 'none',
          inconsistent: 'none', underdetermined: 'infinite', 'infinitely many': 'infinite',
          unique_solution: 'unique'
        };
        const normalizedStatus = statusMap[String(raw.status || '').toLowerCase()] || raw.status || 'unique';
        return Object.assign({}, raw, {
          status: normalizedStatus,
          solution: raw.solution || raw.x || {},
          freeVars: raw.freeVars || raw.free_vars || raw.freeVariables || [],
          rankA: raw.rankA ?? raw.rank_a ?? raw.rank ?? null,
          rankAb: raw.rankAb ?? raw.rank_ab ?? raw.rankAugmented ?? null,
          steps: raw.steps || raw.rowOps || null
        });
      };
      TrafficSolver.__normalized = true;
    }
  })();

  const THEME_STORAGE_KEY = 'tfa-theme';
  const state = TrafficNetwork.createEmptyNetwork();
  let lastAnalysis = null;
  let trafficChart = null;
  let lastChartArgs = null;

  // DOM Element References
  const els = {};

  function cacheDom() {
    els.themeToggleBtn = document.getElementById('theme-toggle-btn');
    els.junctionInput = document.getElementById('junction-name-input');
    els.addJunctionBtn = document.getElementById('add-junction-btn');
    els.junctionList = document.getElementById('junction-list');
    els.junctionCount = document.getElementById('junction-count-badge');

    els.roadIdInput = document.getElementById('road-id-input');
    els.roadFromSelect = document.getElementById('road-from-select');
    els.roadToSelect = document.getElementById('road-to-select');
    els.roadVolumeInput = document.getElementById('road-volume-input');
    els.roadUnknownCheck = document.getElementById('road-unknown-check');
    els.addRoadBtn = document.getElementById('add-road-btn');
    els.roadTableBody = document.getElementById('roads-table-body');
    els.roadCount = document.getElementById('road-count-badge');

    els.builderAlert = document.getElementById('builder-alert');
    els.sampleSelect = document.getElementById('sample-network-select');
    els.loadSampleBtn = document.getElementById('load-sample-btn');
    els.resetNetworkBtn = document.getElementById('reset-network-btn');

    els.networkSvg = document.getElementById('network-svg');
    els.vizSummary = document.getElementById('viz-summary-text');

    els.equationsTableBody = document.getElementById('equations-table-body');
    els.matrixContainer = document.getElementById('augmented-matrix-container');

    els.solveBtn = document.getElementById('solve-btn');
    els.clearResultsBtn = document.getElementById('clear-results-btn');

    els.resultsSection = document.getElementById('results-section');
    els.chartCard = document.getElementById('chart-card');
    els.trafficChartCanvas = document.getElementById('traffic-chart');

    els.verificationSection = document.getElementById('verification-section');

    els.stepIndicators = document.querySelectorAll('.workflow-step');
    els.workflowProgressFill = document.getElementById('workflow-progress-fill');
    els.heroNetworkSvg = document.getElementById('hero-network-svg');
    els.heroEqPreview = document.getElementById('hero-eq-preview');

    // v2 additions
    els.testcaseSelect = document.getElementById('testcase-select');
    els.loadTestcaseBtn = document.getElementById('load-testcase-btn');
    els.persistToast = document.getElementById('persist-toast');
    els.devTestOutput = document.getElementById('dev-test-output');
    els.devRunTestsBtn = document.getElementById('dev-run-tests-btn');

    els.showStepsBtn = document.getElementById('show-steps-btn');
    els.rrefStepsContainer = document.getElementById('rref-steps-container');

    els.resultsToolbar = document.getElementById('results-toolbar');
    els.resultsBannerSlot = document.getElementById('results-banner-slot');
    els.resultsMetrics = document.getElementById('results-metrics');
    els.solutionTableSlot = document.getElementById('solution-table-slot');
    els.freeVarPanel = document.getElementById('free-var-panel');
    els.contradictionPanel = document.getElementById('contradiction-panel');
    els.sensitivityPanel = document.getElementById('sensitivity-panel');

    els.verificationSummary = document.getElementById('verification-summary');
    els.verificationTableSlot = document.getElementById('verification-table-slot');
    els.verifyTolerance = document.getElementById('verify-tolerance');

    els.exportCsvBtn = document.getElementById('export-csv-btn');
    els.exportLatexBtn = document.getElementById('export-latex-btn');
    els.shareUrlBtn = document.getElementById('share-url-btn');
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showAlert(message, type = 'danger') {
    if (!els.builderAlert) return;
    if (!message) {
      els.builderAlert.className = 'alert d-none mt-3 mb-0';
      els.builderAlert.textContent = '';
      return;
    }
    els.builderAlert.className = `alert alert-${type} mt-3 mb-0 py-2 px-3 small`;
    els.builderAlert.textContent = message;
  }

  function updateStepper(activeStep) {
    els.stepIndicators.forEach((el) => {
      const stepNum = Number(el.getAttribute('data-step'));
      el.classList.remove('active', 'completed');
      if (stepNum < activeStep) {
        el.classList.add('completed');
      } else if (stepNum === activeStep) {
        el.classList.add('active');
      }
    });

    if (els.workflowProgressFill) {
      const clamped = Math.max(1, Math.min(4, Number(activeStep) || 1));
      const pct = ((clamped - 1) / 3) * 100;
      els.workflowProgressFill.style.width = `${pct.toFixed(2)}%`;
    }
  }

  function populateSampleDropdown() {
    const samples = TrafficNetwork.getSampleNetworks();
    els.sampleSelect.innerHTML = '';
    Object.values(samples).forEach((sample) => {
      const opt = document.createElement('option');
      opt.value = sample.key;
      opt.textContent = sample.name;
      els.sampleSelect.appendChild(opt);
    });
  }

  function populateTestcaseDropdown() {
    if (!els.testcaseSelect) return;
    els.testcaseSelect.innerHTML = '<option value="">— Test cases —</option>';
    Object.entries(TEST_CASES).forEach(([key, tc]) => {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = tc.name;
      els.testcaseSelect.appendChild(opt);
    });
  }

  function suggestNextNames() {
    const nextCharCode = 65 + state.junctions.length;
    const suggestedJunction =
      nextCharCode <= 90 ? String.fromCharCode(nextCharCode) : `J${state.junctions.length + 1}`;
    els.junctionInput.placeholder = `e.g., ${suggestedJunction}`;
    els.roadIdInput.placeholder = `e.g., R${state.roads.length + 1}`;
  }

  function updateJunctionDropdowns() {
    const prevFrom = els.roadFromSelect.value;
    const prevTo = els.roadToSelect.value;

    els.roadFromSelect.innerHTML = '';
    els.roadToSelect.innerHTML = '';

    if (state.junctions.length === 0) {
      els.roadFromSelect.add(new Option('Add junctions first', ''));
      els.roadToSelect.add(new Option('Add junctions first', ''));
      els.roadFromSelect.disabled = true;
      els.roadToSelect.disabled = true;
      return;
    }

    els.roadFromSelect.disabled = false;
    els.roadToSelect.disabled = false;

    state.junctions.forEach((j) => {
      els.roadFromSelect.add(new Option(j, j));
      els.roadToSelect.add(new Option(j, j));
    });

    if (state.junctions.includes(prevFrom)) {
      els.roadFromSelect.value = prevFrom;
    }
    if (state.junctions.includes(prevTo) && prevTo !== els.roadFromSelect.value) {
      els.roadToSelect.value = prevTo;
    } else if (state.junctions.length > 1) {
      const alt = state.junctions.find((j) => j !== els.roadFromSelect.value);
      if (alt) els.roadToSelect.value = alt;
    }
  }

  function renderJunctionChips() {
    els.junctionCount.textContent = String(state.junctions.length);
    if (state.junctions.length === 0) {
      els.junctionList.innerHTML =
        '<span class="text-muted-soft small">No junctions added yet. Add junctions like A, B, C, D.</span>';
      return;
    }

    els.junctionList.innerHTML = state.junctions
      .map(
        (j) => `
        <span class="junction-chip">
          <span class="junction-dot"></span>
          <span>${escapeHtml(j)}</span>
          <button type="button" class="chip-remove-btn" data-remove-junction="${escapeHtml(j)}" title="Remove junction ${escapeHtml(j)}" aria-label="Remove junction ${escapeHtml(j)}">&times;</button>
        </span>`
      )
      .join('');
  }

  function renderRoadsTable(roadsWithVars) {
    els.roadCount.textContent = String(state.roads.length);

    if (roadsWithVars.length === 0) {
      els.roadTableBody.innerHTML = `
        <tr>
          <td colspan="4" class="text-center text-muted-soft py-4 small">
            No roads added yet. Define directional roads connecting your junctions.
          </td>
        </tr>`;
      return;
    }

    els.roadTableBody.innerHTML = roadsWithVars
      .map((r) => {
        const badge = r.isUnknown
          ? `<span class="badge-pill badge-unknown">Unknown (${escapeHtml(r.variable)})</span>`
          : `<span class="badge-pill badge-known">${TrafficSolver.formatNumber(r.volume)} veh/h</span>`;

        return `
          <tr class="road-table-row" data-road-id="${escapeHtml(r.id)}">
            <td class="fw-semibold text-theme-primary">${escapeHtml(r.id)}</td>
            <td>
              <span class="route-pill">${escapeHtml(r.from)} <span class="text-teal">&rarr;</span> ${escapeHtml(r.to)}</span>
            </td>
            <td>${badge}</td>
            <td class="text-end">
              <button type="button" class="btn btn-sm btn-outline-danger-soft" data-remove-road="${escapeHtml(r.id)}" title="Remove road ${escapeHtml(r.id)}">
                Remove
              </button>
            </td>
          </tr>`;
      })
      .join('');
  }

  function renderEquationsAndMatrix() {
    const generated = TrafficNetwork.generateEquations(state.junctions, state.roads);
    const { equations, roadsWithVars, unknownVars } = generated;

    renderRoadsTable(roadsWithVars);

    if (equations.length === 0) {
      els.equationsTableBody.innerHTML = `
        <tr>
          <td colspan="4" class="text-center text-muted-soft py-4 small">
            Add junctions and roads in Step 1 to generate traffic conservation equations automatically.
          </td>
        </tr>`;
      els.matrixContainer.innerHTML =
        '<p class="text-muted-soft small mb-0">Matrix will appear once junctions and roads are added.</p>';
      els.solveBtn.disabled = true;
      return generated;
    }

    els.solveBtn.disabled = state.roads.length === 0;

    els.equationsTableBody.innerHTML = equations
      .map((eq) => {
        const inList =
          eq.incomingRoads.length > 0
            ? eq.incomingRoads
                .map((r) =>
                  r.isUnknown
                    ? `<span class="eq-road-tag tag-unknown">${escapeHtml(r.id)} (${escapeHtml(r.variable)})</span>`
                    : `<span class="eq-road-tag tag-known">${escapeHtml(r.id)} (${TrafficSolver.formatNumber(r.volume)})</span>`
                )
                .join(' ')
            : '<span class="text-muted-soft small">None</span>';

        const outList =
          eq.outgoingRoads.length > 0
            ? eq.outgoingRoads
                .map((r) =>
                  r.isUnknown
                    ? `<span class="eq-road-tag tag-unknown">${escapeHtml(r.id)} (${escapeHtml(r.variable)})</span>`
                    : `<span class="eq-road-tag tag-known">${escapeHtml(r.id)} (${TrafficSolver.formatNumber(r.volume)})</span>`
                )
                .join(' ')
            : '<span class="text-muted-soft small">None</span>';

        return `
          <tr class="equation-row">
            <td class="fw-bold text-cyan">${escapeHtml(eq.junction)}</td>
            <td>${inList}</td>
            <td>${outList}</td>
            <td><code class="math-equation">${escapeHtml(eq.equationString)}</code></td>
          </tr>`;
      })
      .join('');

    const matrixData = TrafficSolver.buildCoefficientMatrix(equations, unknownVars);
    els.matrixContainer.innerHTML = buildAugmentedMatrixHtml(
      matrixData.A,
      matrixData.b,
      unknownVars,
      matrixData.equationLabels
    );

    return generated;
  }

  function buildAugmentedMatrixHtml(A, b, varNames, rowLabels) {
    if (varNames.length === 0) {
      return `
        <p class="text-muted-soft small mb-2">
          All road volumes are known (0 unknown variables). The solver checks conservation directly via known balance residuals:
        </p>
        <div class="table-responsive">
          <table class="table table-sm matrix-table mb-0">
            <thead>
              <tr><th>Junction</th><th class="matrix-rhs">Known Out &minus; Known In (b)</th></tr>
            </thead>
            <tbody>
              ${b
                .map(
                  (val, i) =>
                    `<tr><td class="text-accent fw-semibold">${escapeHtml(rowLabels[i] || `Eq ${i + 1}`)}</td><td class="matrix-rhs">${TrafficSolver.formatNumber(val)}</td></tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>`;
    }

    return `
      <div class="table-responsive">
        <table class="table table-sm matrix-table mb-0">
          <thead>
            <tr>
              <th>Junction</th>
              ${varNames.map((v) => `<th>${escapeHtml(v)}</th>`).join('')}
              <th class="matrix-rhs">b</th>
            </tr>
          </thead>
          <tbody>
            ${A.map(
              (row, i) => `
              <tr>
                <td class="text-accent fw-semibold">${escapeHtml(rowLabels[i] || `Eq ${i + 1}`)}</td>
                ${row.map((cell) => `<td>${TrafficSolver.formatNumber(cell)}</td>`).join('')}
                <td class="matrix-rhs fw-semibold">${TrafficSolver.formatNumber(b[i])}</td>
              </tr>`
            ).join('')}
          </tbody>
        </table>
      </div>`;
  }

  function renderNetwork() {
    TrafficNetwork.renderNetwork(els.networkSvg, state, lastAnalysis);

    const { unknownVars } = TrafficNetwork.assignVariables(state.roads);
    if (state.junctions.length === 0) {
      els.vizSummary.textContent = 'Empty network';
    } else {
      els.vizSummary.textContent = `${state.junctions.length} Junctions · ${state.roads.length} Roads · ${unknownVars.length} Unknown(s)`;
    }
  }

  function refreshAll(clearPreviousResults = true) {
    if (clearPreviousResults) {
      clearResults(false);
    }
    suggestNextNames();
    updateJunctionDropdowns();
    renderJunctionChips();
    renderEquationsAndMatrix();
    renderNetwork();

    if (state.junctions.length > 0 && state.roads.length > 0 && !lastAnalysis) {
      updateStepper(2);
    } else if (!lastAnalysis) {
      updateStepper(1);
    }

    saveNetwork();
  }

  // --- CRUD Handlers ---

  function addJunction() {
    const res = TrafficNetwork.addJunction(state, els.junctionInput.value);
    if (!res.ok) {
      showAlert(res.error, 'danger');
      els.junctionInput.focus();
      return;
    }
    showAlert('');
    els.junctionInput.value = '';
    refreshAll(true);
    els.junctionInput.focus();
  }

  function removeJunction(name) {
    const res = TrafficNetwork.removeJunction(state, name);
    if (!res.ok) {
      showAlert(res.error, 'danger');
      return;
    }
    const msg =
      res.removedRoadsCount > 0
        ? `Removed junction "${name}" and ${res.removedRoadsCount} connected road(s).`
        : `Removed junction "${name}".`;
    showAlert(msg, 'info');
    refreshAll(true);
  }

  function addRoad() {
    const res = TrafficNetwork.addRoad(state, {
      id: els.roadIdInput.value,
      from: els.roadFromSelect.value,
      to: els.roadToSelect.value,
      isUnknown: els.roadUnknownCheck.checked,
      volume: els.roadVolumeInput.value
    });

    if (!res.ok) {
      showAlert(res.error, 'danger');
      return;
    }

    showAlert('');
    els.roadIdInput.value = '';
    els.roadVolumeInput.value = '';
    refreshAll(true);
    els.roadIdInput.focus();
  }

  function removeRoad(id) {
    const res = TrafficNetwork.removeRoad(state, id);
    if (!res.ok) {
      showAlert(res.error, 'danger');
      return;
    }
    showAlert('');
    refreshAll(true);
  }

  function loadSampleNetwork(sampleKey) {
    const samples = TrafficNetwork.getSampleNetworks();
    const chosen = samples[sampleKey || els.sampleSelect.value];
    if (!chosen) return;

    state.junctions = chosen.junctions.slice();
    state.roads = chosen.roads.map((r) => Object.assign({}, r));

    showAlert(`Loaded sample: ${chosen.name}. Review the equations below and click "Solve Traffic Flow".`, 'info');
    refreshAll(true);
  }

  function resetNetwork() {
    state.junctions = [];
    state.roads = [];
    els.roadIdInput.value = '';
    els.roadVolumeInput.value = '';
    els.roadUnknownCheck.checked = false;
    els.roadVolumeInput.disabled = false;
    showAlert('');
    try { localStorage.removeItem(PERSIST_KEY); } catch {}
    refreshAll(true);
  }

  function clearResults(scrollNotice = true) {
    lastAnalysis = null;
    lastChartArgs = null;
    if (trafficChart) { trafficChart.destroy(); trafficChart = null; }
    if (els.resultsSection) els.resultsSection.classList.add('d-none');
    if (els.verificationSection) els.verificationSection.classList.add('d-none');
    if (els.resultsBannerSlot) els.resultsBannerSlot.innerHTML = '';
    if (els.resultsMetrics) els.resultsMetrics.innerHTML = '';
    if (els.solutionTableSlot) els.solutionTableSlot.innerHTML = '';
    if (els.freeVarPanel) els.freeVarPanel.innerHTML = '';
    if (els.contradictionPanel) els.contradictionPanel.innerHTML = '';
    if (els.sensitivityPanel) els.sensitivityPanel.innerHTML = '';
    if (els.verificationSummary) els.verificationSummary.innerHTML = '';
    if (els.verificationTableSlot) els.verificationTableSlot.innerHTML = '';
    if (els.rrefStepsContainer) { els.rrefStepsContainer.innerHTML = ''; els.rrefStepsContainer.classList.add('d-none'); }
    if (els.resultsToolbar) els.resultsToolbar.classList.add('d-none');
    if (els.chartCard) els.chartCard.classList.add('d-none');
  }

  /* ============================================================
   * v2 — SOLVE PIPELINE
   * ============================================================ */
  function doSolve() {
    if (!state.roads.length || !state.junctions.length) {
      showAlert('Add junctions and roads first.', 'warning');
      return;
    }
    els.solveBtn.setAttribute('aria-busy', 'true');
    els.solveBtn.disabled = true;
    try {
      const { equations, roadsWithVars, unknownVars } = TrafficNetwork.generateEquations(state.junctions, state.roads);
      const { A, b, equationLabels } = TrafficSolver.buildCoefficientMatrix(equations, unknownVars);
      const result = TrafficSolver.solve(A, b);
      lastAnalysis = { equations, roadsWithVars, unknownVars, A, b, equationLabels, result };
      renderResults(lastAnalysis);
      renderVerification(lastAnalysis);
      updateStepper(4);
      if (els.resultsSection) {
        els.resultsSection.classList.remove('d-none');
        els.resultsSection.setAttribute('tabindex', '-1');
        els.resultsSection.focus?.();
      }
      if (els.verificationSection) els.verificationSection.classList.remove('d-none');
      if (els.resultsToolbar) els.resultsToolbar.classList.remove('d-none');
      // Auto-render RREF if the user has clicked "show steps" before
      if (els.rrefStepsContainer && !els.rrefStepsContainer.classList.contains('d-none')) {
        renderRrefSteps(lastAnalysis);
      }
    } catch (err) {
      console.error(err);
      showAlert('Solver error: ' + err.message, 'danger');
    } finally {
      els.solveBtn.removeAttribute('aria-busy');
      els.solveBtn.disabled = false;
    }
  }

  /* ============================================================
   * v2 — RESULTS RENDERER
   * ============================================================ */
  function statusBanner(status, extra) {
    const map = {
      unique:   ['status-success', '✅ Unique solution found. All road flows determined.'],
      infinite: ['status-warning', '⚠ Underdetermined system — infinitely many solutions.'],
      none:     ['status-danger',  '❌ Inconsistent system — no solution satisfies all junctions.'],
      allknown: ['status-violet',  'ℹ All roads known — conservation check only (0 unknowns).']
    };
    const entry = map[status] || ['status-warning', 'Unknown status.'];
    const cls = entry[0];
    const txt = entry[1];
    return `<div class="result-banner ${cls} mb-3" role="status">
      <strong>${txt}</strong>
      ${extra ? `<div class="small mt-1">${extra}</div>` : ''}
    </div>`;
  }

  function renderResults(analysis) {
    const { result, roadsWithVars, unknownVars } = analysis;
    const status = result.status;

    let banner = '';
    if (status === 'none') banner = statusBanner('none', 'Rows reducing to 0 = c (c ≠ 0) are contradictory.');
    else if (status === 'infinite') banner = statusBanner('infinite', 'Free variable(s): ' + (result.freeVars || []).join(', '));
    else if (unknownVars.length === 0) banner = statusBanner('allknown');
    else banner = statusBanner('unique');

    const solution = result.solution || {};
    const negatives = unknownVars.filter(v => solution[v] < -1e-9);
    if (negatives.length) {
      banner += `<div class="alert alert-danger mb-3" role="alert">
        ⚠ Physical infeasibility: road(s) <strong>${negatives.join(', ')}</strong> have negative flow.
        A real network cannot have negative vehicles/hour.
      </div>`;
    }
    els.resultsBannerSlot.innerHTML = banner;

    els.resultsMetrics.innerHTML = `
      <div class="col-6 col-md-3"><div class="metric-tile metric-cyan">
        <div class="metric-label">rank(A)</div><div class="metric-value">${result.rankA ?? '—'}</div></div></div>
      <div class="col-6 col-md-3"><div class="metric-tile metric-teal">
        <div class="metric-label">rank([A|b])</div><div class="metric-value">${result.rankAb ?? '—'}</div></div></div>
      <div class="col-6 col-md-3"><div class="metric-tile metric-violet">
        <div class="metric-label">Unknowns</div><div class="metric-value">${unknownVars.length}</div></div></div>
      <div class="col-6 col-md-3"><div class="metric-tile metric-emerald">
        <div class="metric-label">Free vars</div><div class="metric-value">${(result.freeVars || []).length}</div></div></div>`;

    const rows = roadsWithVars.map(r => {
      const val = r.isUnknown ? (solution[r.variable] ?? null) : Number(r.volume);
      const neg = val !== null && val < -1e-9;
      const cls = neg ? 'row-negative' : (r.isUnknown ? 'row-solved' : '');
      const badge = val === null
        ? '<span class="badge-pill badge-amber">free</span>'
        : neg ? '<span class="badge-pill badge-invalid">✗ negative</span>'
              : '<span class="badge-pill badge-valid">✓ valid</span>';
      return `<tr class="${cls}">
        <td class="fw-semibold">${escapeHtml(r.id)}</td>
        <td>${escapeHtml(r.from)} <span class="text-teal">&rarr;</span> ${escapeHtml(r.to)}</td>
        <td>${r.isUnknown ? `<span class="badge-pill badge-unknown">Unknown (${escapeHtml(r.variable)})</span>` : '<span class="badge-pill badge-known">Known</span>'}</td>
        <td>${val === null ? '—' : TrafficSolver.formatNumber(val)}</td>
        <td>${badge}</td>
      </tr>`;
    }).join('');

    els.solutionTableSlot.innerHTML = `
      <h6 class="text-uppercase tracking-wide text-muted-soft mb-2">Road Flows</h6>
      <div class="table-responsive"><table class="table table-theme align-middle mb-0">
        <thead><tr><th>Road</th><th>From → To</th><th>Type</th><th>Flow (veh/h)</th><th>Status</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;

    // Free-variable panel
    els.freeVarPanel.innerHTML = '';
    if (status === 'infinite' && result.freeVars?.length) {
      els.freeVarPanel.innerHTML = `
        <div class="app-card p-3">
          <h6 class="fw-bold mb-2">Pick free-variable values</h6>
          <p class="small text-muted-soft mb-2">General solution: x = x₀ + Σ tᵢ·vᵢ. Keep all flows ≥ 0.</p>
          <div class="row g-2">
            ${result.freeVars.map(t => `
              <div class="col-6 col-md-3">
                <label class="form-label small text-muted-soft mb-1" for="fv-${escapeHtml(t)}">${escapeHtml(t)}</label>
                <input id="fv-${escapeHtml(t)}" data-free-var="${escapeHtml(t)}" type="number" min="0" step="1" value="0" class="form-control form-control-sm theme-input">
              </div>`).join('')}
          </div>
        </div>`;
      els.freeVarPanel.querySelectorAll('[data-free-var]').forEach(inp => {
        inp.addEventListener('input', () => recomputeWithFreeVars(analysis));
      });
    }

    // Contradiction panel
    els.contradictionPanel.innerHTML = status === 'none' ? `
      <div class="app-card p-3 contradiction-box">
        <h6 class="fw-bold mb-2 text-danger-bright">Conflicting rows</h6>
        <p class="small mb-0">One or more junction equations cannot be satisfied simultaneously. Review the highlighted rows in the equations table (Step 2).</p>
      </div>` : '';

    // Sensitivity panel
    els.sensitivityPanel.innerHTML = '';
    if (status === 'unique' && unknownVars.length > 0) {
      const knownRoads = state.roads.filter(r => !r.isUnknown);
      if (knownRoads.length) {
        els.sensitivityPanel.innerHTML = `
          <div class="app-card p-3">
            <h6 class="fw-bold mb-2">What-if: adjust a known count</h6>
            ${knownRoads.map(r => `
              <div class="mb-2">
                <label class="form-label small text-muted-soft mb-1" for="sens-${escapeHtml(r.id)}">${escapeHtml(r.id)} (${escapeHtml(r.from)}→${escapeHtml(r.to)})</label>
                <input id="sens-${escapeHtml(r.id)}" data-sens-road="${escapeHtml(r.id)}" type="range"
                       min="${Math.max(0, Number(r.volume) * 0.5)}" max="${Number(r.volume) * 1.5}" step="1"
                       value="${Number(r.volume)}" class="form-range">
                <span class="small text-muted-soft" data-sens-val="${escapeHtml(r.id)}">${Number(r.volume)} veh/h</span>
              </div>`).join('')}
          </div>`;
        els.sensitivityPanel.querySelectorAll('[data-sens-road]').forEach(inp => {
          inp.addEventListener('input', debounce(() => recomputeWithSensitivity(analysis), 80));
        });
      }
    }

    renderChart(analysis);
  }

  function recomputeWithFreeVars(analysis) {
    const picks = {};
    els.freeVarPanel?.querySelectorAll('[data-free-var]').forEach(inp => {
      picks[inp.dataset.freeVar] = Number(inp.value) || 0;
    });
    if (typeof analysis.result.evalParticular === 'function') {
      Object.assign(analysis.result.solution, analysis.result.evalParticular(picks));
    }
    renderResults(analysis);
    renderVerification(analysis);
  }

  function recomputeWithSensitivity(analysis) {
    const adjusted = state.roads.map(r => ({ ...r }));
    els.sensitivityPanel?.querySelectorAll('[data-sens-road]').forEach(inp => {
      const id = inp.dataset.sensRoad;
      const v = Number(inp.value);
      const road = adjusted.find(r => r.id === id);
      if (road) road.volume = v;
      const label = els.sensitivityPanel.querySelector(`[data-sens-val="${id}"]`);
      if (label) label.textContent = `${v} veh/h`;
    });
    try {
      const { equations, roadsWithVars, unknownVars } = TrafficNetwork.generateEquations(state.junctions, adjusted);
      const { A, b, equationLabels } = TrafficSolver.buildCoefficientMatrix(equations, unknownVars);
      const result = TrafficSolver.solve(A, b);
      const next = { equations, roadsWithVars, unknownVars, A, b, equationLabels, result };
      lastAnalysis = next;
      renderResults(next);
      renderVerification(next);
    } catch (err) {
      console.error('Sensitivity recompute failed:', err);
    }
  }

  /* ============================================================
   * v2 — VERIFICATION RENDERER
   * ============================================================ */
  function renderVerification(analysis) {
    const { equations, result } = analysis;
    const tol = Number(els.verifyTolerance?.value) || 1e-6;

    if (result.status === 'none') {
      els.verificationSummary.innerHTML = `<div class="alert alert-warning mb-0 small">Cannot verify — system has no solution.</div>`;
      els.verificationTableSlot.innerHTML = '';
      return;
    }
    if (result.status === 'infinite' && !result.solution) {
      els.verificationSummary.innerHTML = `<div class="alert alert-warning mb-0 small">Cannot verify a single vector — pick free-variable values above.</div>`;
      els.verificationTableSlot.innerHTML = '';
      return;
    }

    const solution = result.solution || {};
    const valOf = (r) => r.isUnknown ? (solution[r.variable] ?? 0) : Number(r.volume) || 0;

    let failures = 0;
    const rows = equations.map(eq => {
      const inSum = eq.incomingRoads.reduce((s, r) => s + valOf(r), 0);
      const outSum = eq.outgoingRoads.reduce((s, r) => s + valOf(r), 0);
      const resid = inSum - outSum;
      const ok = Math.abs(resid) <= tol;
      if (!ok) failures++;
      return `<tr class="${ok ? 'row-solved' : 'row-negative'}">
        <td class="fw-bold text-cyan">${escapeHtml(eq.junction)}</td>
        <td>${TrafficSolver.formatNumber(inSum)}</td>
        <td>${TrafficSolver.formatNumber(outSum)}</td>
        <td>${TrafficSolver.formatNumber(resid)}</td>
        <td>${ok ? '<span class="badge-pill badge-valid">✓</span>' : '<span class="badge-pill badge-invalid">✗</span>'}</td>
      </tr>`;
    }).join('');

    const n = equations.length;
    els.verificationSummary.innerHTML = failures === 0
      ? `<div class="alert alert-success mb-0 small">All ${n} junction equations verified within tolerance ${tol}.</div>`
      : `<div class="alert alert-danger mb-0 small">${failures} of ${n} junctions failed verification.</div>`;

    els.verificationTableSlot.innerHTML = `
      <div class="table-responsive"><table class="table table-theme align-middle mb-0">
        <thead><tr><th>Junction</th><th>Incoming</th><th>Outgoing</th><th>Residual (in−out)</th><th>Result</th></tr></thead>
        <tbody>${rows}</tbody></table></div>`;
  }

  /* ============================================================
   * v2 — RREF VIEWER
   * ============================================================ */
  function renderRrefSteps(analysis) {
    if (!els.rrefStepsContainer) return;
    const steps = analysis?.result?.steps;
    if (!steps || !steps.length) {
      els.rrefStepsContainer.innerHTML = `<div class="alert alert-warning small mb-0">Solver did not expose row-operation steps.</div>`;
      els.rrefStepsContainer.classList.remove('d-none');
      return;
    }
    const capped = steps.slice(0, 200);
    els.rrefStepsContainer.innerHTML = capped.map((s, i) => {
      const desc = s.description || s.op || s.text || '';
      const matrix = s.matrix || s.M || [];
      return `
        <div class="app-card p-2 mb-2">
          <div class="small fw-semibold text-violet mb-1">Step ${i + 1}: ${escapeHtml(desc)}</div>
          <div class="table-responsive"><table class="table table-sm matrix-table mb-0"><tbody>
            ${matrix.map(row => `<tr>${row.map(c => `<td>${TrafficSolver.formatNumber(c)}</td>`).join('')}</tr>`).join('')}
          </tbody></table></div>
        </div>`;
    }).join('') +
      (steps.length > 200 ? `<div class="alert alert-warning small">Showing first 200 of ${steps.length} steps.</div>` : '');
    els.rrefStepsContainer.classList.remove('d-none');
  }

  /* ============================================================
   * v2 — CHART
   * ============================================================ */
  function renderChart(analysis) {
    if (!els.chartCard || !els.trafficChartCanvas) return;
    const { roadsWithVars, result } = analysis;
    const solution = result.solution || {};
    const labels = roadsWithVars.map(r => r.id);
    const data = roadsWithVars.map(r => r.isUnknown ? (solution[r.variable] ?? 0) : Number(r.volume) || 0);
    const colors = roadsWithVars.map(r => {
      const v = r.isUnknown ? (solution[r.variable] ?? 0) : Number(r.volume) || 0;
      if (v < -1e-9) return 'rgba(249,115,115,0.88)';
      return r.isUnknown ? 'rgba(16,185,129,0.85)' : 'rgba(20,184,166,0.85)';
    });

    if (trafficChart) trafficChart.destroy();
    if (!data.length) { els.chartCard.classList.add('d-none'); return; }
    if (typeof Chart === 'undefined') {
      els.chartCard.classList.add('d-none');
      return;
    }
    els.chartCard.classList.remove('d-none');

    trafficChart = new Chart(els.trafficChartCanvas.getContext('2d'), {
      type: 'bar',
      data: { labels, datasets: [{ label: 'Flow (veh/h)', data, backgroundColor: colors, borderRadius: 4 }] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { display: false }, tooltip: { callbacks: {
          title: (items) => { const r = roadsWithVars[items[0].dataIndex]; return `${r.id} (${r.from}→${r.to})`; }
        } } },
        scales: { y: { beginAtZero: true, grid: { color: 'rgba(71,85,105,0.14)' } } }
      }
    });
  }

  /* ============================================================
   * v2 — EXPORTS
   * ============================================================ */
  function download(filename, content, mime = 'text/plain') {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  function exportCSV() {
    if (!lastAnalysis) return;
    const { roadsWithVars, result } = lastAnalysis;
    const solution = result.solution || {};
    const lines = ['road,from,to,type,value,status'];
    roadsWithVars.forEach(r => {
      const v = r.isUnknown ? (solution[r.variable] ?? '') : Number(r.volume);
      const status = r.isUnknown ? (v === '' ? 'free' : (v < 0 ? 'negative' : 'valid')) : 'known';
      lines.push([r.id, r.from, r.to, r.isUnknown ? 'unknown' : 'known', v, status].join(','));
    });
    download(`traffic-solution-${Date.now()}.csv`, lines.join('\n'), 'text/csv');
  }

  function exportLatex() {
    if (!lastAnalysis) return;
    const { A, b, equations } = lastAnalysis;
    const mat = (M) => `\\begin{bmatrix}\n${M.map(row => row.join(' & ')).join(' \\\\\n')}\n\\end{bmatrix}`;
    let tex = '% Traffic Flow Analyzer export\n';
    tex += `\\[ A = ${mat(A)},\\quad b = ${mat(b.map(v => [v]))} \\]\n`;
    tex += '\\begin{align*}\n' + equations.map(eq => `${eq.junction}: &\\quad ${eq.equationString}`).join(' \\\\\n') + '\n\\end{align*}\n';
    download(`traffic-system-${Date.now()}.tex`, tex, 'text/x-tex');
    if (navigator.clipboard) navigator.clipboard.writeText(tex).catch(() => {});
  }

  function shareURL() {
    const payload = { junctions: state.junctions, roads: state.roads };
    let b64;
    try {
      b64 = btoa(unescape(encodeURIComponent(JSON.stringify(payload))))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    } catch (e) {
      showAlert('Could not encode network.', 'danger');
      return;
    }
    const url = `${location.origin}${location.pathname}?net=${b64}`;
    if (navigator.clipboard) navigator.clipboard.writeText(url).catch(() => {});
    showAlert('Share URL copied to clipboard.', 'info');
  }

  function restoreFromURL() {
    const p = new URLSearchParams(location.search).get('net');
    if (!p) return false;
    try {
      const json = decodeURIComponent(escape(atob(p.replace(/-/g, '+').replace(/_/g, '/'))));
      const data = JSON.parse(json);
      if (!Array.isArray(data.junctions) || !Array.isArray(data.roads)) throw new Error('bad payload');
      state.junctions = data.junctions;
      state.roads = data.roads;
      refreshAll(true);
      return true;
    } catch (e) {
      showAlert('Invalid shared link.', 'danger');
      return false;
    }
  }

  /* ============================================================
   * v2 — PERSISTENCE
   * ============================================================ */
  const PERSIST_KEY = 'tfa-network';
  const debounce = (fn, ms) => {
    let t;
    return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
  };
  const saveNetwork = debounce(() => {
    try {
      localStorage.setItem(PERSIST_KEY, JSON.stringify({
        junctions: state.junctions, roads: state.roads, savedAt: Date.now()
      }));
    } catch (e) { /* quota / private mode — ignore */ }
  }, 400);

  function maybeOfferRestore() {
    if (new URLSearchParams(location.search).get('net')) return;
    try {
      const raw = localStorage.getItem(PERSIST_KEY);
      if (!raw) return;
      const data = JSON.parse(raw);
      if ((!data.junctions || !data.junctions.length) && (!data.roads || !data.roads.length)) return;
      if (!els.persistToast) return;
      els.persistToast.classList.remove('d-none');
      els.persistToast.innerHTML = `Restore last network (${data.junctions.length} junctions, ${data.roads.length} roads)?
        <button id="restore-yes" class="btn btn-sm btn-accent ms-2">Restore</button>
        <button id="restore-no" class="btn btn-sm btn-outline-soft ms-1">Dismiss</button>`;
      const yes = document.getElementById('restore-yes');
      const no = document.getElementById('restore-no');
      if (yes) yes.onclick = () => {
        state.junctions = data.junctions;
        state.roads = data.roads;
        els.persistToast.classList.add('d-none');
        refreshAll(true);
      };
      if (no) no.onclick = () => els.persistToast.classList.add('d-none');
    } catch (e) { /* ignore */ }
  }

  /* ============================================================
   * v2 — TEST CASES
   * ============================================================ */
  const TEST_CASES = {
    'unique-4node': {
      name: 'Unique 4-node',
      junctions: ['A', 'B', 'C', 'D'],
      roads: [
        { id: 'R1', from: 'A', to: 'B', isUnknown: false, volume: 120 },
        { id: 'R2', from: 'A', to: 'C', isUnknown: true },
        { id: 'R3', from: 'B', to: 'C', isUnknown: false, volume: 20 },
        { id: 'R4', from: 'B', to: 'D', isUnknown: true },
        { id: 'R5', from: 'C', to: 'D', isUnknown: false, volume: 70 },
        { id: 'R6', from: 'D', to: 'A', isUnknown: true }
      ]
    },
    'infinite-3node': {
      name: 'Infinite 3-node',
      junctions: ['A', 'B', 'C'],
      roads: [
        { id: 'R1', from: 'A', to: 'B', isUnknown: true },
        { id: 'R2', from: 'B', to: 'C', isUnknown: true },
        { id: 'R3', from: 'C', to: 'A', isUnknown: true },
        { id: 'R4', from: 'A', to: 'C', isUnknown: false, volume: 30 }
      ]
    },
    'inconsistent-3node': {
      name: 'Inconsistent 3-node',
      junctions: ['A', 'B', 'C'],
      roads: [
        { id: 'R1', from: 'A', to: 'B', isUnknown: false, volume: 10 },
        { id: 'R2', from: 'B', to: 'A', isUnknown: false, volume: 20 },
        { id: 'R3', from: 'A', to: 'C', isUnknown: true },
        { id: 'R4', from: 'C', to: 'A', isUnknown: true }
      ]
    },
    'negative-4node': {
      name: 'Negative-flow 4-node',
      junctions: ['A', 'B', 'C', 'D'],
      roads: [
        { id: 'R1', from: 'A', to: 'B', isUnknown: true },
        { id: 'R2', from: 'B', to: 'C', isUnknown: false, volume: 50 },
        { id: 'R3', from: 'C', to: 'D', isUnknown: true },
        { id: 'R4', from: 'D', to: 'A', isUnknown: false, volume: 200 }
      ]
    },
    'allknown': {
      name: 'All known',
      junctions: ['A', 'B'],
      roads: [
        { id: 'R1', from: 'A', to: 'B', isUnknown: false, volume: 40 },
        { id: 'R2', from: 'B', to: 'A', isUnknown: false, volume: 40 }
      ]
    }
  };

  function loadTestCase(key) {
    const tc = TEST_CASES[key];
    if (!tc) return;
    state.junctions = tc.junctions.slice();
    state.roads = tc.roads.map(r => ({ ...r }));
    showAlert(`Loaded test case: ${tc.name}`, 'info');
    refreshAll(true);
    const eqSection = document.getElementById('equations-section');
    if (eqSection) eqSection.scrollIntoView({ behavior: 'smooth' });
  }

  function runAllTests() {
    if (!els.devTestOutput) return;
    const results = [];
    Object.entries(TEST_CASES).forEach(([key, tc]) => {
      state.junctions = tc.junctions.slice();
      state.roads = tc.roads.map(r => ({ ...r }));
      try {
        const { equations, unknownVars } = TrafficNetwork.generateEquations(state.junctions, state.roads);
        const { A, b } = TrafficSolver.buildCoefficientMatrix(equations, unknownVars);
        const result = TrafficSolver.solve(A, b);
        const expected = key.replace(/-.*$/, '');
        const passed = (expected === 'unique' && result.status === 'unique')
          || (expected === 'infinite' && result.status === 'infinite')
          || (expected === 'inconsistent' && result.status === 'none')
          || (expected === 'negative' && result.status === 'unique' && Object.values(result.solution || {}).some(v => v < -1e-9))
          || (expected === 'allknown' && result.status === 'unique');
        results.push({ key, status: result.status, passed });
      } catch (e) {
        results.push({ key, status: 'error: ' + e.message, passed: false });
      }
    });
    els.devTestOutput.hidden = false;
    els.devTestOutput.innerHTML = '<h6>Dev test results</h6>' + results.map(r =>
      `<div>${r.passed ? '✅' : '❌'} <code>${escapeHtml(r.key)}</code> → ${escapeHtml(r.status)}</div>`
    ).join('');
    console.table(results);
  }

  /* ============================================================
   * v2 — EVENT WIRING
   * ============================================================ */
  function wireEvents() {
    // Existing builder events
    els.addJunctionBtn?.addEventListener('click', addJunction);
    els.addRoadBtn?.addEventListener('click', addRoad);
    els.junctionInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addJunction(); }
    });
    els.roadVolumeInput?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); addRoad(); }
    });
    els.roadUnknownCheck?.addEventListener('change', () => {
      els.roadVolumeInput.disabled = els.roadUnknownCheck.checked;
    });

    els.junctionList?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-junction]');
      if (btn) removeJunction(btn.getAttribute('data-remove-junction'));
    });
    els.roadTableBody?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-road]');
      if (btn) removeRoad(btn.getAttribute('data-remove-road'));
    });

    els.loadSampleBtn?.addEventListener('click', () => loadSampleNetwork());
    els.resetNetworkBtn?.addEventListener('click', resetNetwork);

    // Solve / clear
    els.solveBtn?.addEventListener('click', doSolve);
    els.clearResultsBtn?.addEventListener('click', () => {
      clearResults(true);
      updateStepper(2);
      showAlert('Results cleared. Modify inputs and solve again.', 'info');
    });

    // Ctrl/Cmd+Enter to solve from anywhere
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        e.preventDefault();
        doSolve();
      }
    });

    // RREF toggle
    els.showStepsBtn?.addEventListener('click', () => {
      if (!lastAnalysis) {
        showAlert('Solve the system first to see elimination steps.', 'warning');
        return;
      }
      renderRrefSteps(lastAnalysis);
    });

    // Test cases
    els.loadTestcaseBtn?.addEventListener('click', () => {
      const key = els.testcaseSelect?.value;
      if (key) loadTestCase(key);
    });

    // Exports
    els.exportCsvBtn?.addEventListener('click', exportCSV);
    els.exportLatexBtn?.addEventListener('click', exportLatex);
    els.shareUrlBtn?.addEventListener('click', shareURL);

    // Verification tolerance change
    els.verifyTolerance?.addEventListener('change', () => {
      if (lastAnalysis) renderVerification(lastAnalysis);
    });

    // Dev test runner (only if ?dev=1)
    if (new URLSearchParams(location.search).get('dev') === '1' && els.devRunTestsBtn) {
      els.devRunTestsBtn.hidden = false;
      els.devRunTestsBtn.addEventListener('click', runAllTests);
    }
  }

  /* ============================================================
   * v2 — THEME TOGGLE (existing behavior)
   * ============================================================ */
  function initThemeToggle() {
    const btn = els.themeToggleBtn;
    if (!btn) return;

    function applyTheme(theme) {
      document.documentElement.setAttribute('data-theme', theme);
      btn.setAttribute('aria-checked', theme === 'dark' ? 'true' : 'false');
      try { localStorage.setItem(THEME_STORAGE_KEY, theme); } catch {}
    }

    const current = document.documentElement.getAttribute('data-theme') || 'light';
    btn.setAttribute('aria-checked', current === 'dark' ? 'true' : 'false');

    btn.addEventListener('click', () => {
      const now = document.documentElement.getAttribute('data-theme') || 'light';
      applyTheme(now === 'dark' ? 'light' : 'dark');
    });
  }

  /* ============================================================
   * v2 — SCROLL REVEAL
   * ============================================================ */
  function initScrollReveal() {
    if (!document.documentElement.classList.contains('anim-ready')) return;
    if (!('IntersectionObserver' in window)) return;
    const observer = new IntersectionObserver((entries) => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    document.querySelectorAll('.reveal-on-scroll').forEach(el => observer.observe(el));
  }

  /* ============================================================
   * BOOT
   * ============================================================ */
  function boot() {
    cacheDom();
    populateSampleDropdown();
    populateTestcaseDropdown();
    initThemeToggle();

    const restored = restoreFromURL();
    if (!restored) maybeOfferRestore();

    refreshAll(true);
    wireEvents();
    initScrollReveal();
    updateStepper(1);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();