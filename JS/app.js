/**
 * app.js
 * UI controller connecting the Traffic Network Builder, live SVG visualization,
 * equation generator, mathematical solver, Chart.js visualization, and verification table.
 */
(function () {
  'use strict';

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
    els.resultsContent = document.getElementById('results-content');
    els.chartCard = document.getElementById('chart-card');
    els.trafficChartCanvas = document.getElementById('traffic-chart');

    els.verificationSection = document.getElementById('verification-section');
    els.verificationContent = document.getElementById('verification-content');

    els.stepIndicators = document.querySelectorAll('.workflow-step');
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

  function suggestNextNames() {
    // Helpful non-intrusive placeholders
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
      const optF = new Option('Add junctions first', '');
      const optT = new Option('Add junctions first', '');
      els.roadFromSelect.add(optF);
      els.roadToSelect.add(optT);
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

    // Render Augmented Matrix [A | b]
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
    refreshAll(true);
  }

  function clearResults(scrollNotice = true) {
    lastAnalysis = null;
    lastChartArgs = null;
    if (trafficChart) {
      trafficChart.destroy();
      trafficChart = null;
    }
    if (els.resultsSection) els.resultsSection.classList.add('d-none');
    if (els.verificationSection) els.verificationSection.classList.add('d-none');
    if (els.chartCard) els.chartCard.classList.add('d-none');
    if (els.resultsContent) els.resultsContent.innerHTML = '';
    if (els.verificationContent) els.verificationContent.innerHTML = '';

    if (scrollNotice) {
      renderNetwork();
      updateStepper(state.roads.length > 0 ? 2 : 1);
    }
  }

  // --- Solving & Displaying Results ---

  function handleSolveClick() {
    if (state.junctions.length === 0 || state.roads.length === 0) {
      showAlert('Please add junctions and at least one road before solving.', 'warning');
      return;
    }
    showAlert('');

    // Brief calculation animation for clear visual feedback
    const originalHtml = els.solveBtn.innerHTML;
    els.solveBtn.disabled = true;
    els.solveBtn.innerHTML =
      '<span class="spinner-border spinner-border-sm me-2" role="status" aria-hidden="true"></span>Solving System...';

    setTimeout(() => {
      try {
        runSolvePipeline();
      } finally {
        els.solveBtn.disabled = false;
        els.solveBtn.innerHTML = originalHtml;
      }
    }, 180);
  }

  function runSolvePipeline() {
    const generated = TrafficNetwork.generateEquations(state.junctions, state.roads);
    const { equations, roadsWithVars, unknownVars, knownRoads } = generated;
    const { A, b, equationLabels } = TrafficSolver.buildCoefficientMatrix(equations, unknownVars);
    const solverResult = TrafficSolver.solveLinearSystem(A, b, unknownVars, knownRoads);
    const verification = TrafficVerification.verifySolution(equations, roadsWithVars, solverResult);

    lastAnalysis = {
      generated,
      matrix: { A, b, equationLabels },
      solverResult,
      verification
    };

    displayResults(lastAnalysis);
    renderNetwork();
    updateStepper(4);

    if (els.resultsSection) {
      els.resultsSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function displayResults(analysis) {
    const { generated, solverResult, verification } = analysis;
    const { equations, roadsWithVars, unknownVars } = generated;
    const { rrefResult, classification, solution, parametric, physicalValidation } = solverResult;

    els.resultsSection.classList.remove('d-none');
    els.verificationSection.classList.remove('d-none');
    els.resultsSection.classList.add('is-visible');
    els.verificationSection.classList.add('is-visible');

    // Classification banner styling (Emerald for unique valid, Violet for infinite, Coral for error/invalid)
    let statusClass = 'status-success';
    let statusTitle = classification.label;
    let statusSubtitle = '';
    let statusIconHtml =
      '<span class="status-icon icon-emerald" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg></span>';

    if (classification.type === 'unique') {
      if (physicalValidation.isPhysicallyValid) {
        statusClass = 'status-success';
        statusTitle =
          unknownVars.length === 0
            ? 'Consistent Network (All Flows Known)'
            : 'Unique & Physically Valid Solution Found';
        statusSubtitle =
          unknownVars.length === 0
            ? 'All road volumes were given and satisfy traffic conservation at every junction.'
            : 'Every unknown traffic volume has a single non-negative solution satisfying all junction equations.';
      } else {
        statusClass = 'status-danger';
        statusTitle = 'Mathematically Unique, But Physically Invalid';
        statusSubtitle = physicalValidation.message;
        statusIconHtml =
          '<span class="status-icon icon-coral" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="M12 8v4"/><path d="M12 16h.01"/></svg></span>';
      }
    } else if (classification.type === 'infinite') {
      statusClass = physicalValidation.hasNonnegativeSolution ? 'status-violet' : 'status-danger';
      statusTitle = 'Infinitely Many Mathematical Solutions';
      statusSubtitle =
        'The entered measurements are insufficient to determine all unknown flows uniquely. Additional measured traffic counts are needed.';
      statusIconHtml = physicalValidation.hasNonnegativeSolution
        ? '<span class="status-icon icon-violet" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M18.178 8c5.096 0 5.096 8 0 8-5.095 0-7.133-8-12.739-8-4.585 0-4.585 8 0 8 5.606 0 7.644-8 12.74-8z"/></svg></span>'
        : '<span class="status-icon icon-coral" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg></span>';
    } else {
      statusClass = 'status-danger';
      statusTitle = 'No Solution — Contradictory Traffic Network';
      statusSubtitle =
        'The entered known traffic counts contradict the junction conservation rule (Incoming = Outgoing). Please check your measured road volumes.';
      statusIconHtml =
        '<span class="status-icon icon-coral" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg></span>';
    }

    const physicalBadge = physicalValidation.isPhysicallyValid
      ? '<span class="badge-pill badge-valid">Physically Valid (All Flows &ge; 0)</span>'
      : '<span class="badge-pill badge-invalid">Physically Invalid</span>';

    let bodyHtml = `
      <div class="result-banner ${statusClass} mb-4">
        <div class="d-flex flex-wrap justify-content-between align-items-start gap-3">
          <div class="d-flex align-items-start gap-3">
            ${statusIconHtml}
            <div>
              <h4 class="h5 mb-1 fw-bold">${escapeHtml(statusTitle)}</h4>
              <p class="mb-0 small opacity-90">${escapeHtml(statusSubtitle)}</p>
            </div>
          </div>
          <div>${physicalBadge}</div>
        </div>
      </div>

      <div class="row g-3 mb-4">
        <div class="col-6 col-md-3">
          <div class="metric-tile metric-cyan">
            <div class="metric-label">rank(A)</div>
            <div class="metric-value">${rrefResult.rankA}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="metric-tile metric-teal">
            <div class="metric-label">rank([A|b])</div>
            <div class="metric-value">${rrefResult.rankAb}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="metric-tile metric-violet">
            <div class="metric-label">Unknowns</div>
            <div class="metric-value">${rrefResult.numUnknowns}</div>
          </div>
        </div>
        <div class="col-6 col-md-3">
          <div class="metric-tile metric-emerald">
            <div class="metric-label">Equations</div>
            <div class="metric-value">${rrefResult.numRows}</div>
          </div>
        </div>
      </div>
    `;

    // Case-specific sections
    if (classification.type === 'unique') {
      bodyHtml += buildUniqueResultHtml(roadsWithVars, solution, physicalValidation);
      renderTrafficChart(roadsWithVars, solution);
    } else if (classification.type === 'infinite') {
      bodyHtml += buildInfiniteResultHtml(roadsWithVars, parametric, physicalValidation);
      if (physicalValidation.sampleFeasibleSolution) {
        renderTrafficChart(roadsWithVars, physicalValidation.sampleFeasibleSolution, true);
      } else {
        els.chartCard.classList.add('d-none');
      }
    } else {
      bodyHtml += buildNoSolutionResultHtml(equations, rrefResult);
      els.chartCard.classList.add('d-none');
    }

    // Expandable Advanced Diagnostics (RREF Matrix)
    bodyHtml += `
      <div class="accordion mt-4" id="solver-diagnostics-accordion">
        <div class="accordion-item theme-accordion-item">
          <h2 class="accordion-header">
            <button class="accordion-button collapsed theme-accordion-btn" type="button" data-bs-toggle="collapse" data-bs-target="#rref-collapse">
              Advanced Diagnostics: Reduced Row Echelon Form (RREF)
            </button>
          </h2>
          <div id="rref-collapse" class="accordion-collapse collapse" data-bs-parent="#solver-diagnostics-accordion">
            <div class="accordion-body">
              <p class="small text-muted-soft mb-2">
                Classification uses Rouch&eacute;&ndash;Capelli theorem:
                ${
                  classification.type === 'unique'
                    ? '<code>rank(A) = rank([A|b]) = unknowns</code> &rarr; Unique solution.'
                    : classification.type === 'infinite'
                      ? '<code>rank(A) = rank([A|b]) &lt; unknowns</code> &rarr; Infinitely many solutions.'
                      : '<code>rank(A) &ne; rank([A|b])</code> &rarr; No solution.'
                }
              </p>
              ${buildAugmentedMatrixHtml(
                rrefResult.rrefA,
                rrefResult.rrefB,
                unknownVars,
                rrefResult.rrefB.map((_, i) => `Row ${i + 1}`)
              )}
            </div>
          </div>
        </div>
      </div>
    `;

    els.resultsContent.innerHTML = bodyHtml;
    animateSolvedCounters();
    renderVerificationTable(verification);
  }

  function animateSolvedCounters() {
    const elsToAnimate = els.resultsContent.querySelectorAll('.animated-flow-value[data-target-val]');
    if (!elsToAnimate.length) return;

    const reduceMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof requestAnimationFrame !== 'function') {
      elsToAnimate.forEach((el) => {
        const target = Number(el.getAttribute('data-target-val'));
        el.textContent = TrafficSolver.formatNumber(target);
      });
      return;
    }

    const duration = 420;
    const startTime = performance.now();

    function step(now) {
      const progress = Math.min((now - startTime) / duration, 1);
      const eased = 1 - Math.pow(1 - progress, 3);

      elsToAnimate.forEach((el) => {
        const target = Number(el.getAttribute('data-target-val'));
        if (progress < 1) {
          const current = target * eased;
          el.textContent = TrafficSolver.formatNumber(current);
        } else {
          el.textContent = TrafficSolver.formatNumber(target);
        }
      });

      if (progress < 1) {
        requestAnimationFrame(step);
      }
    }

    requestAnimationFrame(step);
  }

  function buildUniqueResultHtml(roadsWithVars, solution, physicalValidation) {
    const rowsHtml = roadsWithVars
      .map((r) => {
        const val = r.isUnknown ? solution[r.variable] : r.volume;
        const isNegative = val < -1e-9;
        const formatted = TrafficSolver.formatNumber(val);

        return `
          <tr class="${isNegative ? 'row-negative' : r.isUnknown ? 'row-solved' : ''}">
            <td class="fw-semibold">${escapeHtml(r.id)}</td>
            <td>${escapeHtml(r.from)} &rarr; ${escapeHtml(r.to)}</td>
            <td>${r.isUnknown ? `<span class="badge-pill badge-valid"><code>${escapeHtml(r.variable)}</code> Solved</span>` : '<span class="badge-pill badge-known">Known Input</span>'}</td>
            <td class="fw-bold ${isNegative ? 'text-danger-bright' : 'text-success-bright'}">
              <span class="animated-flow-value" data-target-val="${val}">${formatted}</span> veh/h
            </td>
            <td>
              ${
                isNegative
                  ? '<span class="badge-pill badge-invalid">&#10005; Negative Flow (Invalid)</span>'
                  : '<span class="badge-pill badge-valid">&#10003; Valid (&ge; 0)</span>'
              }
            </td>
          </tr>`;
      })
      .join('');

    const warningHtml = !physicalValidation.isPhysicallyValid
      ? `
        <div class="alert alert-danger mt-3 mb-0 small">
          <strong>Physical Feasibility Warning:</strong> ${escapeHtml(physicalValidation.message)}
          Negative flows indicate either an impossible road direction or incompatible measured counts.
        </div>`
      : '';

    return `
      <h5 class="h6 text-uppercase tracking-wide text-muted-soft mb-3">Calculated Road Traffic Volumes</h5>
      <div class="table-responsive">
        <table class="table table-theme align-middle mb-0">
          <thead>
            <tr>
              <th>Road</th>
              <th>Direction</th>
              <th>Source / Variable</th>
              <th>Traffic Volume</th>
              <th>Physical Check</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
      ${warningHtml}
    `;
  }

  function buildInfiniteResultHtml(roadsWithVars, parametric, physicalValidation) {
    const roadForVar = new Map();
    roadsWithVars.forEach((r) => {
      if (r.isUnknown) roadForVar.set(r.variable, r);
    });

    const boundsMap = new Map();
    (physicalValidation.feasibleBounds || []).forEach((b) => boundsMap.set(b.variable, b));

    const exprRows = parametric.expressions
      .map((expr) => {
        const road = roadForVar.get(expr.variable);
        const bound = boundsMap.get(expr.variable);
        return `
          <tr>
            <td class="fw-semibold">${road ? escapeHtml(road.id) : '-'}</td>
            <td>${road ? `${escapeHtml(road.from)} &rarr; ${escapeHtml(road.to)}` : '-'}</td>
            <td><code class="math-equation math-equation-violet">${escapeHtml(expr.expressionText)}</code></td>
            <td>${
              bound
                ? `<span class="badge-pill badge-violet">${escapeHtml(bound.rangeText)}</span>`
                : '<span class="text-muted-soft small">Infeasible (&lt; 0)</span>'
            }</td>
          </tr>`;
      })
      .join('');

    const physicalNoticeClass = physicalValidation.hasNonnegativeSolution ? 'alert-violet' : 'alert-danger';

    return `
      <div class="mb-3">
        <span class="small text-muted-soft me-2">Free Variable(s):</span>
        ${parametric.freeVars.map((fv) => `<span class="badge-pill badge-violet me-1">${escapeHtml(fv)}</span>`).join('')}
      </div>

      <h5 class="h6 text-uppercase tracking-wide text-muted-soft mb-3">Parametric Solution &amp; Physical Bounds</h5>
      <div class="table-responsive">
        <table class="table table-theme align-middle mb-0">
          <thead>
            <tr>
              <th>Road</th>
              <th>Direction</th>
              <th>Parametric Formula</th>
              <th>Feasible Non-Negative Range</th>
            </tr>
          </thead>
          <tbody>${exprRows}</tbody>
        </table>
      </div>

      <div class="alert ${physicalNoticeClass} mt-3 mb-0 small">
        <strong>Physical Feasibility Check:</strong> ${escapeHtml(physicalValidation.message)}
      </div>
    `;
  }

  function buildNoSolutionResultHtml(equations, rrefResult) {
    const contradictionItems = rrefResult.inconsistentRows.map((inc) => {
      const involvedJunctions = inc.involvedEquationIndices
        .map((idx) => (equations[idx] ? `Junction ${equations[idx].junction} (${equations[idx].equationString})` : `Row ${idx + 1}`))
        .join(' &amp; ');

      return `
        <li class="mb-2">
          Elimination produced contradiction <code>0 = ${TrafficSolver.formatNumber(inc.residual)}</code>
          ${involvedJunctions ? `from: <span class="text-theme-primary fw-medium">${involvedJunctions}</span>` : ''}
        </li>`;
    });

    return `
      <div class="contradiction-box p-3 rounded-3">
        <h5 class="h6 fw-bold text-danger-bright mb-2">Detected Inconsistency</h5>
        <ul class="small mb-2 ps-3">
          ${contradictionItems.join('')}
        </ul>
        <p class="small text-muted-soft mb-0">
          <strong>Suggestion:</strong> Verify that measured incoming and outgoing traffic volumes at these junctions are accurate and no road direction is reversed.
        </p>
      </div>
    `;
  }

  function getCssVar(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function renderTrafficChart(roadsWithVars, valueMap, isSample = false) {
    lastChartArgs = { roadsWithVars, valueMap, isSample };
    if (typeof Chart === 'undefined' || !els.trafficChartCanvas) {
      els.chartCard.classList.add('d-none');
      return;
    }

    els.chartCard.classList.remove('d-none');
    const chartTitleEl = document.getElementById('chart-title');
    if (chartTitleEl) {
      chartTitleEl.textContent = isSample
        ? 'Sample Feasible Traffic Volumes (veh/h)'
        : 'Traffic Volume Distribution by Road (veh/h)';
    }

    if (trafficChart) {
      trafficChart.destroy();
    }

    const knownColor = getCssVar('--chart-known', 'rgba(120, 150, 129, 0.85)');
    const solvedColor = getCssVar('--chart-solved', 'rgba(16, 185, 129, 0.88)');
    const negativeColor = getCssVar('--chart-negative', 'rgba(239, 68, 68, 0.85)');
    const tickColor = getCssVar('--text-secondary', '#68736B');
    const gridColor = getCssVar('--chart-grid', 'rgba(104, 115, 107, 0.16)');

    const labels = roadsWithVars.map((r) => `${r.id} (${r.from}→${r.to})`);
    const values = roadsWithVars.map((r) => (r.isUnknown ? valueMap[r.variable] : r.volume));
    const colors = roadsWithVars.map((r, i) => {
      if (values[i] < -1e-9) return negativeColor;
      return r.isUnknown ? solvedColor : knownColor;
    });

    trafficChart = new Chart(els.trafficChartCanvas.getContext('2d'), {
      type: 'bar',
      data: {
        labels,
        datasets: [
          {
            label: 'Traffic Volume (veh/h)',
            data: values,
            backgroundColor: colors,
            borderColor: colors,
            borderWidth: 1,
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => `${TrafficSolver.formatNumber(ctx.parsed.y)} vehicles/hour`
            }
          }
        },
        scales: {
          x: {
            ticks: { color: tickColor, font: { family: 'Inter, sans-serif', size: 11 } },
            grid: { display: false }
          },
          y: {
            ticks: { color: tickColor, font: { family: 'Inter, sans-serif', size: 11 } },
            grid: { color: gridColor }
          }
        }
      }
    });
  }

  function renderVerificationTable(verification) {
    const overallBannerClass = verification.overallPassed ? 'status-success' : 'status-danger';
    const overallIcon = verification.overallPassed
      ? '<span class="status-icon icon-emerald verify-pop" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path class="verify-check-path" d="M20 6 9 17l-5-5"/></svg></span>'
      : '<span class="status-icon icon-coral verify-pop" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/></svg></span>';

    const rowsHtml = verification.rows
      .map((row, idx) => {
        const inStr = row.incoming === null ? '&mdash;' : TrafficSolver.formatNumber(row.incoming);
        const outStr = row.outgoing === null ? '&mdash;' : TrafficSolver.formatNumber(row.outgoing);
        const diffStr = row.difference === null ? '&mdash;' : TrafficSolver.formatNumber(row.difference);
        const statusBadge = row.passed
          ? `<span class="badge-pill badge-valid verify-badge" style="animation-delay: ${idx * 45}ms">&#10003; Passed</span>`
          : `<span class="badge-pill badge-invalid verify-badge" style="animation-delay: ${idx * 45}ms">&#10005; ${escapeHtml(row.status)}</span>`;

        return `
          <tr>
            <td class="fw-bold text-cyan">${escapeHtml(row.junction)}</td>
            <td>${inStr}</td>
            <td>${outStr}</td>
            <td><code>${diffStr}</code></td>
            <td>${statusBadge}</td>
          </tr>`;
      })
      .join('');

    els.verificationContent.innerHTML = `
      <div class="result-banner ${overallBannerClass} mb-4">
        <div class="d-flex flex-wrap justify-content-between align-items-center gap-3">
          <div class="d-flex align-items-start gap-3">
            ${overallIcon}
            <div>
              <h4 class="h5 mb-1 fw-bold">${escapeHtml(verification.statusLabel)}</h4>
              <p class="mb-0 small opacity-90">${escapeHtml(verification.summary)}</p>
            </div>
          </div>
          <span class="badge-pill badge-violet">Mode: ${escapeHtml(verification.modeLabel)}</span>
        </div>
      </div>

      <div class="table-responsive">
        <table class="table table-theme align-middle mb-0">
          <thead>
            <tr>
              <th>Junction</th>
              <th>Incoming Traffic (veh/h)</th>
              <th>Outgoing Traffic (veh/h)</th>
              <th>Difference (In &minus; Out)</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
  }

  // --- Theme Management ---

  function getSavedTheme() {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'light' || saved === 'dark') return saved;
    } catch (e) {
      // Ignore storage restrictions
    }
    return null;
  }

  function getInitialTheme() {
    const saved = getSavedTheme();
    if (saved) return saved;
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  }

  function applyTheme(theme, persist = false) {
    const normalized = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', normalized);

    if (els.themeToggleBtn) {
      els.themeToggleBtn.setAttribute('aria-checked', normalized === 'dark' ? 'true' : 'false');
      els.themeToggleBtn.setAttribute(
        'title',
        normalized === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'
      );
    }

    if (persist) {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, normalized);
      } catch (e) {
        // Ignore storage restrictions
      }
    }

    // Re-render SVG network and active chart so canvas/SVG theme tokens update immediately
    if (els.networkSvg) {
      renderNetwork();
    }
    if (lastChartArgs && els.chartCard && !els.chartCard.classList.contains('d-none')) {
      renderTrafficChart(lastChartArgs.roadsWithVars, lastChartArgs.valueMap, lastChartArgs.isSample);
    }
  }

  function toggleTheme() {
    const current = document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    applyTheme(current === 'dark' ? 'light' : 'dark', true);
  }

  // --- Interactive Hover & Scroll Animations ---

  function highlightRoad(roadId, isActive) {
    if (!roadId) return;
    const targets = document.querySelectorAll(`[data-road-id="${CSS.escape(roadId)}"]`);
    targets.forEach((el) => {
      el.classList.toggle('is-hovered', isActive);
    });
  }

  function initScrollAnimations() {
    const revealEls = document.querySelectorAll('.reveal-on-scroll');
    if (!revealEls.length) return;

    const reduceMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduceMotion || typeof IntersectionObserver === 'undefined') {
      revealEls.forEach((el) => el.classList.add('is-visible'));
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -24px 0px' }
    );

    revealEls.forEach((el) => {
      if (!el.classList.contains('d-none')) {
        observer.observe(el);
      }
    });
  }

  function initBackgroundParallax() {
    const layers = document.querySelectorAll('#ambient-bg-canvas [data-parallax]');
    if (!layers.length) return;

    const reduceMotionQuery =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    if (reduceMotionQuery && reduceMotionQuery.matches) {
      return;
    }

    let ticking = false;

    function updateParallax() {
      ticking = false;
      if (reduceMotionQuery && reduceMotionQuery.matches) return;
      const scrollY = window.scrollY || window.pageYOffset || 0;

      layers.forEach((el) => {
        const speed = Number(el.getAttribute('data-parallax')) || 0;
        const offsetY = -(scrollY * speed);
        el.style.transform = `translate3d(0, ${offsetY.toFixed(1)}px, 0)`;
      });
    }

    function onScroll() {
      if (!ticking) {
        ticking = true;
        window.requestAnimationFrame(updateParallax);
      }
    }

    window.addEventListener('scroll', onScroll, { passive: true });
    updateParallax();
  }

  // --- Event Wiring ---

  function bindEvents() {
    if (els.themeToggleBtn) {
      els.themeToggleBtn.addEventListener('click', toggleTheme);
    }

    if (window.matchMedia) {
      const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
      const handleOsChange = (e) => {
        if (!getSavedTheme()) {
          applyTheme(e.matches ? 'dark' : 'light', false);
        }
      };
      if (typeof mediaQuery.addEventListener === 'function') {
        mediaQuery.addEventListener('change', handleOsChange);
      } else if (typeof mediaQuery.addListener === 'function') {
        mediaQuery.addListener(handleOsChange);
      }
    }

    els.addJunctionBtn.addEventListener('click', addJunction);
    els.junctionInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        addJunction();
      }
    });

    els.junctionList.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-junction]');
      if (btn) {
        removeJunction(btn.getAttribute('data-remove-junction'));
      }
    });

    els.roadUnknownCheck.addEventListener('change', () => {
      const isUnknown = els.roadUnknownCheck.checked;
      els.roadVolumeInput.disabled = isUnknown;
      if (isUnknown) {
        els.roadVolumeInput.value = '';
      } else {
        els.roadVolumeInput.focus();
      }
    });

    els.addRoadBtn.addEventListener('click', addRoad);
    [els.roadIdInput, els.roadVolumeInput].forEach((input) => {
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          addRoad();
        }
      });
    });

    els.roadTableBody.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-remove-road]');
      if (btn) {
        removeRoad(btn.getAttribute('data-remove-road'));
      }
    });

    // Bidirectional road hover highlighting (Table <-> SVG)
    els.roadTableBody.addEventListener('mouseover', (e) => {
      const row = e.target.closest('[data-road-id]');
      if (row) highlightRoad(row.getAttribute('data-road-id'), true);
    });
    els.roadTableBody.addEventListener('mouseout', (e) => {
      const row = e.target.closest('[data-road-id]');
      if (row && !row.contains(e.relatedTarget)) {
        highlightRoad(row.getAttribute('data-road-id'), false);
      }
    });

    if (els.networkSvg) {
      els.networkSvg.addEventListener('mouseover', (e) => {
        const roadEl = e.target.closest('[data-road-id]');
        if (roadEl) highlightRoad(roadEl.getAttribute('data-road-id'), true);
      });
      els.networkSvg.addEventListener('mouseout', (e) => {
        const roadEl = e.target.closest('[data-road-id]');
        if (roadEl && !roadEl.contains(e.relatedTarget)) {
          highlightRoad(roadEl.getAttribute('data-road-id'), false);
        }
      });
    }

    els.loadSampleBtn.addEventListener('click', () => loadSampleNetwork());
    els.resetNetworkBtn.addEventListener('click', resetNetwork);
    els.solveBtn.addEventListener('click', handleSolveClick);
    els.clearResultsBtn.addEventListener('click', () => clearResults(true));
  }

  function init() {
    cacheDom();
    applyTheme(getInitialTheme(), false);
    populateSampleDropdown();
    bindEvents();
    refreshAll(true);
    initScrollAnimations();
    initBackgroundParallax();
  }

  document.addEventListener('DOMContentLoaded', init);

  // Expose public API cleanly for inspection or debugging
  window.TrafficApp = {
    addJunction,
    removeJunction,
    addRoad,
    removeRoad,
    renderNetwork,
    displayResults,
    loadSampleNetwork,
    resetNetwork,
    clearResults
  };
})();
