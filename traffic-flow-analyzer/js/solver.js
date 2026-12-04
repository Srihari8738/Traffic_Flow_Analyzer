/**
 * solver.js
 * Pure mathematical engine for Traffic Flow Analyzer.
 * Implements Gauss-Jordan elimination with partial pivoting, system classification,
 * parametric solution extraction, and physical non-negativity validation (including
 * exact 1D interval intersection and multi-variable Phase-I Simplex LP feasibility).
 *
 * Works in both browser (<script>) and Node.js (require) environments.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TrafficSolver = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_TOLERANCE = 1e-9;

  /**
   * Formats a number cleanly for mathematical display, stripping floating-point noise.
   * @param {number} val
   * @param {number} tol
   * @returns {string}
   */
  function formatNumber(val, tol = DEFAULT_TOLERANCE) {
    if (Math.abs(val) <= tol) return '0';
    const rounded = Math.round(val * 1e6) / 1e6;
    if (Math.abs(rounded - Math.round(rounded)) <= 1e-6) {
      return String(Math.round(rounded));
    }
    return Number(rounded.toFixed(4)).toString();
  }

  /**
   * Builds the linear system Ax = b from junction conservation equations.
   * Each equation has the conservation form:
   *   sum(incoming) - sum(outgoing) = 0
   * Rearranged into standard linear form:
   *   sum(coeff_j * x_j) = b_i
   * where b_i = knownOutgoing - knownIncoming.
   *
   * @param {Array<Object>} equations - Generated junction equations
   * @param {Array<string>} unknownVars - Ordered list of unknown variable names
   * @returns {{ A: number[][], b: number[], unknownVars: string[], equationLabels: string[] }}
   */
  function buildCoefficientMatrix(equations, unknownVars) {
    const varIndex = new Map();
    unknownVars.forEach((v, idx) => varIndex.set(v, idx));

    const A = [];
    const b = [];
    const equationLabels = [];

    equations.forEach((eq) => {
      const row = new Array(unknownVars.length).fill(0);
      // Incoming unknown variables have +1; outgoing unknown variables have -1
      eq.terms.forEach((term) => {
        if (varIndex.has(term.variable)) {
          row[varIndex.get(term.variable)] += term.coefficient;
        }
      });
      // Since sum(in) - sum(out) = 0 => unknownTerms + (knownIn - knownOut) = 0
      // Therefore unknownTerms = knownOut - knownIn
      const rhs = eq.knownOutgoing - eq.knownIncoming;
      A.push(row);
      b.push(rhs);
      equationLabels.push(eq.junction);
    });

    return { A, b, unknownVars: unknownVars.slice(), equationLabels };
  }

  /**
   * Performs Gauss-Jordan elimination (Reduced Row Echelon Form) with partial pivoting.
   * Tracks row combination weights so inconsistent rows can be traced back to
   * the original equations that formed the contradiction.
   *
   * @param {number[][]} A - m x n coefficient matrix
   * @param {number[]} b - m-length right-hand side vector
   * @param {number} [tolerance=1e-9] - Floating-point zero threshold
   * @returns {Object} RREF result containing matrix, rhs, ranks, pivotCols, freeCols, and rowOrigins
   */
  function gaussianElimination(A, b, tolerance = DEFAULT_TOLERANCE, numColsOverride = null) {
    const m = A.length;
    const n = m > 0 ? A[0].length : (numColsOverride !== null ? numColsOverride : 0);

    // Clone A and b into augmented form and initialize identity row-origin tracker
    const rrefA = A.map((row) => row.map((v) => Number(v)));
    const rrefB = b.map((v) => Number(v));
    const rowOrigins = Array.from({ length: m }, (_, i) => {
      const vec = new Array(m).fill(0);
      vec[i] = 1;
      return vec;
    });

    const pivotCols = [];
    const pivotRowForCol = new Map();
    let pivotRow = 0;

    for (let col = 0; col < n && pivotRow < m; col++) {
      // Partial pivoting: select row with largest absolute value in current column
      let maxRow = pivotRow;
      let maxVal = Math.abs(rrefA[pivotRow][col]);
      for (let r = pivotRow + 1; r < m; r++) {
        const candidate = Math.abs(rrefA[r][col]);
        if (candidate > maxVal) {
          maxVal = candidate;
          maxRow = r;
        }
      }

      // Skip column if all remaining entries are numerically zero
      if (maxVal <= tolerance) {
        continue;
      }

      // Swap pivotRow and maxRow
      if (maxRow !== pivotRow) {
        [rrefA[pivotRow], rrefA[maxRow]] = [rrefA[maxRow], rrefA[pivotRow]];
        [rrefB[pivotRow], rrefB[maxRow]] = [rrefB[maxRow], rrefB[pivotRow]];
        [rowOrigins[pivotRow], rowOrigins[maxRow]] = [rowOrigins[maxRow], rowOrigins[pivotRow]];
      }

      // Normalize pivot row so pivot entry becomes 1
      const pivotVal = rrefA[pivotRow][col];
      for (let c = 0; c < n; c++) {
        rrefA[pivotRow][c] /= pivotVal;
        if (Math.abs(rrefA[pivotRow][c]) <= tolerance) rrefA[pivotRow][c] = 0;
      }
      rrefA[pivotRow][col] = 1;
      rrefB[pivotRow] /= pivotVal;
      if (Math.abs(rrefB[pivotRow]) <= tolerance) rrefB[pivotRow] = 0;
      for (let k = 0; k < m; k++) {
        rowOrigins[pivotRow][k] /= pivotVal;
      }

      // Eliminate column entry in all other rows (Gauss-Jordan -> RREF)
      for (let r = 0; r < m; r++) {
        if (r === pivotRow) continue;
        const factor = rrefA[r][col];
        if (Math.abs(factor) <= tolerance) continue;

        for (let c = 0; c < n; c++) {
          rrefA[r][c] -= factor * rrefA[pivotRow][c];
          if (Math.abs(rrefA[r][c]) <= tolerance) rrefA[r][c] = 0;
        }
        rrefA[r][col] = 0;
        rrefB[r] -= factor * rrefB[pivotRow];
        if (Math.abs(rrefB[r]) <= tolerance) rrefB[r] = 0;

        for (let k = 0; k < m; k++) {
          rowOrigins[r][k] -= factor * rowOrigins[pivotRow][k];
        }
      }

      pivotCols.push(col);
      pivotRowForCol.set(col, pivotRow);
      pivotRow++;
    }

    const pivotSet = new Set(pivotCols);
    const freeCols = [];
    for (let c = 0; c < n; c++) {
      if (!pivotSet.has(c)) freeCols.push(c);
    }

    const rankA = pivotCols.length;

    // Identify inconsistent rows (all zero coefficients in A, non-zero RHS)
    const inconsistentRows = [];
    for (let r = 0; r < m; r++) {
      const isZeroRow = n === 0 || rrefA[r].every((val) => Math.abs(val) <= tolerance);
      if (isZeroRow && Math.abs(rrefB[r]) > tolerance) {
        const involvedIndices = [];
        rowOrigins[r].forEach((w, idx) => {
          if (Math.abs(w) > tolerance) involvedIndices.push(idx);
        });
        inconsistentRows.push({
          rowIndex: r,
          residual: rrefB[r],
          involvedEquationIndices: involvedIndices
        });
      }
    }

    const rankAb = inconsistentRows.length > 0 ? rankA + 1 : rankA;

    return {
      rrefA,
      rrefB,
      numRows: m,
      numUnknowns: n,
      rankA,
      rankAb,
      pivotCols,
      freeCols,
      pivotRowForCol,
      inconsistentRows,
      tolerance
    };
  }

  /**
   * Classifies the linear system using the Rouché–Capelli theorem.
   * @param {Object} rrefResult - Output of gaussianElimination
   * @returns {{ type: 'unique'|'infinite'|'no_solution', label: string, rankA: number, rankAb: number, numUnknowns: number }}
   */
  function classifySolution(rrefResult) {
    const { rankA, rankAb, numUnknowns } = rrefResult;

    if (rankA !== rankAb) {
      return {
        type: 'no_solution',
        label: 'No Solution (Inconsistent System)',
        rankA,
        rankAb,
        numUnknowns
      };
    }

    if (rankA === numUnknowns) {
      return {
        type: 'unique',
        label: 'Unique Solution',
        rankA,
        rankAb,
        numUnknowns
      };
    }

    return {
      type: 'infinite',
      label: 'Infinitely Many Solutions',
      rankA,
      rankAb,
      numUnknowns
    };
  }

  /**
   * Extracts the unique solution vector when rank(A) === rank([A|b]) === numUnknowns.
   * @param {Object} rrefResult
   * @param {string[]} unknownVars
   * @returns {Object<string, number>}
   */
  function extractUniqueSolution(rrefResult, unknownVars) {
    const solution = {};
    const { rrefB, pivotRowForCol, tolerance } = rrefResult;

    unknownVars.forEach((varName, colIdx) => {
      const pRow = pivotRowForCol.get(colIdx);
      let val = pRow !== undefined ? rrefB[pRow] : 0;
      if (Math.abs(val) <= tolerance) val = 0;
      solution[varName] = val;
    });

    return solution;
  }

  /**
   * Calculates parametric expressions for all unknown variables in terms of free variables.
   * For each pivot variable x_p in row r:
   *   x_p = rrefB[r] + sum_{f in freeCols} (-rrefA[r][f]) * x_f
   *
   * @param {Object} rrefResult
   * @param {string[]} unknownVars
   * @returns {Object} Parametric description per variable and list of free variables
   */
  function calculateParametricSolution(rrefResult, unknownVars) {
    const { rrefA, rrefB, freeCols, pivotRowForCol, tolerance } = rrefResult;
    const freeVars = freeCols.map((c) => unknownVars[c]);
    const expressions = [];

    unknownVars.forEach((varName, colIdx) => {
      const isFree = !pivotRowForCol.has(colIdx);
      if (isFree) {
        const coeffs = {};
        freeVars.forEach((fv) => {
          coeffs[fv] = fv === varName ? 1 : 0;
        });
        expressions.push({
          variable: varName,
          isFree: true,
          constant: 0,
          coeffs,
          expressionText: `${varName} (free variable)`
        });
      } else {
        const r = pivotRowForCol.get(colIdx);
        let constant = rrefB[r];
        if (Math.abs(constant) <= tolerance) constant = 0;

        const coeffs = {};
        const parts = [];
        if (Math.abs(constant) > tolerance) {
          parts.push(formatNumber(constant, tolerance));
        }

        freeCols.forEach((fCol) => {
          const fName = unknownVars[fCol];
          let cVal = -rrefA[r][fCol];
          if (Math.abs(cVal) <= tolerance) cVal = 0;
          coeffs[fName] = cVal;

          if (Math.abs(cVal) > tolerance) {
            const absC = Math.abs(cVal);
            const coeffStr = Math.abs(absC - 1) <= tolerance ? '' : formatNumber(absC, tolerance);
            if (parts.length === 0) {
              parts.push(cVal < 0 ? `-${coeffStr}${fName}` : `${coeffStr}${fName}`);
            } else {
              parts.push(cVal < 0 ? ` - ${coeffStr}${fName}` : ` + ${coeffStr}${fName}`);
            }
          }
        });

        const rhsText = parts.length > 0 ? parts.join('') : '0';
        expressions.push({
          variable: varName,
          isFree: false,
          constant,
          coeffs,
          expressionText: `${varName} = ${rhsText}`
        });
      }
    });

    return {
      freeVars,
      expressions
    };
  }

  /**
   * Solves a small Linear Program via Two-Phase Revised/Tableau Simplex:
   *   Maximize  c^T y
   *   Subject to: M y <= rhs,  y >= 0
   *
   * Used exclusively to check physical feasibility (x >= 0) and exact min/max bounds
   * when an underdetermined traffic network has 2 or more free variables.
   *
   * @param {number[][]} M - Constraint matrix (k x d) for M y <= rhs
   * @param {number[]} rhs - RHS vector (k)
   * @param {number[]} obj - Objective vector (d) to MAXIMIZE
   * @param {number} [tol=1e-9]
   * @returns {{ status: 'optimal'|'infeasible'|'unbounded', value: number, point: number[]|null }}
   */
  function solveLPMax(M, rhs, obj, tol = DEFAULT_TOLERANCE) {
    const k = M.length;
    const d = obj.length;

    // Handle zero constraints: if any obj[j] > tol, unbounded; else 0 at y = 0
    if (k === 0) {
      const unbounded = obj.some((c) => c > tol);
      return unbounded
        ? { status: 'unbounded', value: Infinity, point: null }
        : { status: 'optimal', value: 0, point: new Array(d).fill(0) };
    }

    // Standardize each inequality M_i y <= rhs_i:
    // If rhs_i >= 0: M_i y + s_i = rhs_i (slack s_i >= 0 is initial basic var)
    // If rhs_i < 0: -M_i y - s_i + a_i = -rhs_i (artificial a_i >= 0 is initial basic var)
    const rows = [];
    const basis = [];
    let numSlack = k;
    const artificialCols = [];

    // Count artificials first
    const needArtificial = rhs.map((r) => r < -tol);
    let artCount = 0;
    needArtificial.forEach((need) => {
      if (need) artCount++;
    });

    const totalVars = d + numSlack + artCount;
    let nextArtCol = d + numSlack;

    for (let i = 0; i < k; i++) {
      const row = new Array(totalVars + 1).fill(0);
      if (!needArtificial[i]) {
        for (let j = 0; j < d; j++) row[j] = M[i][j];
        row[d + i] = 1; // +slack
        row[totalVars] = Math.max(0, rhs[i]);
        basis.push(d + i);
      } else {
        for (let j = 0; j < d; j++) row[j] = -M[i][j];
        row[d + i] = -1; // -surplus
        row[nextArtCol] = 1; // +artificial
        row[totalVars] = -rhs[i];
        basis.push(nextArtCol);
        artificialCols.push(nextArtCol);
        nextArtCol++;
      }
      rows.push(row);
    }

    function runSimplex(tableau, basisArr, objCoeffs, maxIter = 500) {
      const numRows = tableau.length;
      const rhsCol = tableau[0].length - 1;
      const numCols = rhsCol;

      // Build reduced-cost row: maximize objCoeffs^T x => row z - obj^T x = 0
      const zRow = new Array(numCols + 1).fill(0);
      for (let j = 0; j < numCols; j++) {
        zRow[j] = -(objCoeffs[j] || 0);
      }
      // Eliminate basic variables from zRow
      for (let i = 0; i < numRows; i++) {
        const bCol = basisArr[i];
        const factor = zRow[bCol];
        if (Math.abs(factor) > tol) {
          for (let j = 0; j <= numCols; j++) {
            zRow[j] -= factor * tableau[i][j];
          }
        }
      }

      for (let iter = 0; iter < maxIter; iter++) {
        // Bland's rule: first column with negative reduced cost enters (maximizing)
        let enterCol = -1;
        for (let j = 0; j < numCols; j++) {
          if (zRow[j] < -tol) {
            enterCol = j;
            break;
          }
        }
        if (enterCol === -1) {
          return { status: 'optimal', zRow };
        }

        // Minimum ratio test (Bland's rule tie-breaking)
        let leaveRow = -1;
        let minRatio = Infinity;
        for (let i = 0; i < numRows; i++) {
          const aij = tableau[i][enterCol];
          if (aij > tol) {
            const ratio = tableau[i][rhsCol] / aij;
            if (ratio < minRatio - tol) {
              minRatio = ratio;
              leaveRow = i;
            }
          }
        }

        if (leaveRow === -1) {
          return { status: 'unbounded', zRow };
        }

        // Pivot on (leaveRow, enterCol)
        const pivot = tableau[leaveRow][enterCol];
        for (let j = 0; j <= numCols; j++) {
          tableau[leaveRow][j] /= pivot;
        }
        for (let i = 0; i < numRows; i++) {
          if (i === leaveRow) continue;
          const factor = tableau[i][enterCol];
          if (Math.abs(factor) > tol) {
            for (let j = 0; j <= numCols; j++) {
              tableau[i][j] -= factor * tableau[leaveRow][j];
            }
          }
        }
        const zFactor = zRow[enterCol];
        if (Math.abs(zFactor) > tol) {
          for (let j = 0; j <= numCols; j++) {
            zRow[j] -= zFactor * tableau[leaveRow][j];
          }
        }
        basisArr[leaveRow] = enterCol;
      }

      return { status: 'optimal', zRow };
    }

    // Phase I: Minimize sum of artificials <=> Maximize -sum(artificials)
    if (artificialCols.length > 0) {
      const phase1Obj = new Array(totalVars).fill(0);
      artificialCols.forEach((ac) => {
        phase1Obj[ac] = -1;
      });
      const p1 = runSimplex(rows, basis, phase1Obj);
      const phase1Val = p1.zRow[totalVars];
      if (phase1Val < -1e-6) {
        return { status: 'infeasible', value: NaN, point: null };
      }

      // Drive any remaining zero-valued artificial variables out of the basis
      const artSet = new Set(artificialCols);
      for (let i = 0; i < k; i++) {
        if (artSet.has(basis[i])) {
          let pivotCol = -1;
          for (let j = 0; j < d + numSlack; j++) {
            if (Math.abs(rows[i][j]) > tol) {
              pivotCol = j;
              break;
            }
          }
          if (pivotCol !== -1) {
            const pVal = rows[i][pivotCol];
            for (let j = 0; j <= totalVars; j++) rows[i][j] /= pVal;
            for (let r = 0; r < k; r++) {
              if (r === i) continue;
              const f = rows[r][pivotCol];
              if (Math.abs(f) > tol) {
                for (let j = 0; j <= totalVars; j++) rows[r][j] -= f * rows[i][j];
              }
            }
            basis[i] = pivotCol;
          }
        }
      }

      // Strip artificial columns before Phase II
      const newCols = d + numSlack;
      for (let i = 0; i < k; i++) {
        const rhsVal = rows[i][totalVars];
        rows[i] = rows[i].slice(0, newCols);
        rows[i].push(rhsVal);
      }
    }

    // Phase II: Maximize original objective
    const p2Obj = new Array(d + numSlack).fill(0);
    for (let j = 0; j < d; j++) p2Obj[j] = obj[j];
    const p2 = runSimplex(rows, basis, p2Obj);

    if (p2.status === 'unbounded') {
      return { status: 'unbounded', value: Infinity, point: null };
    }

    const rhsCol = rows[0].length - 1;
    const point = new Array(d).fill(0);
    for (let i = 0; i < k; i++) {
      if (basis[i] < d) {
        const v = rows[i][rhsCol];
        point[basis[i]] = Math.abs(v) <= tol ? 0 : v;
      }
    }

    return {
      status: 'optimal',
      value: p2.zRow[rhsCol],
      point
    };
  }

  /**
   * Validates physical feasibility (all road flows >= 0) for solved networks.
   * - For unique solutions: flags any negative road flows.
   * - For infinitely many solutions: determines whether nonnegative solutions exist
   *   and computes feasible bounds for free variables and road flows.
   * - For no solution: reports non-solvable status.
   *
   * @param {Object} classification - Result of classifySolution
   * @param {Object} data - { solution, parametric, knownRoads, tolerance }
   * @returns {Object} Physical validation summary
   */
  function validatePhysicalFlow(classification, data) {
    const tol = (data && data.tolerance) || DEFAULT_TOLERANCE;
    const knownRoads = (data && data.knownRoads) || [];
    const negativeKnown = knownRoads.filter((r) => r.volume < -tol);

    if (classification.type === 'no_solution') {
      return {
        isPhysicallyValid: false,
        hasNonnegativeSolution: false,
        negativeFlows: [],
        feasibleBounds: [],
        sampleFeasibleSolution: null,
        message: 'Cannot validate physical traffic flows because the mathematical system has no solution.'
      };
    }

    if (classification.type === 'unique') {
      const solution = (data && data.solution) || {};
      const negativeFlows = [];

      Object.keys(solution).forEach((varName) => {
        if (solution[varName] < -tol) {
          negativeFlows.push({ variable: varName, value: solution[varName] });
        }
      });

      negativeKnown.forEach((r) => {
        negativeFlows.push({ variable: r.id, value: r.volume });
      });

      const isValid = negativeFlows.length === 0;
      return {
        isPhysicallyValid: isValid,
        hasNonnegativeSolution: isValid,
        negativeFlows,
        feasibleBounds: [],
        sampleFeasibleSolution: isValid ? solution : null,
        message: isValid
          ? 'All calculated and known traffic volumes are non-negative (physically valid).'
          : `Mathematically solved, but ${negativeFlows.length} flow(s) are negative. Traffic cannot flow below 0 veh/h, so this network configuration is physically invalid.`
      };
    }

    // Infinite solutions: check if there exists f >= 0 such that all expressions >= 0
    const parametric = data.parametric;
    const freeVars = parametric.freeVars;
    const d = freeVars.length;

    if (negativeKnown.length > 0) {
      return {
        isPhysicallyValid: false,
        hasNonnegativeSolution: false,
        negativeFlows: negativeKnown.map((r) => ({ variable: r.id, value: r.volume })),
        feasibleBounds: [],
        sampleFeasibleSolution: null,
        message: 'Known road traffic contains negative values, making the network physically invalid.'
      };
    }

    // Fast exact 1D interval solver when there is 1 free variable
    if (d === 1) {
      const fv = freeVars[0];
      let lower = 0; // f >= 0
      let upper = Infinity;

      for (const expr of parametric.expressions) {
        const c = expr.constant;
        const a = expr.coeffs[fv] || 0;
        // Require: c + a * f >= 0
        if (Math.abs(a) <= tol) {
          if (c < -tol) {
            return {
              isPhysicallyValid: false,
              hasNonnegativeSolution: false,
              negativeFlows: [{ variable: expr.variable, value: c }],
              feasibleBounds: [],
              sampleFeasibleSolution: null,
              message: `No non-negative traffic solution exists (${expr.variable} is fixed at ${formatNumber(c, tol)} < 0).`
            };
          }
        } else if (a > tol) {
          // f >= -c / a
          lower = Math.max(lower, -c / a);
        } else {
          // a < -tol => f <= -c / a
          upper = Math.min(upper, -c / a);
        }
      }

      if (lower > upper + tol) {
        return {
          isPhysicallyValid: false,
          hasNonnegativeSolution: false,
          negativeFlows: [],
          feasibleBounds: [
            {
              variable: fv,
              isFree: true,
              min: lower,
              max: upper,
              rangeText: 'Empty (infeasible)'
            }
          ],
          sampleFeasibleSolution: null,
          message: `Mathematically infinite solutions exist, but non-negativity constraints conflict (${fv} ≥ ${formatNumber(lower, tol)} and ${fv} ≤ ${formatNumber(upper, tol)}). No physically valid flow exists.`
        };
      }

      if (Math.abs(lower - upper) <= tol) upper = lower;
      const sampleF = Number.isFinite(upper) ? (lower + upper) / 2 : lower + 10;

      const sampleSolution = {};
      const feasibleBounds = parametric.expressions.map((expr) => {
        const c = expr.constant;
        const a = expr.coeffs[fv] || 0;
        sampleSolution[expr.variable] = Math.abs(c + a * sampleF) <= tol ? 0 : c + a * sampleF;

        let vMin, vMax;
        if (Math.abs(a) <= tol) {
          vMin = c;
          vMax = c;
        } else if (a > 0) {
          vMin = c + a * lower;
          vMax = Number.isFinite(upper) ? c + a * upper : Infinity;
        } else {
          vMin = Number.isFinite(upper) ? c + a * upper : -Infinity;
          vMax = c + a * lower;
        }
        if (Math.abs(vMin) <= tol) vMin = 0;
        if (Number.isFinite(vMax) && Math.abs(vMax) <= tol) vMax = 0;

        return {
          variable: expr.variable,
          isFree: expr.isFree,
          min: vMin,
          max: vMax,
          rangeText: Number.isFinite(vMax)
            ? `${formatNumber(vMin, tol)} ≤ ${expr.variable} ≤ ${formatNumber(vMax, tol)}`
            : `${expr.variable} ≥ ${formatNumber(vMin, tol)}`
        };
      });

      return {
        isPhysicallyValid: true,
        hasNonnegativeSolution: true,
        negativeFlows: [],
        feasibleBounds,
        sampleFeasibleSolution: sampleSolution,
        message: `Non-negative solutions exist when ${fv} satisfies ${feasibleBounds.find((b) => b.variable === fv).rangeText}.`
      };
    }

    // General d >= 2 free variables: build LP constraints M f <= rhs (with f >= 0 built into LP)
    // From c + sum(a_k f_k) >= 0  <=>  sum(-a_k f_k) <= c
    const M = [];
    const rhs = [];
    for (const expr of parametric.expressions) {
      if (expr.isFree) continue; // f >= 0 already enforced by simplex nonnegativity
      const row = freeVars.map((fv) => -(expr.coeffs[fv] || 0));
      const allZero = row.every((v) => Math.abs(v) <= tol);
      if (allZero) {
        if (expr.constant < -tol) {
          return {
            isPhysicallyValid: false,
            hasNonnegativeSolution: false,
            negativeFlows: [{ variable: expr.variable, value: expr.constant }],
            feasibleBounds: [],
            sampleFeasibleSolution: null,
            message: `No non-negative traffic solution exists (${expr.variable} is fixed at ${formatNumber(expr.constant, tol)} < 0).`
          };
        }
        continue;
      }
      M.push(row);
      rhs.push(expr.constant);
    }

    // Feasibility check using zero objective
    const feasibilityLP = solveLPMax(M, rhs, new Array(d).fill(0), tol);
    if (feasibilityLP.status === 'infeasible') {
      return {
        isPhysicallyValid: false,
        hasNonnegativeSolution: false,
        negativeFlows: [],
        feasibleBounds: [],
        sampleFeasibleSolution: null,
        message: 'Mathematically infinite solutions exist, but no assignment of non-negative traffic flows satisfies every junction simultaneously.'
      };
    }

    // Compute a concrete sample nonnegative solution from LP witness
    const witness = feasibilityLP.point;
    const sampleSolution = {};
    parametric.expressions.forEach((expr) => {
      let val = expr.constant;
      freeVars.forEach((fv, idx) => {
        val += (expr.coeffs[fv] || 0) * witness[idx];
      });
      sampleSolution[expr.variable] = Math.abs(val) <= tol ? 0 : val;
    });

    // Compute individual min/max feasible bounds for each variable via LP
    const feasibleBounds = parametric.expressions.map((expr) => {
      const objMax = freeVars.map((fv) => expr.coeffs[fv] || 0);
      const objMin = freeVars.map((fv) => -(expr.coeffs[fv] || 0));

      const maxRes = solveLPMax(M, rhs, objMax, tol);
      const minRes = solveLPMax(M, rhs, objMin, tol);

      let vMax = maxRes.status === 'optimal' ? expr.constant + maxRes.value : Infinity;
      let vMin = minRes.status === 'optimal' ? expr.constant - minRes.value : 0;

      if (Math.abs(vMin) <= tol) vMin = 0;
      if (Number.isFinite(vMax) && Math.abs(vMax) <= tol) vMax = 0;

      return {
        variable: expr.variable,
        isFree: expr.isFree,
        min: vMin,
        max: vMax,
        rangeText: Number.isFinite(vMax)
          ? `${formatNumber(vMin, tol)} ≤ ${expr.variable} ≤ ${formatNumber(vMax, tol)}`
          : `${expr.variable} ≥ ${formatNumber(vMin, tol)}`
      };
    });

    return {
      isPhysicallyValid: true,
      hasNonnegativeSolution: true,
      negativeFlows: [],
      feasibleBounds,
      sampleFeasibleSolution: sampleSolution,
      message: 'Non-negative traffic flow solutions exist within the feasible bounds below, though additional measurements are needed for a unique solution.'
    };
  }

  /**
   * High-level convenience solver that takes A, b, and unknown variable names
   * (useful for standalone mathematical testing as well as app integration).
   */
  function solveLinearSystem(A, b, unknownVars, knownRoads = [], tolerance = DEFAULT_TOLERANCE) {
    const rrefResult = gaussianElimination(A, b, tolerance, unknownVars.length);
    const classification = classifySolution(rrefResult);

    let solution = null;
    let parametric = null;

    if (classification.type === 'unique') {
      solution = extractUniqueSolution(rrefResult, unknownVars);
    } else if (classification.type === 'infinite') {
      parametric = calculateParametricSolution(rrefResult, unknownVars);
    }

    const physicalValidation = validatePhysicalFlow(classification, {
      solution,
      parametric,
      knownRoads,
      tolerance
    });

    return {
      rrefResult,
      classification,
      solution,
      parametric,
      physicalValidation
    };
  }

  return {
    DEFAULT_TOLERANCE,
    formatNumber,
    buildCoefficientMatrix,
    gaussianElimination,
    classifySolution,
    extractUniqueSolution,
    calculateParametricSolution,
    validatePhysicalFlow,
    solveLinearSystem
  };
});
